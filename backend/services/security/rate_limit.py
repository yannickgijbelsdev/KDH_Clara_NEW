"""Sliding-window rate limiter for sensitive unauthenticated endpoints."""
import time
from collections import defaultdict, deque

from fastapi import HTTPException

_hits = defaultdict(deque)


def enforce(bucket: str, key: str, limit: int, window_seconds: int) -> None:
    now = time.time()
    q = _hits[f"{bucket}:{key}"]
    while q and q[0] <= now - window_seconds:
        q.popleft()
    if len(q) >= limit:
        retry = int(q[0] + window_seconds - now) + 1
        raise HTTPException(
            status_code=429,
            detail=f"Too many attempts. Try again in {retry}s.",
            headers={"Retry-After": str(retry)},
        )
    q.append(now)
