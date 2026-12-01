"""손님(방문자 앱) 쪽: 매장 찾기, 예약 신청, 전화번호만으로 들어가기.
- 예약 신청은 '확인대기(booked)'로 들어가고 매장이 확정한다(source='visitor').
- 본인 확인은 전화번호만(사용자 결정). 문자 인증이 없으므로 남의 번호로도 신청될 수 있다 — README에 적어 둔다.
- 손님에게는 다른 손님의 이름·번호를 절대 내보내지 않는다(시간이 찼는지만)."""
import secrets
from datetime import datetime, timedelta
from typing import Optional

import psycopg
from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import norm_phone
from .clock import now_kst, now_slot
from .custdb import touch
from .errors import ApiError
from .shops import PRESETS, get_shop

router = APIRouter(prefix="/api/v1/public", tags=["손님용(공개)"])
SESSION_DAYS = 30


def pshop(s: dict, waiting: int = 0) -> dict:
    return {"id": s["id"], "name": s["name"], "industry": s["industry"], "industryLabel": PRESETS.get(s["industry"], PRESETS["etc"])["label"],
            "apptEnabled": s["appt_enabled"], "queueEnabled": s["queue_enabled"], "partyEnabled": s["party_enabled"],
            "serviceLabel": s["service_label"], "services": s["services"], "staffLabel": s["staff_label"], "staff": s["staff"],
            "openTime": s["open_time"], "closeTime": s["close_time"], "slotMinutes": s["slot_minutes"], "waiting": waiting}


@router.get("/shops")
def shops(q: str = ""):
    d = now_kst().strftime("%Y-%m-%d")
    with db.tx() as c:
        rows = c.execute("""select s.*, (select count(*) from queue where shop_id=s.id and qdate=%s and status='waiting') waiting
            from shops s where s.name ilike %s order by s.id""", (d, f"%{q.strip()}%")).fetchall()
    return {"data": [pshop(r, r["waiting"]) for r in rows], "meta": {}}


@router.get("/shops/{shop_id}/info")
def shop_info(shop_id: int):
    with db.tx() as c:
        return {"data": pshop(get_shop(c, shop_id)), "meta": {}}


def times(s: dict) -> list[str]:
    t = datetime.strptime(s["open_time"], "%H:%M")
    end = datetime.strptime(s["close_time"], "%H:%M")
    out = []
    while t < end:
        out.append(t.strftime("%H:%M"))
        t += timedelta(minutes=s["slot_minutes"])
    return out


@router.get("/shops/{shop_id}/slots")
def slots(shop_id: int, date: str, staff: str = ""):
    """그날 고를 수 있는 시간. 담당을 고르면 그 담당이 찬 시간, '아무나'면 모든 담당이 찬 시간만 막는다."""
    now = now_slot()
    with db.tx() as c:
        s = get_shop(c, shop_id)
        taken = c.execute("select staff, substr(slot,12,5) t from appts where shop_id=%s and substr(slot,1,10)=%s and status in ('booked','confirmed','offered')",
                          (shop_id, date)).fetchall()
    staffs = s["staff"] or [""]
    out = []
    for t in times(s):
        busy = {r["staff"] for r in taken if r["t"] == t}
        if staff:
            full = staff in busy
        else:
            full = all(x in busy for x in staffs)
        out.append({"time": t, "available": not full and f"{date} {t}" > now})
    return {"data": out, "meta": {"date": date}}


class BookIn(BaseModel):
    customerName: str = ""
    phone: str = ""
    date: str = ""
    time: str = ""
    service: str = ""
    staff: str = ""
    party: int = 1
    note: str = ""
    consent: bool = False


