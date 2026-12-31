"""Bounded FIFO for a single Render worker. Never transfer photos into job responses."""
import logging
import time
import threading
from contextlib import nullcontext
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from typing import Callable
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .services import ServiceError
from .organization import PolicyError

log = logging.getLogger("kywa")


class AnalysisInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    photo_ids: list[str] = Field(default_factory=list, max_length=2)
    facility: str = Field('', max_length=256)
    department: str = Field('', max_length=256)
    description: str = Field('', max_length=6000)
    record_id: str = Field('', max_length=128)
    revision: int | None = None


@dataclass
class Job:
    owner: str
    key: str
    signature: str
    record: str
    run: Callable | None
    id: str = field(default_factory=lambda: uuid4().hex)
    start: float = field(default_factory=time.monotonic)
    ended: float = 0
    stage: str = 'waiting'
    outcome: dict = field(default_factory=dict)


class AnalysisJobs:
    def __init__(self, workers=2, capacity=20, *, window=None, session=nullcontext):
        self.lock = threading.Lock()
        self.jobs = OrderedDict()
        self.waiting = deque()
        self.capacity = capacity
        self.workers = workers
        self.active = 0
        self.window = window
        self.session = session

    def _target(self):
        return self.window.target(self.active + len(self.waiting)) if self.window else self.workers

    def _admit_workers(self):
        limit = min(self._target(), self.active + len(self.waiting))
        while self.active < limit:
            self.active += 1
            threading.Thread(target=self._consume, daemon=True, name='assessment').start()

    def _prune(self):
        now = time.monotonic()
        for key, job in list(self.jobs.items()):
            if job.ended and (now-job.ended >= 900 or len(self.jobs) >= 128):
                del self.jobs[key]

    def _view(self, j):
        state = 'running' if not j.ended and j.stage != 'waiting' else j.stage
        ahead = sum(not k.ended and k.stage != 'waiting' for k in self.jobs.values()) + self.waiting.index(j) if state == 'waiting' else 0
        return dict(id=j.id, state=state, stage=j.stage, ahead=ahead, **j.outcome)

    def submit(self, owner, data, signature, run, admit):
        with self.lock:
            self._prune()
            for j in self.jobs.values():
                if j.owner != owner:
                    continue
                if j.key == str(data.request_id):
                    if j.signature != signature:
                        raise HTTPException(409, '같은 요청번호의 입력이 변경되었습니다.')
                    return self._view(j)
                if not j.ended:
                    if j.signature == signature:
                        return self._view(j)
                    raise HTTPException(409, '진행 중인 분석을 먼저 확인해 주세요.')
            if len(self.waiting)+self.active >= self.capacity or not admit():
                raise HTTPException(429, '현재 접수 가능한 작업 수를 초과했습니다. 잠시 후 다시 시도하세요.')
            job = Job(owner, str(data.request_id), signature, data.record_id, run)
            self.jobs[job.id] = job
            self.waiting.append(job)
            self._admit_workers()
            return self._view(job)

    def get(self, owner, key, cancel=False):
        with self.lock:
            self._prune()
            j = self.jobs.get(key)
            if not j or j.owner != owner:
                raise HTTPException(409, '분석이 만료됐거나 서버가 다시 시작됐습니다. 사진을 다시 등록하고 분석해 주세요.')
            if cancel and j.stage == 'waiting':
                self.waiting.remove(j)
                j.run = None
                j.ended = time.monotonic()
                j.stage = 'cancelled'
            return self._view(j), j.record

    def forget(self, owner, draft_id=None):
        with self.lock:
            for key, job in list(self.jobs.items()):
                if job.owner != owner or (draft_id and job.outcome.get('result',{}).get('draft_id') != draft_id):
                    continue
                if job.stage == 'waiting':
                    self.waiting.remove(job)
                del self.jobs[key]

    def _consume(self):
        with self.session():
            self._drain()

    def _drain(self):
        while True:
            with self.lock:
                if not self.waiting or self.active > self._target():
                    self.active -= 1
                    return
                j = self.waiting.popleft()
                run, j.run = j.run, None
                j.stage = 'starting'
                concurrency = self.active
            started = time.monotonic()
            stage_start = started
            timings = {}
            def progress(stage):
                nonlocal stage_start
                now = time.monotonic()
                with self.lock:
                    if j.id not in self.jobs:
                        raise HTTPException(409, '초기화된 작업입니다.')
                    log.info('analysis id=%s stage=%s elapsed_ms=%d', j.id[:12],j.stage,(now-stage_start)*1000)
                    timings[j.stage] = round((now-stage_start)*1000)
                    j.stage = stage
                    stage_start = now
            try:
                result = run(progress)
                progress('finishing')
                state, outcome = 'done', result
            except Exception as exc:
                status, message = 503, '분석 중 일시적인 오류가 발생했습니다. 다시 시도해 주세요.'
                if isinstance(exc, HTTPException):
                    status, message = exc.status_code, exc.detail
                elif isinstance(exc, (ServiceError,PolicyError)):
                    status, message = getattr(exc, 'status', 422), str(exc)
                log.warning('analysis failed id=%s stage=%s type=%s status=%s',j.id[:12],j.stage,type(exc).__name__,status)
                state, outcome = 'failed', dict(error=message, status=status)
            finally:
                run = None
            with self.lock:
                j.stage, j.outcome, j.ended = state, outcome, time.monotonic()
                log.info('analysis id=%s state=%s wait_ms=%d duration_ms=%d',j.id[:12],state,(started-j.start)*1000,(j.ended-started)*1000)
                if self.window:
                    logging.getLogger('uvicorn.error').info(
                        'kywa_analysis workers=%d active=%d state=%s wait_ms=%d run_ms=%d phases_ms=%s',
                        self.workers, concurrency, state, round((started-j.start)*1000),
                        round((j.ended-started)*1000), timings)
                    if len(self.waiting)>1 and self.active < self.workers:
                        self._admit_workers()
