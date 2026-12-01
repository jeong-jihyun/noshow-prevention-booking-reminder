"""5단계: 대기자 (docs API: /waitlist, /waitlist/offers/{id}/accept|decline, /waitlist/offers/expire).
규칙 출처: noshow/core.py
- join_waitlist: 이름·휴대폰·희망 시간 검사(core._check), 등록 순서(id)대로 대기
- _offer_next: 빈 시간을 '대기 중'인 사람 중 가장 먼저 등록한 사람에게 제안, 예약(offered) 1건을 만들고 만료 = 지금 + 유효시간
- 수락(1·네): 예약 confirmed / 거절(2·아니오): 예약 cancelled → 다음 대기자
- expire_offers: 만료 시각이 지난 제안은 예약 cancelled, 대기자 expired → 다음 대기자
실제 문자는 보내지 않는다. 보낼 문구(message)만 만들어 화면에 보여 준다.
"""
from datetime import datetime, timedelta
from typing import Optional

import psycopg
from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import mask, norm_phone, validate
from .clock import now_kst, now_slot
from .errors import ApiError

router = APIRouter(prefix="/api/v1/waitlist", tags=["대기자"])
SEC = "%Y-%m-%d %H:%M:%S"


class WaitIn(BaseModel):
    customerName: str
    phone: str
    slotAt: str


class OfferIn(BaseModel):
    slotAt: str


def settings(c) -> dict:
    return c.execute("select * from settings where id=1").fetchone() or {"shop": "매장", "offer_valid_minutes": 15}


def offer_text(shop: str, name: str, slot: str, minutes: int) -> str:
    # core._offer_next 문구와 같다
    return f"[{shop}] {name}님, {slot[5:10]} {slot[11:]} 자리가 비었습니다. {minutes}분 안에 1(예약)/2(거절)을 보내주세요."


def w_out(r: dict, order: int | None = None, shop: str = "", minutes: int = 15) -> dict:
    o = {"id": r["id"], "customerName": r["name"], "phoneMasked": mask(r["phone"]), "slotAt": r["slot"], "status": r["status"],
         "offerExpiresAt": r["offer_expires"], "createdAt": r["created_at"].isoformat(timespec="seconds")}
    if order is not None:
        o["order"] = order
    if r["status"] == "offered":
        o["message"] = offer_text(shop, r["name"], r["slot"], minutes)
    return o


def slot_free(c, slot: str) -> bool:
    return not c.execute("select 1 from appts where slot=%s and status in ('booked','confirmed','offered')", (slot,)).fetchone()


def offer_next(c, slot: str) -> dict | None:
    """core._offer_next 와 같다. 호출 측 트랜잭션 안에서 실행."""
    if slot <= now_slot() or not slot_free(c, slot):
        return None  # 지난 시간이거나 이미 차 있으면 제안하지 않는다
    w = c.execute("select * from waitlist where slot=%s and status='waiting' order by id limit 1 for update skip locked", (slot,)).fetchone()
    if not w:
        return None
    st = settings(c)
    exp = (now_kst() + timedelta(minutes=st["offer_valid_minutes"])).strftime(SEC)
    w = c.execute("update waitlist set status='offered', offer_expires=%s where id=%s returning *", (exp, w["id"])).fetchone()
    c.execute("insert into appts(name,phone,slot,status,memo) values(%s,%s,%s,'offered','대기자 제안')", (w["name"], w["phone"], slot))
    return w_out(w, shop=st["shop"], minutes=st["offer_valid_minutes"])


def expire_due(c) -> int:
    """core.expire_offers 와 같다. 만료된 제안을 정리하고 다음 대기자에게 넘긴다."""
    now = now_kst().strftime(SEC)
    rows = c.execute("select * from waitlist where status='offered' and offer_expires <= %s order by id for update", (now,)).fetchall()
    for w in rows:
        c.execute("update appts set status='cancelled', status_changed_at=now(), updated_at=now(), cancel_reason='제안 응답 시간 초과' "
                  "where phone=%s and slot=%s and status='offered'", (w["phone"], w["slot"]))
        c.execute("update waitlist set status='expired' where id=%s", (w["id"],))
        offer_next(c, w["slot"])
    return len(rows)


@router.get("")
def list_wait(slotAt: Optional[str] = None, status: Optional[str] = None, includePast: bool = False):
    with db.tx() as c:
        expire_due(c)
        st = settings(c)
        where, args = [], []
        if slotAt:
            where.append("slot=%s"); args.append(slotAt)
        elif not includePast:
            where.append("slot > %s"); args.append(now_slot())
        if status:
            where.append("status = any(%s)"); args.append(status.split(","))
        w = ("where " + " and ".join(where)) if where else ""
        rows = c.execute(f"select * from waitlist {w} order by slot, id", args).fetchall()
        free = {s: slot_free(c, s) for s in {r["slot"] for r in rows}}
    groups: dict[str, list] = {}
    for r in rows:
        groups.setdefault(r["slot"], []).append(r)
    data = [{"slotAt": s, "slotFree": free[s], "entries": [w_out(r, i + 1, st["shop"], st["offer_valid_minutes"]) for i, r in enumerate(g)]}
            for s, g in groups.items()]
    return {"data": data, "meta": {"total": len(rows), "now": now_kst().strftime(SEC)}}


