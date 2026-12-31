"""Short-lived, tab-owned native AX requests and photo uploads."""
import asyncio
import hashlib
import secrets
import tempfile
import time
from dataclasses import dataclass, field

from starlette.responses import JSONResponse, Response

MAX_PHOTO = 20 * 1024**2
CHUNK = 3 * 1024**2


def fail(status, code, detail):
    return JSONResponse({"code":code, "detail":detail}, status_code=status,
                        headers={"Cache-Control":"no-store"})


@dataclass
class Work:
    owner: str
    restricted: bool
    task: asyncio.Task
    completed: float = 0
    size: int = 0


@dataclass
class Upload:
    owner: str
    length: int
    stream: object
    size: int = 0
    touched: float = field(default_factory=time.monotonic)
    chunks: dict = field(default_factory=dict)
    job_id: str = ""


class AXTasks:
    def __init__(self):
        self.jobs = {}
        self.uploads = {}
        self.workers = asyncio.Semaphore(2)
        self.save_workers = asyncio.Semaphore(10)

    def expire(self):
        now = time.monotonic()
        for key, work in list(self.jobs.items()):
            if work.completed and now - work.completed > 180:
                del self.jobs[key]
        size = sum(work.size for work in self.jobs.values())
        if size > 64 * 1024**2:
            for _, key in sorted((w.completed,k) for k,w in self.jobs.items() if w.completed):
                size -= self.jobs.pop(key).size
                if size <= 64 * 1024**2:
                    break
        for key, upload in list(self.uploads.items()):
            if now - upload.touched > 180:
                self.close_upload(key)

    def close_upload(self, key):
        upload = self.uploads.pop(key)
        upload.stream.close()

    def logout(self, owner):
        for key, upload in list(self.uploads.items()):
            if upload.owner == owner:
                self.close_upload(key)
        # An already accepted write must finish. Its receipt is inaccessible with a new token.

    def enqueue(self, owner, restricted, run, *, save=False):
        self.expire()
        active = [j for j in self.jobs.values() if not j.task.done()]
        if len(active) >= (18 if save else 8) or sum(j.owner == owner for j in active) >= 4:
            return fail(429, "rate_limit", "다른 작업을 처리 중입니다. 잠시 후 다시 시도해 주세요.")
        if len(self.jobs) >= 24:
            oldest = min((j.completed, k) for k, j in self.jobs.items() if j.completed)
            del self.jobs[oldest[1]]
        key = secrets.token_urlsafe(24)

        async def execute():
            try:
                async with (self.save_workers if save else self.workers):
                    output = await run()
                    self.jobs[key].size = len(output[2])
                    return output
            except Exception:
                return 503, [(b"content-type",b"application/json")], fail(
                    503, "workflow_failed", "서버에서 작업을 마치지 못했습니다. 저장 결과를 확인한 뒤 다시 시도해 주세요.").body
            finally:
                self.jobs[key].completed = time.monotonic()

        self.jobs[key] = Work(owner, restricted, asyncio.create_task(execute()))
        return self.receipt(key)

    def receipt(self, key):
        return JSONResponse({"ax_job": key}, status_code=202, headers={"Cache-Control":"no-store"})

    async def result(self, owner, key, authenticated):
        self.expire()
        work = self.jobs.get(key)
        if not work or work.owner != owner:
            return fail(409, "job_expired", "작업 결과가 만료되었습니다. 저장한 자료를 다시 조회해 주세요.")
        if work.restricted and not await authenticated():
            return fail(401, "session_expired", "로그인이 만료되었습니다. 다시 로그인해 주세요.")
        if not work.task.done():
            return self.receipt(key)
        status, headers, data = work.task.result()
        public_headers = {k.decode():v.decode("latin1") for k, v in headers if k.lower() in {
            b"content-type", b"content-disposition", b"x-request-id", b"retry-after", b"x-save-ticket"}}
        public_headers["cache-control"] = "no-store"
        return Response(data, status_code=status, headers=public_headers)

    def start_upload(self, owner, size):
        self.expire()
        if not isinstance(size, str) or not size.isascii() or not size.isdigit() or not 0 < int(size) <= MAX_PHOTO:
            return fail(413, "file_size", "사진은 20MB 이하로 등록해 주세요.")
        if len(self.uploads) >= 12 or sum(u.owner == owner for u in self.uploads.values()) >= 3:
            return fail(429, "rate_limit", "사진 전송 중입니다. 잠시 후 다시 시도해 주세요.")
        key = secrets.token_urlsafe(24)
        self.uploads[key] = Upload(owner, int(size), tempfile.TemporaryFile())
        return JSONResponse({"upload": key}, headers={"Cache-Control":"no-store"})

    def find_upload(self, owner, key):
        self.expire()
        upload = self.uploads.get(key) if isinstance(key, str) else None
        return upload if upload and upload.owner == owner else None

    def write_chunk(self, upload, offset, data):
        if not isinstance(offset, str) or len(offset) > 10 or not offset.isascii() or not offset.isdigit():
            return fail(422, "invalid_input", "사진 전송 위치를 확인해 주세요.")
        start = int(offset)
        if not 0 < len(data) <= CHUNK or start + len(data) > upload.length:
            return fail(413, "file_size", "사진 전송 용량을 확인해 주세요.")
        if start % CHUNK or len(data) != min(CHUNK, upload.length - start):
            return fail(422, "invalid_input", "사진 조각의 크기를 확인해 주세요.")
        digest = hashlib.sha256(data).digest()
        if start == upload.size and not upload.job_id:
            upload.stream.write(data)
            upload.chunks[start] = digest
            upload.size += len(data)
        elif upload.chunks.get(start) != digest:
            return fail(409, "photo_offset", "사진의 전송 순서가 바뀌었습니다. 사진을 다시 선택해 주세요.")
        upload.touched = time.monotonic()
        return JSONResponse({"next": upload.size}, headers={"Cache-Control":"no-store"})