@router.post("/shops/{shop_id}/appointments", status_code=201)
def request_booking(shop_id: int, body: BookIn):
    phone = norm_phone(body.phone)
    slot = f"{body.date} {body.time}"
    fe = {}
    if not body.customerName.strip():
        fe["customerName"] = "이름을 넣어 주세요"
    if not core.PHONE.match(phone):
        fe["phone"] = "010-0000-0000 형식으로 넣어 주세요"
    try:
        datetime.strptime(slot, core.FMT)
    except ValueError:
        fe["time"] = "날짜와 시간을 골라 주세요"
    if not body.consent:
        fe["consent"] = "예약 안내 문자 받기에 동의해 주세요"
    with db.tx() as c:
        s = get_shop(c, shop_id)
        if not s["appt_enabled"]:
            raise ApiError(409, "APPT_OFF", "이 매장은 시간 예약을 받지 않아요")
        if "time" not in fe:
            if slot <= now_slot():
                fe["time"] = "지난 시간이에요"
            elif body.time not in times(s):
                fe["time"] = "영업시간 안에서 골라 주세요"
        if body.service and s["services"] and body.service not in s["services"]:
            fe["service"] = f"이 매장에 없는 {s['service_label']}이에요"
        if body.staff and body.staff not in s["staff"]:
            fe["staff"] = f"이 매장에 없는 {s['staff_label']}예요"
        if fe:
            raise ApiError(400, "VALIDATION_ERROR", "입력을 확인해 주세요", fe)
        digits = "".join(ch for ch in phone if ch.isdigit())
        if c.execute("select 1 from appts where shop_id=%s and slot=%s and regexp_replace(phone,'\\D','','g')=%s and status in ('booked','confirmed')",
                     (shop_id, slot, digits)).fetchone():
            raise ApiError(409, "ALREADY_BOOKED", "이 시간에 이미 신청한 예약이 있어요")
        # 담당: 고른 담당, 아니면 그 시간에 빈 담당 중 첫 번째 (담당을 나누지 않는 매장은 빈칸)
        busy = {r["staff"] for r in c.execute("select staff from appts where shop_id=%s and slot=%s and status in ('booked','confirmed','offered')",
                                              (shop_id, slot)).fetchall()}
        cands = [body.staff] if body.staff else (s["staff"] or [""])
        free = [x for x in cands if x not in busy]
        if not free:
            raise ApiError(409, "SLOT_ALREADY_BOOKED", "그 시간은 방금 찼어요. 다른 시간을 골라 주세요", {"time": "다른 시간을 골라 주세요"})
        memo = f"{body.party}명" if s["party_enabled"] and body.party > 1 else ""
        memo = " · ".join(x for x in (memo, body.note.strip()[:200]) if x)
        try:
            r = c.execute("""insert into appts(shop_id,name,phone,slot,service,staff,memo,consent_at,source)
                values(%s,%s,%s,%s,%s,%s,%s,now(),'visitor') returning *""",
                          (shop_id, body.customerName.strip()[:20], phone, slot, body.service, free[0], memo)).fetchone()
        except psycopg.errors.UniqueViolation:
            raise ApiError(409, "SLOT_ALREADY_BOOKED", "그 시간은 방금 찼어요. 다른 시간을 골라 주세요", {"time": "다른 시간을 골라 주세요"})
        touch(c, shop_id, phone, body.customerName)
    return {"data": {"id": r["id"], "shop": {"id": s["id"], "name": s["name"]}, "slotAt": r["slot"], "service": r["service"],
                     "staff": r["staff"], "staffLabel": s["staff_label"], "status": r["status"], "checkinToken": r["checkin_token"]}, "meta": {}}


class EnterIn(BaseModel):
    phone: str = ""


@router.post("/enter")
def enter(body: EnterIn):
    """전화번호만으로 '내 예약·순번' 보기 (사용자 결정: 코드 없음). 기존 방문자 세션을 그대로 만든다."""
    phone = norm_phone(body.phone)
    if not core.PHONE.match(phone):
        raise ApiError(400, "VALIDATION_ERROR", "휴대폰 번호를 확인해 주세요", {"phone": "010-0000-0000 형식으로 넣어 주세요"})
    p = "".join(ch for ch in phone if ch.isdigit())
    tok = secrets.token_hex(24)
    with db.tx() as c:
        c.execute("insert into visitor_sessions(token, phone, expires_at) values(%s,%s, now() + %s::interval)", (tok, p, f"{SESSION_DAYS} days"))
    return {"data": {"token": tok, "phone": phone}, "meta": {"expiresInDays": SESSION_DAYS}}
