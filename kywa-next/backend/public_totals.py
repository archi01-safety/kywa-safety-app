"""Only aggregate counts survive a refresh. No evaluation or identity cache."""
import logging
import threading
import time
from concurrent.futures import Future

from .overview import summarize


class PublicTotals:
    def __init__(self, org, read, *, clock=time.monotonic):
        self.org, self.read, self.clock = org, read, clock
        self.lock = threading.Lock()
        self.generation = 0
        self.data = None
        self.at = 0.
        self.pending = None
        self.retry_after = 0.

    def _aggregate(self, records):
        groups = {}
        for row in records:
            year = str(row.get('created_at', ''))[:4]
            if year.isdigit():
                groups.setdefault(int(year), []).append({
                    'created_at': year + '-', 'facility': row['facility'],
                    'before': {'category': row['before']['category']}, 'status': row['status']})
        years = sorted(groups, reverse=True)
        return {y: dict(summarize(rows, y, self.org), years=years)
                for y, rows in groups.items()}

    def invalidate(self):
        with self.lock:
            self.generation += 1
            self.at = float('-inf')
            self.retry_after = 0.

    def committed(self, rows):
        # The single writer has already reconciled the source and verified its changes.
        # Publishing must never turn a successful store into a failed submit.
        try:
            data = self._aggregate(rows)
        except Exception:
            self.invalidate()
            logging.getLogger('uvicorn.error').warning('kywa_overview projection_failed')
            return
        with self.lock:
            self.generation += 1
            self.at, self.data, self.retry_after = self.clock(), data, 0.

    def _refresh(self, pending, version):
        try:
            data = self._aggregate(self.read()[0])
            with self.lock:
                if version == self.generation:
                    self.data, self.at, self.retry_after = data, self.clock(), 0.
                self.pending = None
            pending.set_result(None)
        except Exception as exc:
            with self.lock:
                if version == self.generation:
                    self.retry_after = self.clock() + 5
                self.pending = None
            pending.set_exception(exc)
            logging.getLogger('uvicorn.error').warning('kywa_overview refresh_failed')

    def get(self, year, fresh=False):
        # At most one fetch, including concurrent force-refreshes. Never hold the
        # cache lock across Sheets IO or while waiting on another request.
        while True:
            with self.lock:
                age = max(0, self.clock() - self.at)
                ready = self.data is not None
                if not fresh and ready and age < 30:
                    break
                can_reuse = not fresh and ready and age < 120
                if can_reuse and self.clock() < self.retry_after:
                    break
                pending = self.pending
                if pending is None:
                    self.pending = pending = Future()
                    threading.Thread(target=self._refresh, args=(pending, self.generation),
                                     name='overview-revalidate', daemon=True).start()
                if can_reuse:
                    break
            pending.result(timeout=50)
            fresh = False
        with self.lock:
            data, age = self.data, max(0, self.clock() - self.at)
        if age == float('inf'):
            return self.get(year, fresh=True)
        result = data.get(year)
        if result is None:
            result = dict(summarize([], year, self.org), years=sorted(set(data) | {year}, reverse=True))
        return result, int(age)
