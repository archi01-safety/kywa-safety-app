"""Fixed AYF Oregon comparison. Public GETs never start Gemini calls or accept user data."""
import hashlib
import json
import os
import time
from contextlib import asynccontextmanager
from threading import Thread

from fastapi import FastAPI, HTTPException, Response

from .config import Settings
from .detailed_risk import resolve
from .inspection import annotate_report
from .report_layout import build, pdf
from .report_model import compose
from .services import AIService

MODEL = "gemini-3.6-flash"
DESCRIPTION = "복도 매트의 모서리가 들떠 통행자가 걸려 넘어질 위험이 있습니다. 매일 이용하는 통로입니다."
CASES = [
    ("복도", "매트 모서리가 들떠 걸려 넘어질 위험", "매트 교체 및 모서리 고정"),
    ("출입구", "바닥 물기로 미끄러질 위험", "물기 제거 및 흡수 매트 설치"),
    ("계단", "논슬립 테이프가 벗겨져 미끄러질 위험", "손상된 테이프 교체"),
    ("체육관", "이동 통로의 상자에 걸릴 위험", "보관 구획으로 상자 이동"),
    ("강의실", "전선이 통로를 가로질러 넘어질 위험", "벽면 배선 및 덮개 설치"),
    ("로비", "안내판 받침이 통로로 돌출되어 걸릴 위험", "보행 동선 밖으로 안내판 이동"),
    ("야외 통로", "포장 블록 단차에 발이 걸릴 위험", "포장 블록 높이 조정"),
    ("현관", "우산꽂이가 통로를 좁혀 충돌할 위험", "우산꽂이 위치 조정"),
]
status = {"stage": "starting", "model": MODEL}
document = b""


def records(org):
    return [dict(id=f"synthetic-{i}", organization_id=org.id, created_at="2026-12-03T10:00:00+09:00",
                 facility=org.facilities[0],department="",inspection_type=("상시 안전점검","안전보건모니터링")[i%2],
                 before=dict(location=loc,category="보행 안전",scenario=hazard,solution=measure,law="",
                             **org.policy.risk(3,2)),after=None,photo_id="",status="접수",revision=1,policy=org.policy.version)
            for i,(loc,hazard,measure) in enumerate(CASES)]


class TrialAI(AIService):
    upstream = None

    def _generate(self, *args, **kwargs):
        self.upstream = None
        try:
            return super()._generate(*args, **kwargs)
        except Exception as exc:
            cause = exc.__cause__ or exc
            message = str(getattr(cause,"message","")).lower()
            upstream_status = getattr(cause,"status","")
            self.upstream = dict(
                http=getattr(cause,"code",None),
                status=upstream_status if upstream_status in {"FAILED_PRECONDITION","PERMISSION_DENIED","INVALID_ARGUMENT","RESOURCE_EXHAUSTED","UNAVAILABLE","NOT_FOUND"} else "",
                location_rejected="location" in message and "not supported" in message,
                billing_mentioned="billing" in message,
            )
            raise


def report_bytes(rows, ai):
    model = compose(rows, ai, org=ai.org)
    annotate_report(model,rows,"")
    pages = build(model,rows,None)
    if model["facts"]["total"] != 8 or len(model["details"]) != 8 or len(pages) != 5:
        raise ValueError("unexpected synthetic report structure")
    return pdf(pages)


def trial():
    global document
    cfg = Settings(_env_file=None, organization_id="ayf", app_env="development", gemini_model=MODEL)
    if not cfg.gemini_api_key:
        status["stage"] = "missing_key"
        return
    ai = TrialAI(cfg)
    for name in ("analysis","pdf"):
        status["stage"] = name
        start = time.monotonic()
        try:
            if name == "analysis":
                observations = ai.observe(ai.org.facilities[0],"",DESCRIPTION)
                _,_,items = resolve(observations,ai.org.policy,optional=True,evidence_text=DESCRIPTION)
                if not items:
                    raise ValueError("empty analysis")
                result = dict(items=len(items),scores=[r["score"] for r in items],categories=[r["category"] for r in items])
            else:
                document = report_bytes(records(ai.org),ai)
                result = dict(bytes=len(document),sha256=hashlib.sha256(document).hexdigest())
            result["success"] = True
        except Exception as exc:
            result = dict(success=False,error=type(exc).__name__,upstream=ai.upstream)
        result["seconds"] = round(time.monotonic()-start,1)
        status[name] = result
        print("AYF_OREGON " + json.dumps({name:result}),flush=True)
    status["stage"] = "complete"


@asynccontextmanager
async def lifespan(app):
    if os.environ.get("RENDER_SERVICE_NAME") == "ayf-oregon-gemini-test":
        Thread(target=trial,name="fixed-synthetic-trial",daemon=True).start()
    yield


app = FastAPI(lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)


@app.get("/healthz")
def health():
    return {"status":"ok"}


@app.get("/")
def result():
    return status.copy()


@app.get("/synthetic-report.pdf")
def download():
    if not document:
        raise HTTPException(404)
    return Response(document,media_type="application/pdf",headers={"Cache-Control":"no-store"})


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app,host="0.0.0.0",port=int(os.environ.get("PORT","10000")))
