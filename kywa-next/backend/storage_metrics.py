"""Content-free submission timings. Context is local to the current request thread."""
import json
import logging
import time
from collections import defaultdict, deque
from threading import Lock
from urllib.parse import urlsplit
from contextlib import contextmanager
from contextvars import ContextVar

current = ContextVar('storage_metrics', default=None)
stage = ContextVar('storage_stage', default='storage')


@contextmanager
def phase(name):
    token = stage.set(name)
    try:
        yield
    finally:
        stage.reset(token)


@contextmanager
def submission_metrics(enabled=True):
    if not enabled:
        yield
        return
    value = {'calls': 0, 'api_ms': 0, 'phases': defaultdict(lambda: {'calls': 0, 'api_ms': 0})}
    token = current.set(value)
    start = time.monotonic()
    success = False
    try:
        yield
        success = True
    finally:
        current.reset(token)
        value.update(elapsed_ms=round((time.monotonic()-start)*1000), success=success)
        logging.getLogger('kywa').warning('storage_timing %s', json.dumps(value, sort_keys=True))


class SheetBudget:
    """Local burst smoothing. Leave room for interactive reads and shared accounts."""
    def __init__(self):
        self.lock = Lock()
        self.calls = {True:deque(),False:deque()}

    def before_write(self, clock=time.monotonic, sleep=time.sleep):
        # Pace a whole transaction before taking the repository lock. A normal
        # append uses up to nine reads, plus occasional interactive reads.
        deadline = clock()+60
        while True:
            with self.lock:
                now=clock()
                window=self.calls[True]
                while window and window[0] <= now-60:
                    window.popleft()
                if len(window)<=36 or now>=deadline:
                    return
                delay=window[len(window)-37]+60.1-now
            delay=min(max(.05,delay),deadline-now)
            value=current.get()
            if value is not None:
                value["quota_wait_ms"]=value.get("quota_wait_ms",0)+round(1000*delay)
            sleep(delay)

    def reserve(self, read, clock=time.monotonic, sleep=time.sleep):
        # Do not sleep with the limiter lock held. A list read can use the reserve.
        limit = 56 if read and stage.get() == 'listing' else 50 if read and current.get() is not None else 46
        deadline = clock()+65
        while True:
            with self.lock:
                now = clock()
                window = self.calls[read]
                while window and window[0] <= now-60:
                    window.popleft()
                if len(window) < limit:
                    window.append(now)
                    return
                delay = max(.05, window[0]+60.1-now)
            if now+delay > deadline:
                from .services import ServiceError
                raise ServiceError('시트 요청이 몰리고 있습니다. 잠시 후 같은 요청으로 다시 시도하세요.',
                                   code='google_rate_limit',status=429,retryable=True)
            value=current.get()
            if value is not None:
                value["quota_wait_ms"]=value.get("quota_wait_ms",0)+round(1000*delay)
            sleep(delay)


sheet_budget = SheetBudget()


def request_builder(*args, **kwargs):
    from googleapiclient.http import HttpRequest
    class MeasuredRequest(HttpRequest):
        def execute(self, *a, **kw):
            start = time.monotonic()
            try:
                from googleapiclient.errors import HttpError
                if urlsplit(self.uri).hostname != 'sheets.googleapis.com':
                    return super().execute(*a, **kw)
                read = self.method == 'GET'
                for attempt in range(3):
                    sheet_budget.reserve(read)
                    try:
                        return super().execute(*a, **kw)
                    except HttpError as exc:
                        # Retry only explicit quota rejections. Never replay an ambiguous write.
                        if exc.resp.status != 429 or attempt == 2:
                            raise
                        wait = exc.resp.get('retry-after','')
                        delay=min(60,int(wait)) if wait.isdigit() else (5, 25)[attempt]
                        value=current.get()
                        if value is not None:
                            value["retry_wait_ms"]=value.get("retry_wait_ms",0)+delay*1000
                        time.sleep(delay)
            finally:
                value = current.get()
                if value is not None:
                    elapsed = round((time.monotonic()-start)*1000)
                    value['calls'] += 1
                    value['api_ms'] += elapsed
                    group = value['phases'][stage.get()]
                    group['calls'] += 1
                    group['api_ms'] += elapsed
    return MeasuredRequest(*args, **kwargs)
