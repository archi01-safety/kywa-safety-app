"""The AX browser uses explicit, tab-local credentials in simple POST bodies."""
import asyncio
import json
import hashlib
import re
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import urlencode

import httpx
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import JSONResponse
from .axnext_tasks import AXTasks, CHUNK, fail as problem

MAX_BODY = 8 * 1024**2
MAX_RESPONSE = 24 * 1024**2
ID = r"[A-Za-z0-9_-]+"
READ = re.compile(rf"/api/(?:bootstrap|overview|guides|law-links|auth/session|assessments"
                  rf"|drafts/{ID}/photo|assessments/{ID}/(?:history|photos/{ID})"
                  rf"|saves/{ID}/progress|report-jobs/{ID}(?:/download)?)")
WRITE = re.compile(rf"/api/(?:auth/(?:pin|extend|logout)|drafts/reset|photos/prepare"
                   rf"|photos/{ID}/(?:deidentify|rotate)|analyses(?:/{ID}/confirm)?"
                   rf"|saves/(?:prepare|{ID}/(?:commit|review))"
                   rf"|assessments(?:/{ID}/(?:actions|plan|policy|reassess|state))?|report-jobs)")


@dataclass
class Session:
    values: dict = field(default_factory=dict)
    seen: float = field(default_factory=time.monotonic)
    recovery_owner: str = ""
    auth_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class AXBrowser:
    """Adapt only the appraisal workflow. All record and PIN checks stay in FastAPI."""
    def __init__(self, app, base_path, origin, pin_auth):
        self.app = app
        self.base_path = base_path
        self.origin = origin
        self.sessions = {}
        self.tasks = AXTasks()
        self.pin_auth = pin_auth
        self.session_starts = []

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        if path == self.base_path or path.startswith(self.base_path + "/"):
            path = path[len(self.base_path):] or "/"
        if path.startswith("/api/"):
            return await problem(404, "not_found", "요청 경로를 확인하세요.")(scope, receive, send)
        if not path.startswith("/_ax/"):
            return await self.app(scope, receive, send)
        received = 0

        async def bounded_receive():
            nonlocal received
            event = await receive()
            received += len(event.get("body", b""))
            if received > MAX_BODY:
                raise HTTPException(413)
            return event
        request = Request(scope, bounded_receive)
        if request.method != "POST" or request.headers.get("origin") not in {"null", self.origin}:
            return await problem(403, "access_denied", "AX 업무 화면에서 다시 접속해 주세요.")(scope, receive, send)
        if path == "/_ax/session":
            now = time.monotonic()
            self.sessions = {k: s for k, s in self.sessions.items() if now - s.seen < 8 * 3600}
            self.session_starts = [at for at in self.session_starts if now - at < 60]
            if len(self.session_starts) >= 120:
                response = problem(429, "rate_limit", "접속이 많습니다. 잠시 후 다시 시도해 주세요.")
            elif len(self.sessions) >= 1024:
                response = problem(503, "session_capacity", "접속이 많습니다. 잠시 후 다시 시도해 주세요.")
            else:
                token = secrets.token_urlsafe(32)
                self.session_starts.append(now)
                self.sessions[token] = Session({"owner": secrets.token_urlsafe(24), "csrf": secrets.token_urlsafe(24)})
                response = JSONResponse({"token": token}, headers={"Cache-Control": "no-store"})
            return await response(scope, receive, send)

        prefix, _, tail = path.removeprefix("/_ax/").partition("/")
        verb = {"read": "GET", "write": "POST"}.get(prefix)
        route = "/" + tail
        job_lookup = prefix == "result" and re.fullmatch(ID, tail)
        file_part = prefix == "upload" and tail in {"begin", "part", "cancel"}
        if not (job_lookup or file_part or (verb and (READ if verb == "GET" else WRITE).fullmatch(route))):
            return await problem(404, "not_found", "지원하지 않는 요청입니다.")(scope, receive, send)
        media = request.headers.get("content-type", "").split(";")[0].strip()
        size = request.headers.get("content-length", "")
        if size and (not size.isdigit() or int(size) > MAX_BODY):
            return await problem(413, "file_size", "AX의 한 번 전송 용량을 초과했습니다.")(scope, receive, send)
        if media != "multipart/form-data":
            return await problem(415, "invalid_input", "전송 형식을 확인해 주세요.")(scope, receive, send)
        try:
            async with request.form(max_files=1, max_fields=32, max_part_size=MAX_BODY) as form:
                token = form.get("ax_token")
                session = self.sessions.get(token) if isinstance(token, str) and len(token) <= 64 else None
                if not session or time.monotonic() - session.seen >= 8 * 3600:
                    return await problem(401, "ax_session_expired", "AX 작업 세션이 만료되었습니다. 다시 로그인해 주세요.")(scope, receive, send)
                session.seen = time.monotonic()
                csrf = form.get("ax_csrf", "")
                if (verb == "POST" or file_part) and (not isinstance(csrf, str)
                        or not secrets.compare_digest(csrf.encode(), session.values["csrf"].encode())):
                    return await problem(403, "access_denied", "작업 세션을 다시 확인해 주세요.")(scope, receive, send)
                # The AX sandbox cannot use cookies or IndexedDB. An independent random
                # tab namespace can reopen its sealed saves only, never an admin session.
                if route == "/api/bootstrap" and "ax_vault" in form:
                    value=form.get("ax_vault")
                    if not isinstance(value,str) or not re.fullmatch("[0-9a-f]{64}",value):
                        raise HTTPException(422)
                    owner=hashlib.sha256(b"ax-vault-v1/"+value.encode()).hexdigest()
                    if session.recovery_owner and session.recovery_owner != owner:
                        raise HTTPException(403)
                    session.recovery_owner=owner
                if job_lookup:
                    async def authenticated():
                        return self.pin_auth and await asyncio.to_thread(self.pin_auth.valid, session.values.get("pin_session", ""))
                    response = await self.tasks.result(token, tail, authenticated)
                    return await response(scope, receive, send)
                if file_part:
                    response = await self.upload_part(token, tail, form)
                    return await response(scope, receive, send)
                upload = None
                if "ax_upload" in form and (route == "/api/photos/prepare" or is_save_file(route)):
                    upload = self.tasks.find_upload(token, form["ax_upload"])
                    if not upload or upload.size != upload.length:
                        return await problem(409, "upload_incomplete", "사진 전송을 다시 시작해 주세요.")(scope, receive, send)
                    if upload.job_id:
                        return await self.tasks.receipt(upload.job_id)(scope, receive, send)
                    upload.stream.seek(0)
                    data, content_type = multipart_photo(upload.stream.read(),"file" if is_save_file(route) else "photo")
                else:
                    data, content_type = await payload(form, route, verb)
        except HTTPException as exc:
            return await problem(exc.status_code, "invalid_input", "사진 용량과 요청 형식을 확인해 주세요.")(scope, receive, send)
        except (ValueError, UnicodeError):
            return await problem(422, "invalid_input", "전송 형식을 확인해 주세요.")(scope, receive, send)

        inner = dict(scope, method=verb, path=route, raw_path=route.encode("ascii"),
                     session=session.values.copy(), ax_csrf=csrf, ax_save_owner=session.recovery_owner)
        # Control the body type internally. No browser cookie or authorization is forwarded.
        inner["headers"] = [(k, v) for k, v in scope["headers"]
                            if k.lower() not in {b"content-type", b"content-length", b"cookie",
                                                 b"authorization", b"x-csrf-token"}]
        inner["headers"].extend([(b"content-type", content_type.encode()), (b"content-length", str(len(data)).encode())])
        sent = False

        async def inner_receive():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": data}
            return await receive()

        if route in {"/api/auth/pin", "/api/auth/logout", "/api/auth/extend"}:
            async with session.auth_lock:
                if self.sessions.get(token) is not session:
                    return await problem(401, "ax_session_expired", "로그인 상태가 변경되었습니다.")(scope, receive, send)
                inner["session"] = session.values.copy()
                status, _, body = await collect(self.app, inner, inner_receive)
                result = json.loads(body)
                if status < 300:
                    session.values = inner["session"]
                    if route == "/api/auth/logout":
                        session.recovery_owner = ""
                    if route != "/api/auth/extend":
                        # PIN login and logout rotate both the CSRF token and opaque tab token.
                        session.values.setdefault("owner", secrets.token_urlsafe(24))
                        session.values.setdefault("csrf", secrets.token_urlsafe(24))
                        new_token = secrets.token_urlsafe(32)
                        del self.sessions[token]
                        self.tasks.logout(token)
                        self.sessions[new_token] = session
                        result["ax_token"] = new_token
                return await JSONResponse(result, status, headers={"Cache-Control": "no-store"})(scope, receive, send)
        # Google, AI, image and report work can outlast the front door's 15-second limit.
        # Keep anonymous bootstrap and the small session checks synchronous.
        if route in {"/api/bootstrap", "/api/auth/session"} or route.endswith("/progress"):
            return await self.app(inner, inner_receive, send)

        async def run():
            delivered = False
            closed = asyncio.Event()

            async def accept():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type":"http.request", "body":data}
                await closed.wait()
                return {"type":"http.disconnect"}
            return await collect(self.app, inner, accept)

        restricted = (route.startswith("/api/report-jobs") or
                      (route.startswith("/api/assessments") and not (verb == "POST" and route == "/api/assessments")))
        response = self.tasks.enqueue(token, restricted, run, save=route.startswith("/api/saves/"))
        if upload and response.status_code == 202:
            upload.job_id = json.loads(response.body)["ax_job"]
            upload.stream.close()
        return await response(scope, receive, send)

    async def upload_part(self, owner, step, form):
        if step == "begin":
            return self.tasks.start_upload(owner, form.get("size"))
        key = form.get("upload")
        upload = self.tasks.find_upload(owner, key)
        if not upload:
            return problem(409, "upload_expired", "사진 전송을 다시 시작해 주세요.")
        if step == "cancel":
            self.tasks.close_upload(key)
            return JSONResponse({"ok":True}, headers={"Cache-Control":"no-store"})
        part = form.get("chunk")
        if not isinstance(part, UploadFile):
            return problem(422, "invalid_input", "사진 조각을 확인해 주세요.")
        return self.tasks.write_chunk(upload, form.get("offset"), await part.read(CHUNK + 1))


