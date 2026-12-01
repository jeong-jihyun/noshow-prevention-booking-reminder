"""QR 방문 확인 (5단계 보완3). 방문완료는 QR로만 된다.
- 예약마다 추측할 수 없는 체크인 코드(checkin_token)가 있고, 손님 화면(#ticket/코드)에 QR로 보인다.
- 직원이 매장 앱 카메라로 그 QR을 찍으면 POST /checkin → 방문완료(done).
- 인정 시간: 예약 30분 전 ~ 30분 후. 30분이 지나도 안 찍으면 자동 노쇼(jobs/tick).
"""
from datetime import datetime, timedelta

from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import out
from .clock import now_kst
from .errors import ApiError

router = APIRouter(prefix="/api/v1", tags=["QR 방문 확인"])
WINDOW = timedelta(minutes=30)


class CheckinIn(BaseModel):
    code: str          # QR 내용 (주소 전체 또는 코드만)
    shopId: int | None = None


def token_of(code: str) -> str:
    t = (code or "").strip().rsplit("/", 1)[-1].split("?")[0].strip()
    return t if t.isalnum() and 16 <= len(t) <= 64 else ""


def window_of(slot: str) -> tuple[datetime, datetime]:
    t = datetime.strptime(slot, core.FMT)
    return t - WINDOW, t + WINDOW


@router.post("/checkin")
def checkin(body: CheckinIn):
    tok = token_of(body.code)
    if not tok:
        raise ApiError(400, "INVALID_QR", "노쇼제로 예약 QR이 아니에요")
    now = now_kst()
    with db.tx() as c:
        r = c.execute("select * from appts where checkin_token=%s for update", (tok,)).fetchone()
        if not r:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "등록되지 않은 QR이에요")
        if body.shopId and r["shop_id"] != body.shopId:
            sh = c.execute("select name from shops where id=%s", (r["shop_id"],)).fetchone()
            raise ApiError(409, "OTHER_SHOP", f"다른 매장({sh['name'] if sh else '?'}) 예약이에요")
        if r["status"] == "done":
            raise ApiError(409, "ALREADY_CHECKED_IN", f"이미 방문 확인된 예약이에요 ({r['checked_in_at']:%H:%M})", {"appointment": str(r["id"])})
        if r["status"] not in ("booked", "confirmed"):
            label = {"cancelled": "취소된", "noshow": "노쇼 처리된", "offered": "아직 대기자 제안 중인"}.get(r["status"], "")
            raise ApiError(409, "INVALID_STATUS_TRANSITION", f"{label} 예약이라 방문 확인할 수 없어요")
        start, end = window_of(r["slot"])
        if now < start:
            raise ApiError(409, "TOO_EARLY", f"방문 확인은 {start:%H:%M}부터 할 수 있어요 (예약 30분 전)")
        if now > end:
            raise ApiError(409, "TOO_LATE", f"예약 시간 30분이 지나 방문 확인할 수 없어요 ({end:%H:%M} 마감)")
        r = c.execute("update appts set status='done', checked_in_at=now(), status_changed_at=now(), updated_at=now() where id=%s returning *",
                      (r["id"],)).fetchone()
    return {"data": out(r, full_phone=False), "meta": {}}
