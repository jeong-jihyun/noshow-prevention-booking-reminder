"""방문자용 앱 API. 로그인: 휴대폰 번호 + 예약 코드(4자리, 매장이 알려 줌). 문자 인증 없음(무료 원칙).
- 10분 안에 5번 틀리면 그 번호는 10분 동안 막는다 (코드 맞혀 보기 방지).
- 로그인하면 같은 번호의 예약을 모든 매장에서 볼 수 있다.
- 확인(1)·취소(2)는 손님 문자 답장(core.handle_reply)과 같은 규칙. 취소하면 그 자리를 대기자에게 제안한다.
"""
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Header
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import norm_phone
from .checkin import window_of
from .clock import now_slot
from .errors import ApiError
from .waitlist import _release, expire_due, offer_next
from .clock import now_kst

router = APIRouter(prefix="/api/v1/visitor", tags=["방문자 앱"])
MAX_FAIL, LOCK_MIN, SESSION_DAYS = 5, 10, 30


class LoginIn(BaseModel):
    phone: str
    code: str


def digits(p: str) -> str:
    return "".join(ch for ch in (p or "") if ch.isdigit())


def mask_name(n: str) -> str:
    return n[0] + "*" * (len(n) - 2) + n[-1] if len(n) > 2 else (n[0] + "*" if n else "")


@router.post("/login")
def login(body: LoginIn):
    p = digits(norm_phone(body.phone))
    if len(p) not in (10, 11) or not core.PHONE.match(norm_phone(body.phone)):
        raise ApiError(400, "VALIDATION_ERROR", "휴대폰 번호를 확인해 주세요", {"phone": "010-0000-0000 형식으로 입력해 주세요"})
    code = digits(body.code)
    if len(code) != 4:
        raise ApiError(400, "VALIDATION_ERROR", "예약 코드 4자리를 입력해 주세요", {"code": "숫자 4자리예요"})
    with db.tx() as c:
        fails = c.execute("select count(*) n from visitor_attempts where phone=%s and not ok and at > now() - %s::interval",
                          (p, f"{LOCK_MIN} minutes")).fetchone()["n"]
        if fails >= MAX_FAIL:
            raise ApiError(429, "RATE_LIMITED", f"여러 번 틀려서 {LOCK_MIN}분 동안 막혔어요. 잠시 후 다시 시도해 주세요")
        a = c.execute("select name from appts where regexp_replace(phone,'\\D','','g')=%s and access_code=%s and status<>'offered' "
                      "union all select name from waitlist where replace(phone,'-','')=%s and access_code=%s limit 1", (p, code, p, code)).fetchone()
        c.execute("insert into visitor_attempts(phone, ok) values(%s,%s)", (p, bool(a)))
    if not a:
        # 위 트랜잭션은 이미 저장됨(실패 기록이 오류와 함께 되돌려지지 않게 밖에서 오류를 낸다)
        left = MAX_FAIL - fails - 1
        raise ApiError(401, "LOGIN_FAILED", f"번호나 예약 코드가 맞지 않아요 (남은 기회 {left}번)", {"code": "매장에서 받은 4자리 코드를 확인해 주세요"})
    with db.tx() as c:
        tok = secrets.token_hex(24)
        c.execute("insert into visitor_sessions(token, phone, expires_at) values(%s,%s, now() + %s::interval)", (tok, p, f"{SESSION_DAYS} days"))
    return {"data": {"token": tok, "name": mask_name(a["name"])}, "meta": {"expiresInDays": SESSION_DAYS}}


def me(c, token: str | None) -> str:
    if not token:
        raise ApiError(401, "UNAUTHENTICATED", "다시 로그인해 주세요")
    s = c.execute("select phone from visitor_sessions where token=%s and expires_at > now()", (token,)).fetchone()
    if not s:
        raise ApiError(401, "UNAUTHENTICATED", "로그인이 끝났어요. 다시 로그인해 주세요")
    return s["phone"]


