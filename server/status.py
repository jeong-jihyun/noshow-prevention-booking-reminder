"""4단계: 예약 상태 처리 (docs API: confirm / cancel / complete + noshow, jobs/tick).
규칙 출처: noshow/core.py
- 확인: booked → confirmed (손님 1 응답과 같음)
- 취소: booked·confirmed → cancelled (손님 2 응답과 같음. 대기자 제안은 5단계에서 연결)
- 방문완료: booked·confirmed → done (core.mark_done). 노쇼로 잘못 처리된 예약도 done 으로 되돌릴 수 있다.
- 노쇼: 예약 시간이 지난 booked·confirmed → noshow (core.mark_noshows). 수동 버튼도 시간이 지난 예약만.
"""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from . import db
from .appointments import _get, out
from .clock import now_slot
from .errors import ApiError
from .waitlist import expire_due, offer_next

router = APIRouter(prefix="/api/v1", tags=["상태 처리"])


class CancelIn(BaseModel):
    reason: Optional[str] = ""


def _move(appt_id: int, allowed: tuple, to: str, msg: str, extra_sql: str = "", extra_args: tuple = (), need_past: bool = False, after=None):
    with db.tx() as c:
        r = _get(c, appt_id)
        if r["status"] not in allowed:
            raise ApiError(409, "INVALID_STATUS_TRANSITION", msg)
        if need_past and r["slot"] > now_slot():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "예약 시간이 지나야 노쇼로 표시할 수 있어요")
        r = c.execute(f"update appts set status=%s, status_changed_at=now(), updated_at=now(){extra_sql} where id=%s returning *",
                      (to, *extra_args, appt_id)).fetchone()
        extra = after(c, r) if after else None
    return (r, extra) if after else r


@router.post("/appointments/{appt_id}/confirm")
def confirm(appt_id: int):
    r = _move(appt_id, ("booked",), "confirmed", "확인대기 상태의 예약만 확인 처리할 수 있어요")
    return {"data": out(r, full_phone=True), "meta": {}}


@router.post("/appointments/{appt_id}/cancel")
def cancel(appt_id: int, body: CancelIn | None = None):
    reason = ((body.reason if body else "") or "").strip()[:100]
    r, offer = _move(appt_id, ("booked", "confirmed"), "cancelled", "확인대기·예약확정 상태만 취소할 수 있어요",
                     ", cancel_reason=%s", (reason,), after=lambda c, r: offer_next(c, r["shop_id"], r["staff"], r["slot"]))
    return {"data": out(r, full_phone=True), "meta": {"offer": offer}}  # 같은 시간 첫 대기자에게 자동 제안 (core._offer_next)


@router.post("/appointments/{appt_id}/complete")
def complete(appt_id: int):
    r = _move(appt_id, ("booked", "confirmed", "noshow"), "done", "방문 완료로 바꿀 수 있는 예약이 아닙니다")
    return {"data": out(r, full_phone=True), "meta": {}}


@router.post("/appointments/{appt_id}/noshow")
def noshow(appt_id: int):
    r = _move(appt_id, ("booked", "confirmed"), "noshow", "확인대기·예약확정 상태만 노쇼로 표시할 수 있어요", need_past=True)
    return {"data": out(r, full_phone=True), "meta": {}}


@router.post("/jobs/tick")
def tick():
    """주기 작업. GitHub Actions(10분마다)와 화면을 열 때 호출. 여러 번 불려도 결과가 같다(멱등).
    노쇼 판정 + 대기자 제안 만료(core.expire_offers). 6단계에서 알림 발송이 더해진다."""
    now = now_slot()
    with db.tx() as c:
        n = c.execute("update appts set status='noshow', status_changed_at=now(), updated_at=now() "
                      "where status in ('booked','confirmed') and slot <= %s", (now,)).rowcount
        e = expire_due(c)
        # 시간이 지난 제안·대기는 정리 (지난 시간은 제안하지 않는다)
        c.execute("update appts set status='cancelled', status_changed_at=now(), updated_at=now(), cancel_reason='시간 지남' where status='offered' and slot <= %s", (now,))
        c.execute("update waitlist set status='expired' where status='waiting' and wait_date || ' ' || time_to <= %s", (now,))
        c.execute("update waitlist set status='expired' where status='offered' and offered_slot <= %s", (now,))
    return {"data": {"now": now, "noshowMarked": n, "offersExpired": e}, "meta": {}}
