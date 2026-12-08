"""Path traversal protection for locally served files."""
from pathlib import Path

from fastapi import HTTPException


def safe_path(base, key: str) -> Path:
    """Resolve key inside base; 404 for anything escaping the directory (../, absolute paths, symlinks)."""
    root = Path(base).resolve()
    candidate = (root / (key or "")).resolve()
    if candidate == root or root not in candidate.parents:
        raise HTTPException(status_code=404, detail="File not found")
    return candidate
