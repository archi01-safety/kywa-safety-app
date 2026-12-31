"""KYWA-only capacity control. This is a thread limit, not an ASGI process count."""
import logging
import threading
import time
from pathlib import Path


ANALYSIS_CEILING = 2
metrics = logging.getLogger("uvicorn.error")


def memory_pressure():
    """Check the service cgroup, not the memory of the shared Linux host."""
    for directory, current, maximum in (
        ("/sys/fs/cgroup", "memory.current", "memory.max"),
        ("/sys/fs/cgroup/memory", "memory.usage_in_bytes", "memory.limit_in_bytes"),
    ):
        try:
            root = Path(directory)
            limit = int((root / maximum).read_text())
            return limit > 0 and int((root / current).read_text()) >= limit * .8
        except (OSError, ValueError):
            continue
    return False


class AnalysisWindow:
    def __init__(self, ceiling, pressured=memory_pressure, clock=time.monotonic):
        if ceiling not in (2, 3, 4):
            raise ValueError("Invalid KYWA analysis ceiling")
        self.ceiling = ceiling
        self.pressured = pressured
        self.clock = clock
        self.lock = threading.Lock()
        self.until = 0.

    def backoff(self):
        with self.lock:
            if self.clock() >= self.until:
                metrics.info("kywa_analysis reduced_to=2 cooldown_seconds=45")
            self.until = self.clock() + 45

    def target(self, demand):
        if demand <= 2 or self.ceiling == 2:
            return 2
        with self.lock:
            if self.clock() < self.until:
                return 2
        if self.pressured():
            self.backoff()
            return 2
        return min(demand, self.ceiling)