@router.post("", status_code=201)
def join(body: WaitIn):
    phone = norm_phone(body.phone)
    validate(body.customerName, phone, body.slotAt)
    if body.slotAt <= now_slot():
        raise ApiError(400, "VALIDATION_ERROR", "지난 시간에는 대기 등록을 할 수 없어요", {"slotAt": "지금 이후 시간을 골라 주세요"})
    with db.tx() as c:
        if c.execute("select 1 from waitlist where slot=%s and replace(phone,'-','')=%s and status in ('waiting','offered')",
                     (body.slotAt, phone.replace("-", ""))).fetchone():
            raise ApiError(409, "ALREADY_WAITING", "이미 이 시간 대기자로 등록된 번호예요", {"phone": "이미 대기 중인 번호예요"})
        r = c.execute("insert into waitlist(name,phone,slot) values(%s,%s,%s) returning *", (body.customerName.strip(), phone, body.slotAt)).fetchone()
        order = c.execute("select count(*) n from waitlist where slot=%s and id<=%s and status in ('waiting','offered')", (body.slotAt, r["id"])).fetchone()["n"]
        free = slot_free(c, body.slotAt)
    return {"data": w_out(r, order), "meta": {"slotFree": free}}


def _offer(c, wid: int) -> dict:
    w = c.execute("select * from waitlist where id=%s for update", (wid,)).fetchone()
    if not w:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "제안을 찾을 수 없습니다")
    return w


@router.get("/offers/{wid}")
def get_offer(wid: int):
    with db.tx() as c:
        expire_due(c)
        w = _offer(c, wid)
        st = settings(c)
        nxt = c.execute("select * from waitlist where slot=%s and status='waiting' order by id", (w["slot"],)).fetchall()
    o = w_out(w, shop=st["shop"], minutes=st["offer_valid_minutes"])
    o["offerValidMinutes"] = st["offer_valid_minutes"]
    o["next"] = [w_out(n, i + 1) for i, n in enumerate(nxt)]
    return {"data": o, "meta": {"now": now_kst().strftime(SEC)}}


@router.post("/offers/{wid}/accept")
def accept(wid: int):
    with db.tx() as c:
        w = _offer(c, wid)
        if w["status"] != "offered":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "진행 중인 제안이 아니에요")
        if w["offer_expires"] <= now_kst().strftime(SEC):
            expire_due(c)
            raise ApiError(422, "OFFER_EXPIRED", "응답 시간이 지나 제안이 끝났어요. 다음 대기자에게 넘어갔어요")
        a = c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() where phone=%s and slot=%s and status='offered' returning id",
                      (w["phone"], w["slot"])).fetchone()
        w = c.execute("update waitlist set status='accepted' where id=%s returning *", (wid,)).fetchone()
    return {"data": w_out(w), "meta": {"appointmentId": a["id"] if a else None}}


@router.post("/offers/{wid}/decline")
def decline(wid: int):
    with db.tx() as c:
        w = _offer(c, wid)
        if w["status"] != "offered":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "진행 중인 제안이 아니에요")
        c.execute("update appts set status='cancelled', status_changed_at=now(), updated_at=now(), cancel_reason='대기자 거절' "
                  "where phone=%s and slot=%s and status='offered'", (w["phone"], w["slot"]))
        w = c.execute("update waitlist set status='declined' where id=%s returning *", (wid,)).fetchone()
        nxt = offer_next(c, w["slot"])
    return {"data": w_out(w), "meta": {"offer": nxt}}


@router.post("/offers/expire")
def expire():
    with db.tx() as c:
        n = expire_due(c)
    return {"data": {"expired": n}, "meta": {}}


@router.post("/offers")
def offer_now(body: OfferIn):
    """빈 시간에 대기자가 있으면 지금 첫 대기자에게 제안 (UI-04 '제안 발송')."""
    with db.tx() as c:
        if body.slotAt <= now_slot():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "지난 시간에는 제안할 수 없어요")
        if not slot_free(c, body.slotAt):
            raise ApiError(409, "SLOT_ALREADY_BOOKED", "이미 예약이 있는 시간이에요")
        o = offer_next(c, body.slotAt)
    if not o:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "이 시간에 대기 중인 사람이 없어요")
    return {"data": o, "meta": {}}


@router.post("/{wid}/cancel")
def leave(wid: int):
    """손님이 대기를 그만둘 때 (대기 중인 사람만)."""
    with db.tx() as c:
        w = _offer(c, wid)
        if w["status"] != "waiting":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "대기 중인 사람만 빼낼 수 있어요")
        w = c.execute("update waitlist set status='declined' where id=%s returning *", (wid,)).fetchone()
    return {"data": w_out(w), "meta": {}}
