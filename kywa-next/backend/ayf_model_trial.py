"""One-time AYF diagnostic. Only synthetic input, only allowlisted error metadata in logs."""
import json
import os
import re
import time

from .config import Settings
from .detailed_risk import resolve
from .inspection import annotate_report
from .report_layout import build, pdf
from .report_model import compose
from .services import AIService


def rejection(exc):
    error = getattr(exc, "details", {}) or {}
    error = error.get("error", error) if isinstance(error, dict) else {}
    reasons = []
    for detail in error.get("details", []):
        reason = detail.get("reason", "") if isinstance(detail, dict) else ""
        if re.fullmatch(r"[A-Z_]{3,70}", reason):
            reasons.append(reason)
    message = str(error.get("message", "") or getattr(exc, "message", "")).lower()
    indicators = {
        "expired": "expired", "leaked": "leaked", "suspended": "suspend",
        "invalid_key": "api key not valid", "key_not_found": "api key not found",
        "key_blocked": "api key was reported", "restricted": "restrict",
        "service_disabled": "has not been used", "region": "location",
        "billing": "billing", "schema": "schema", "not_available": "not available",
        "not_supported": "not supported", "quota": "quota", "permission": "permission",
        "referer": "refer", "ip_address": "ip address",
    }
    status = error.get("status", "")
    return dict(http=getattr(exc, "code", None), reasons=reasons,
                status=status if re.fullmatch(r"[A-Z_]{2,70}", str(status)) else "",
                hints=[k for k,v in indicators.items() if v in message])


class TrialAI(AIService):
    def _generate(self, *args, **kwargs):
        try:
            return super()._generate(*args, **kwargs)
        except Exception as exc:
            self.last_rejection = rejection(exc.__cause__ or exc)
            raise


def event(**fields):
    print("AYF_MODEL_TRIAL " + json.dumps(fields, ensure_ascii=True), flush=True)


def test_model(settings, model):
    cfg = settings.model_copy(update={"gemini_model": model})
    ai = TrialAI(cfg)
    org = cfg.organization
    record = dict(id="synthetic", organization_id="ayf", created_at="2026-12-03T10:00:00+09:00",
                  facility=org.facilities[0], department="", inspection_type="상시 안전점검",
                  before=dict(location="복도",category="보행 안전",
                              scenario="복도의 매트 모서리가 들떠 통행자가 걸려 넘어질 위험이 있음.",
                              solution="들뜬 매트를 교체하고 모서리를 바닥에 고정함.",law="",**org.policy.risk(3,2)),
                  after=None,photo_id="",status="접수",revision=1,policy=org.policy.version)
    for stage in ("analysis", "pdf"):
        ai.last_rejection = {}
        start = time.monotonic()
        try:
            if stage == "analysis":
                facts = ai.observe(record["facility"], "", "복도 매트의 모서리가 들떠 통행자가 걸려 넘어질 위험이 있습니다. 매일 이용하는 통로입니다.")
                _, _, items = resolve(facts, org.policy, optional=True, evidence_text="매일 이용하는 통로")
                assert items
                result = dict(scores=[r["score"] for r in items])
            else:
                report = compose([record], ai, org=org)
                annotate_report(report, [record], "")
                pages = build(report, [record], None)
                data = pdf(pages)
                assert len(pages) == 2 and data.startswith(b"%PDF-") and data.rstrip().endswith(b"%%EOF")
                result = dict(pages=len(pages), size=len(data))
            event(model=model, stage=stage, ok=True, seconds=round(time.monotonic()-start,1), **result)
        except Exception as exc:
            event(model=model, stage=stage, ok=False, seconds=round(time.monotonic()-start,1),
                  kind=type(exc).__name__, **ai.last_rejection)


def run():
    if os.environ.get("RENDER_SERVICE_ID") != "srv-dbhh880473hc73a09jn0":
        return
    settings = Settings()
    if settings.organization_id != "ayf" or settings.demo:
        return
    event(stage="start", default=settings.gemini_model)
    for model in ("gemini-3.6-flash", "gemini-3.8-flash", "gemini-4-neon"):
        test_model(settings, model)
    event(stage="end")