def is_save_file(route):
    return bool(re.fullmatch(rf"/api/saves/{ID}/(?:commit|review)",route))


def multipart_photo(raw,field="photo"):
    # httpx only serializes multipart data; no outbound connection is made.
    prepared = httpx.Request("POST", "/", files={field: (field, raw, "application/octet-stream")})
    return prepared.read(), prepared.headers["content-type"]


async def payload(form, route, verb):
    fields = [(k, v) for k, v in form.multi_items() if k not in {"ax_token", "ax_csrf"} and not (route=="/api/bootstrap" and k=="ax_vault")]
    if verb == "GET":
        if fields:
            raise ValueError("Unexpected fields")
        return b"", "text/plain"
    if len(fields) == 1 and fields[0][0] == "ax_json" and isinstance(fields[0][1], str):
        return fields[0][1].encode(), "application/json"
    if is_save_file(route) and len(fields)==1 and fields[0][0]=="file":
        if not isinstance(fields[0][1],UploadFile):
            raise ValueError("Expected a sealed save")
        return multipart_photo(await fields[0][1].read(),"file")
    if route == "/api/photos/prepare":
        if len(fields) != 1 or fields[0][0] != "photo" or not isinstance(fields[0][1], UploadFile):
            raise ValueError("Expected one photo")
        photo = fields[0][1]
        return multipart_photo(await photo.read())
    if any(not isinstance(v, str) or k.startswith("ax_") for k, v in fields):
        raise ValueError("Invalid form fields")
    return urlencode(fields).encode(), "application/x-www-form-urlencoded"


async def collect(app, scope, receive):
    status, headers, body = 500, [], bytearray()

    async def add(message):
        nonlocal status, headers
        if message["type"] == "http.response.start":
            status, headers = message["status"], message["headers"]
        elif message["type"] == "http.response.body":
            body.extend(message.get("body", b""))
            if len(body) > MAX_RESPONSE:
                raise ValueError("AX response size exceeded")
    await app(scope, receive, add)
    return status, headers, bytes(body)