def v_out(r: dict) -> dict:
    now = now_slot()
    start, end = window_of(r["slot"])
    future = r["slot"] > now
    return {"id": r["id"], "shop": {"id": r["shop_id"], "name": r["shop_name"], "industry": r["industry"],
                                    "serviceLabel": r["service_label"], "staffLabel": r["staff_label"]},
            "customerName": mask_name(r["name"]), "slotAt": r["slot"], "service": r["service"], "staff": r["staff"],
            "status": r["status"], "checkinToken": r["checkin_token"] if r["status"] in ("booked", "confirmed", "done") else None,
            "checkedInAt": r["checked_in_at"].isoformat(timespec="seconds") if r["checked_in_at"] else None,
            "windowFrom": start.strftime("%H:%M"), "windowTo": end.strftime("%H:%M"),
            "requested": r["status"] == "booked" and r.get("source") == "visitor",   # 손님이 신청 → 매장 확정 기다리는 중
            "canConfirm": r["status"] == "booked" and future and r.get("source") != "visitor", "canCancel": r["status"] in ("booked", "confirmed") and future}


Q = ("select a.*, s.name shop_name, s.industry, s.service_label, s.staff_label from appts a join shops s on s.id=a.shop_id "
     "where regexp_replace(a.phone,'\\D','','g')=%s and a.status<>'offered' "
     "and not (a.memo='대기자 제안' and a.status='cancelled')")   # 거절·만료된 빈자리 제안은 손님 예약이 아니다


def o_out(w: dict) -> dict:
    return {"id": w["id"], "shop": {"id": w["shop_id"], "name": w["shop_name"]}, "slotAt": w["offered_slot"], "staff": w["offered_staff"] or "",
            "staffLabel": w["staff_label"], "service": w["service"], "expiresAt": w["offer_expires"]}


@router.get("/me")
def my_appointments(x_visitor_token: str | None = Header(default=None)):
    with db.tx() as c:
        p = me(c, x_visitor_token)
        expire_due(c)
        rows = c.execute(Q + " order by a.slot desc limit 50", (p,)).fetchall()
        offers = c.execute("select w.*, s.name shop_name, s.staff_label from waitlist w join shops s on s.id=w.shop_id "
                           "where replace(w.phone,'-','')=%s and w.status='offered' order by w.offer_expires", (p,)).fetchall()
        waits = c.execute("select w.*, s.name shop_name from waitlist w join shops s on s.id=w.shop_id where replace(w.phone,'-','')=%s "
                          "and w.status='waiting' and w.wait_date || ' ' || w.time_to > %s order by w.wait_date", (p, now_slot())).fetchall()
        qs = c.execute("""select q.*, s.name shop_name, (select count(*) from queue x where x.shop_id=q.shop_id and x.qdate=q.qdate
              and x.status='waiting' and x.number<q.number) ahead from queue q join shops s on s.id=q.shop_id
            where q.phone=%s and q.qdate=%s order by q.created_at desc""", (p, now_slot()[:10])).fetchall()
    now = now_slot()
    up = sorted([v_out(r) for r in rows if r["slot"] > now and r["status"] in ("booked", "confirmed")], key=lambda x: x["slotAt"])
    past = [v_out(r) for r in rows if not (r["slot"] > now and r["status"] in ("booked", "confirmed"))]
    shops = {}
    for r in rows:
        shops[r["shop_id"]] = {"id": r["shop_id"], "name": r["shop_name"], "industry": r["industry"]}
    for w in offers + waits:
        shops.setdefault(w["shop_id"], {"id": w["shop_id"], "name": w["shop_name"], "industry": ""})
    nm = rows[0]["name"] if rows else (offers[0]["name"] if offers else (waits[0]["name"] if waits else ""))
    return {"data": {"name": mask_name(nm) if nm else "", "upcoming": up, "past": past, "shops": list(shops.values()),
                     "offers": [o_out(w) for w in offers],
                     "waits": [{"id": w["id"], "shop": {"id": w["shop_id"], "name": w["shop_name"]}, "date": w["wait_date"],
                                "timeFrom": w["time_from"], "timeTo": w["time_to"], "staff": w["staff"]} for w in waits],
                     "queues": [{"token": q["token"], "shop": {"id": q["shop_id"], "name": q["shop_name"]}, "number": q["number"],
                                 "status": q["status"], "ahead": q["ahead"] if q["status"] == "waiting" else 0} for q in qs]}, "meta": {}}


