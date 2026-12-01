"""4단계: 예약 상태 처리 (docs API: confirm / cancel / complete + noshow, jobs/tick).
규칙 출처: noshow/core.py
- 확인: booked → confirmed (손님 1 응답과 같음)
- 취소: booked·confirmed → cancelled (손님 2 응답과 같음. 대기자 제안은 5단계에서 연결)
- 방문완료: QR로만 (server/checkin.py). 직원이 누르는 방문완료는 5단계 보완3에서 없앴다.
- 노쇼: 예약 시간 + 30분(QR 인정 시간)이 지난 booked·confirmed → noshow (core.mark_noshows + 유예). 수동 버튼도 같은 기준.
"""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from . import db
from .appointments import _get, out
from datetime import datetime, timedelta

from noshow import core
from .clock import now_kst, now_slot
from .errors import ApiError
from .waitlist import expire_due, offer_next
from .notify import send_due

router = APIRouter(prefix="/api/v1", tags=["상태 처리"])


class CancelIn(BaseModel):
    reason: Optional[str] = ""


def _move(appt_id: int, allowed: tuple, to: str, msg: str, extra_sql: str = "", extra_args: tuple = (), need_past: bool = False, after=None):
    with db.tx() as c:
        r = _get(c, appt_id)
        if r["status"] not in allowed:
            raise ApiError(409, "INVALID_STATUS_TRANSITION", msg)
        if need_past and r["slot"] > grace_cut():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "예약 30분이 지나야 노쇼로 표시할 수 있어요 (그 전에는 QR 방문 확인 가능)")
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


def grace_cut() -> str:
    """이 시각 이전 예약은 QR 인정 시간(예약 후 30분)이 끝났다."""
    return (now_kst() - timedelta(minutes=30)).strftime(core.FMT)


@router.post("/appointments/{appt_id}/complete")
def complete(appt_id: int):
    raise ApiError(409, "QR_REQUIRED", "방문완료는 손님 QR을 찍어야만 할 수 있어요")


@router.post("/appointments/{appt_id}/noshow")
def noshow(appt_id: int):
    r = _move(appt_id, ("booked", "confirmed"), "noshow", "확인대기·예약확정 상태만 노쇼로 표시할 수 있어요", need_past=True)
    return {"data": out(r, full_phone=True), "meta": {}}


@router.post("/jobs/tick")
def tick():
    """주기 작업. GitHub Actions(10분마다)와 화면을 열 때 호출. 여러 번 불려도 결과가 같다(멱등).
    노쇼 판정 + 대기자 제안 만료(core.expire_offers) + 예약 알림 발송(core.send_due, 매장마다)."""
    now = now_slot()
    with db.tx() as c:
        n = c.execute("update appts set status='noshow', status_changed_at=now(), updated_at=now() "
                      "where status in ('booked','confirmed') and slot < %s", (grace_cut(),)).rowcount
        e = expire_due(c)
        # 시간이 지난 제안·대기는 정리 (지난 시간은 제안하지 않는다)
        c.execute("update appts set status='cancelled', status_changed_at=now(), updated_at=now(), cancel_reason='시간 지남' where status='offered' and slot <= %s", (now,))
        c.execute("update waitlist set status='expired' where status='waiting' and wait_date || ' ' || time_to <= %s", (now,))
        c.execute("update waitlist set status='expired' where status='offered' and offered_slot <= %s", (now,))
        sent = failed = 0
        for sh in c.execute("select * from shops order by id").fetchall():
            r = send_due(c, sh)
            sent += r["sent"]; failed += r["failed"]
    return {"data": {"now": now, "noshowMarked": n, "offersExpired": e, "remindersSent": sent, "remindersFailed": failed}, "meta": {}}
