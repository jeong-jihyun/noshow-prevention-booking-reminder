"""시간 기준: 한국 시간(Asia/Seoul). 예약 시간(slot)은 'YYYY-MM-DD HH:MM' 한국 시각 문자열이다."""
import os
from datetime import datetime, timedelta, timezone

from noshow import core

KST = timezone(timedelta(hours=9))


def now_kst() -> datetime:
    fixed = os.environ.get("FAKE_NOW")  # 시험용: 'YYYY-MM-DD HH:MM'
    if fixed:
        return datetime.strptime(fixed, core.FMT)
    return datetime.now(KST).replace(tzinfo=None, second=0, microsecond=0)


def now_slot() -> str:
    return now_kst().strftime(core.FMT)