def _my_offer(c, p: str, wid: int) -> dict:
    w = c.execute("select * from waitlist where id=%s and replace(phone,'-','')=%s for update", (wid, p)).fetchone()
    if not w:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "제안을 찾을 수 없어요")
    if w["status"] != "offered":
        raise ApiError(409, "INVALID_STATUS_TRANSITION", "이미 끝난 제안이에요")
    if w["offer_expires"] <= now_kst().strftime("%Y-%m-%d %H:%M:%S"):
        raise ApiError(422, "OFFER_EXPIRED", "응답 시간이 지나 다음 분께 넘어갔어요")
    return w


@router.post("/me/offers/{wid}/accept")
def accept_offer(wid: int, x_visitor_token: str | None = Header(default=None)):
    """빈자리 제안 수락 (문자 '1'과 같다)"""
    with db.tx() as c:
        p = me(c, x_visitor_token)
        expire_due(c)
        w = _my_offer(c, p, wid)
        a = c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() "
                      "where shop_id=%s and phone=%s and slot=%s and staff=%s and status='offered' returning id",
                      (w["shop_id"], w["phone"], w["offered_slot"], w["offered_staff"] or "")).fetchone()
        c.execute("update waitlist set status='accepted' where id=%s", (wid,))
    return {"data": {"accepted": True, "appointmentId": a["id"] if a else None}, "meta": {}}


@router.post("/me/offers/{wid}/decline")
def decline_offer(wid: int, x_visitor_token: str | None = Header(default=None)):
    """빈자리 제안 거절 (문자 '2'와 같다) → 다음 대기자에게"""
    with db.tx() as c:
        p = me(c, x_visitor_token)
        expire_due(c)
        w = _my_offer(c, p, wid)
        _release(c, w, "declined", "대기자 거절(방문자 앱)")
    return {"data": {"declined": True}, "meta": {}}


def _mine(c, p: str, appt_id: int) -> dict:
    r = c.execute(Q + " and a.id=%s for update of a", (p, appt_id)).fetchone()
    if not r:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "예약을 찾을 수 없어요")
    return r


@router.post("/me/appointments/{appt_id}/confirm")
def confirm(appt_id: int, x_visitor_token: str | None = Header(default=None)):
    """손님 '1' 답장과 같다."""
    with db.tx() as c:
        p = me(c, x_visitor_token)
        r = _mine(c, p, appt_id)
        if r["status"] != "booked" or r["slot"] <= now_slot():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "확인할 수 있는 예약이 아니에요")
        if r.get("source") == "visitor":
            raise ApiError(409, "STORE_CONFIRM_REQUIRED", "손님이 신청한 예약은 매장이 확정해요")
        c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() where id=%s", (appt_id,))
        r = _mine(c, p, appt_id)
    return {"data": v_out(r), "meta": {}}


@router.post("/me/appointments/{appt_id}/cancel")
def cancel(appt_id: int, x_visitor_token: str | None = Header(default=None)):
    """손님 '2' 답장과 같다. 그 자리는 대기자에게 제안한다."""
    with db.tx() as c:
        p = me(c, x_visitor_token)
        r = _mine(c, p, appt_id)
        if r["status"] not in ("booked", "confirmed") or r["slot"] <= now_slot():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "취소할 수 있는 예약이 아니에요")
        c.execute("update appts set status='cancelled', cancel_reason='손님 취소(방문자 앱)', status_changed_at=now(), updated_at=now() where id=%s", (appt_id,))
        offer_next(c, r["shop_id"], r["staff"], r["slot"])
        r = _mine(c, p, appt_id)
    return {"data": v_out(r), "meta": {}}


@router.post("/logout")
def logout(x_visitor_token: str | None = Header(default=None)):
    with db.tx() as c:
        if x_visitor_token:
            c.execute("delete from visitor_sessions where token=%s", (x_visitor_token,))
    return {"data": {"ok": True}, "meta": {}}
