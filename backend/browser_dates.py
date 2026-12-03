"""Filesystem creation dates used by the File Browser's folder sorting."""

import math
import sys
from pathlib import Path
from typing import Optional


def path_creation_time(path: Path) -> Optional[float]:
    """Read birth time, without mistaking Unix metadata changes for creation."""
    try:
        stat = path.stat()
    except OSError:
        return None
    fields = ("st_birthtime", "st_ctime") if sys.platform == "win32" else ("st_birthtime",)
    # Windows Python 3.11 exposes creation time as st_ctime. On Unix that
    # field records metadata changes and must never be used as a birth time.
    for field in fields:
        try:
            value = float(getattr(stat, field))
        except (AttributeError, TypeError, ValueError, OverflowError):
            continue
        if math.isfinite(value) and value > 0:
            return value
    return None
