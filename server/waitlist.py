"""5단계(+보완): 대기자 (docs API: /waitlist, /waitlist/offers/{id}/accept|decline, /waitlist/offers/expire).
규칙 출처: noshow/core.py — 보완으로 매장별, 시간 범위, 담당자 지정/아무나가 더해졌다.
- 등록: 이름·휴대폰 검사(core._check), 희망 날짜 + 시간 범위(시작~끝), 담당자(빈 값 = 아무나), 항목
- 빈자리(매장·담당자·시각)가 생기면: 같은 매장, 같은 날, 범위 안, 담당자 일치 또는 아무나 인 '대기' 중
  가장 먼저 등록한 사람에게 제안 (core._offer_next). 제안 예약(offered)을 만들고 만료 = 지금 + 유효시간
- 수락: 예약 confirmed / 거절·만료: 예약 cancelled → 같은 자리를 다음 사람에게 (core.expire_offers)
실제 문자는 보내지 않는다. 보낼 문구(message)만 만든다.
"""
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import mask, norm_phone, validate
from .clock import now_kst, now_slot
from .errors import ApiError
from .custdb import touch
from .shops import check_items, get_shop

router = APIRouter(prefix="/api/v1/waitlist", tags=["대기자"])
SEC = "%Y-%m-%d %H:%M:%S"


class WaitIn(BaseModel):
    shopId: int = 1
    customerName: str
    phone: str
    date: Optional[str] = None
    timeFrom: Optional[str] = None
    timeTo: Optional[str] = None
    slotAt: Optional[str] = None  # 예전 방식(딱 한 시각) 호환
    service: str = ""
    staff: str = ""
    consent: bool = False


class OfferIn(BaseModel):
    shopId: int = 1
    slotAt: str
    staff: str = ""
    waitlistId: Optional[int] = None


def offer_text(shop: str, name: str, slot: str, minutes: int, staff: str = "", staff_label: str = "") -> str:
    who = f" {staff} {staff_label}" if staff else ""
    # core._offer_next 문구에 담당자만 덧붙였다
    return f"[{shop}] {name}님, {slot[5:10]} {slot[11:]}{who} 자리가 비었습니다. {minutes}분 안에 1(예약)/2(거절)을 보내주세요."


def w_out(r: dict, order: int | None = None, sh: dict | None = None) -> dict:
    o = {"id": r["id"], "shopId": r["shop_id"], "customerName": r["name"], "phoneMasked": mask(r["phone"]),
         "date": r["wait_date"], "timeFrom": r["time_from"], "timeTo": r["time_to"], "service": r["service"], "staff": r["staff"],
         "status": r["status"], "offeredSlot": r["offered_slot"], "offeredStaff": r["offered_staff"],
         "offerExpiresAt": r["offer_expires"], "createdAt": r["created_at"].isoformat(timespec="seconds"),
         "slotAt": r["offered_slot"] or f"{r['wait_date']} {r['time_from']}"}
    if order is not None:
        o["order"] = order
    o["accessCode"] = r.get("access_code")  # 방문자 앱 코드 (매장 화면에서 손님에게 알려 줌)
    if r["status"] == "offered" and sh:
        o["message"] = offer_text(sh["name"], r["name"], r["offered_slot"], sh["offer_valid_minutes"], r["offered_staff"] or "", sh["staff_label"])
    return o


def slot_free(c, shop_id: int, staff: str, slot: str) -> bool:
    return not c.execute("select 1 from appts where shop_id=%s and staff=%s and slot=%s and status in ('booked','confirmed','offered')",
                         (shop_id, staff, slot)).fetchone()


def offer_next(c, shop_id: int, staff: str, slot: str, only_id: int | None = None) -> dict | None:
    """빈 자리(매장·담당자·시각)를 조건이 맞는 첫 대기자에게 제안. 호출 측 트랜잭션 안에서 실행."""
    if slot <= now_slot() or not slot_free(c, shop_id, staff, slot):
        return None
    d, t = slot[:10], slot[11:]
    q = ("select * from waitlist where shop_id=%s and status='waiting' and wait_date=%s and time_from<=%s and time_to>=%s "
         "and (staff='' or staff=%s)")
    args = [shop_id, d, t, t, staff]
    if only_id:
        q += " and id=%s"; args.append(only_id)
    w = c.execute(q + " order by id limit 1 for update skip locked", args).fetchone()
    if not w:
        return None
    sh = get_shop(c, shop_id)
    exp = (now_kst() + timedelta(minutes=sh["offer_valid_minutes"])).strftime(SEC)
    w = c.execute("update waitlist set status='offered', offer_expires=%s, offered_slot=%s, offered_staff=%s, slot=%s where id=%s returning *",
                  (exp, slot, staff, slot, w["id"])).fetchone()
    c.execute("insert into appts(shop_id,name,phone,slot,service,staff,status,memo,consent_at) values(%s,%s,%s,%s,%s,%s,'offered','대기자 제안',%s)",
              (shop_id, w["name"], w["phone"], slot, w["service"], staff, w.get("consent_at")))
    o = w_out(w, sh=sh)
    from .notify import log_offer
    log_offer(c, shop_id, w["name"], w["phone"], o["message"])  # 보낼 문자 기록 (실제 발송 없음)
    return o


def _release(c, w: dict, status: str, reason: str):
    c.execute("update appts set status='cancelled', status_changed_at=now(), updated_at=now(), cancel_reason=%s "
              "where shop_id=%s and phone=%s and slot=%s and staff=%s and status='offered'",
              (reason, w["shop_id"], w["phone"], w["offered_slot"], w["offered_staff"] or ""))
    c.execute("update waitlist set status=%s where id=%s", (status, w["id"]))
    return offer_next(c, w["shop_id"], w["offered_staff"] or "", w["offered_slot"])


def expire_due(c) -> int:
    """core.expire_offers 와 같다. 만료된 제안을 정리하고 같은 자리를 다음 대기자에게 넘긴다."""
    now = now_kst().strftime(SEC)
    rows = c.execute("select * from waitlist where status='offered' and offer_expires <= %s order by id for update", (now,)).fetchall()
    for w in rows:
        _release(c, w, "expired", "제안 응답 시간 초과")
    return len(rows)


def _order(c, w) -> int:
    return c.execute("select count(*) n from waitlist where shop_id=%s and wait_date=%s and id<=%s and status in ('waiting','offered')",
                     (w["shop_id"], w["wait_date"], w["id"])).fetchone()["n"]


@router.get("")
def list_wait(shopId: int = 1, date: Optional[str] = None, status: Optional[str] = None, includePast: bool = False):
    """날짜별로 묶은 대기자. 순번은 같은 날 등록 순서."""
    with db.tx() as c:
        expire_due(c)
        sh = get_shop(c, shopId)
        where, args = ["shop_id=%s"], [shopId]
        if date:
            where.append("wait_date=%s"); args.append(date)
        elif not includePast:
            where.append("wait_date || ' ' || time_to > %s"); args.append(now_slot())
        if status:
            where.append("status = any(%s)"); args.append(status.split(","))
        rows = c.execute(f"select * from waitlist where {' and '.join(where)} order by wait_date, id", args).fetchall()
    groups: dict[str, list] = {}
    for r in rows:
        groups.setdefault(r["wait_date"], []).append(r)
    data = []
    for d, g in groups.items():
        n, entries = 0, []
        for r in g:
            if r["status"] in ("waiting", "offered"):
                n += 1
            entries.append(w_out(r, n if r["status"] in ("waiting", "offered") else None, sh))
        data.append({"date": d, "entries": entries})
    return {"data": data, "meta": {"total": len(rows), "now": now_kst().strftime(SEC)}}


@router.get("/summary")
def summary(shopId: int = 1):
    """대기 현황 요약 (오늘 기준): 대기 중 / 제안 중 / 오늘 채운 자리 / 대기자 있는 빈 시간"""
    today, now = now_slot()[:10], now_slot()
    with db.tx() as c:
        expire_due(c)
        get_shop(c, shopId)
        waiting_today = c.execute("select count(*) n from waitlist where shop_id=%s and status='waiting' and wait_date=%s and wait_date||' '||time_to > %s",
                                  (shopId, today, now)).fetchone()["n"]
        waiting_all = c.execute("select count(*) n from waitlist where shop_id=%s and status='waiting' and wait_date||' '||time_to > %s",
                                (shopId, now)).fetchone()["n"]
        offering = c.execute("select count(*) n from waitlist where shop_id=%s and status='offered'", (shopId,)).fetchone()["n"]
        filled = c.execute("select count(*) n from waitlist where shop_id=%s and status='accepted' and wait_date=%s", (shopId, today)).fetchone()["n"]
        # 취소로 비었고 아직 아무도 못 채운 오늘 이후 자리
        open_slots = c.execute("""select count(distinct (a.staff, a.slot)) n from appts a where a.shop_id=%s and a.status='cancelled' and a.slot > %s
            and not exists (select 1 from appts b where b.shop_id=a.shop_id and b.staff=a.staff and b.slot=a.slot and b.status in ('booked','confirmed','offered'))""",
                               (shopId, now)).fetchone()["n"]
    return {"data": {"today": today, "waitingToday": waiting_today, "waitingAll": waiting_all, "offering": offering,
                     "filledToday": filled, "openSlots": open_slots}, "meta": {}}


@router.post("", status_code=201)
def join(body: WaitIn):
    """대기 등록은 매장 직원만 한다 (방문·전화 손님). 손님은 현황판만 본다."""
    if not body.consent:
        raise ApiError(400, "CONSENT_REQUIRED", "손님의 개인정보·문자 수신 동의를 받아야 등록할 수 있어요", {"consent": "동의를 받고 체크해 주세요"})
    phone = norm_phone(body.phone)
    d, tf, tt = body.date, body.timeFrom, body.timeTo
    if body.slotAt and not d:
        d, tf, tt = body.slotAt[:10], body.slotAt[11:], body.slotAt[11:]
    validate(body.customerName, phone, f"{d} {tf}")
    fe = {}
    try:
        datetime.strptime(f"{d} {tt}", core.FMT)
    except (ValueError, TypeError):
        fe["timeTo"] = "끝 시간을 골라 주세요"
    if not fe and tt < tf:
        fe["timeTo"] = "끝 시간이 시작보다 빨라요"
    if not fe and f"{d} {tt}" <= now_slot():
        fe["timeTo"] = "지금 이후 시간을 골라 주세요"
    if fe:
        raise ApiError(400, "VALIDATION_ERROR", "입력값을 확인해 주세요", fe)
    with db.tx() as c:
        sh = get_shop(c, body.shopId)
        fe = check_items(sh, body.service, body.staff, staff_any_ok=True)
        if fe:
            raise ApiError(400, "VALIDATION_ERROR", "입력값을 확인해 주세요", fe)
        if c.execute("select 1 from waitlist where shop_id=%s and wait_date=%s and replace(phone,'-','')=%s and status in ('waiting','offered')",
                     (body.shopId, d, phone.replace("-", ""))).fetchone():
            raise ApiError(409, "ALREADY_WAITING", "이미 이 날 대기자로 등록된 번호예요", {"phone": "이미 대기 중인 번호예요"})
        r = c.execute("insert into waitlist(shop_id,name,phone,wait_date,time_from,time_to,service,staff,slot,consent_at) "
                      "values(%s,%s,%s,%s,%s,%s,%s,%s,%s,now()) returning *",
                      (body.shopId, body.customerName.strip(), phone, d, tf, tt, body.service, body.staff, f"{d} {tf}")).fetchone()
        touch(c, body.shopId, phone, body.customerName)
        order = _order(c, r)
    return {"data": w_out(r, order, sh), "meta": {}}


def _get(c, wid: int) -> dict:
    w = c.execute("select * from waitlist where id=%s for update", (wid,)).fetchone()
    if not w:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "대기자를 찾을 수 없습니다")
    return w


@router.get("/offers/{wid}")
def get_offer(wid: int):
    with db.tx() as c:
        expire_due(c)
        w = _get(c, wid)
        sh = get_shop(c, w["shop_id"])
        nxt = []
        if w["offered_slot"]:
            t = w["offered_slot"][11:]
            nxt = c.execute("select * from waitlist where shop_id=%s and status='waiting' and wait_date=%s and time_from<=%s and time_to>=%s "
                            "and (staff='' or staff=%s) order by id", (w["shop_id"], w["wait_date"], t, t, w["offered_staff"] or "")).fetchall()
    o = w_out(w, sh=sh)
    o["offerValidMinutes"] = sh["offer_valid_minutes"]
    o["staffLabel"], o["serviceLabel"] = sh["staff_label"], sh["service_label"]
    o["next"] = [w_out(n, i + 1) for i, n in enumerate(nxt)]
    return {"data": o, "meta": {"now": now_kst().strftime(SEC)}}


@router.post("/offers/{wid}/accept")
def accept(wid: int):
    with db.tx() as c:
        w = _get(c, wid)
        if w["status"] != "offered":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "진행 중인 제안이 아니에요")
        if w["offer_expires"] <= now_kst().strftime(SEC):
            expire_due(c)
            raise ApiError(422, "OFFER_EXPIRED", "응답 시간이 지나 제안이 끝났어요. 다음 대기자에게 넘어갔어요")
        a = c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() "
                      "where shop_id=%s and phone=%s and slot=%s and staff=%s and status='offered' returning id",
                      (w["shop_id"], w["phone"], w["offered_slot"], w["offered_staff"] or "")).fetchone()
        w = c.execute("update waitlist set status='accepted' where id=%s returning *", (wid,)).fetchone()
    return {"data": w_out(w), "meta": {"appointmentId": a["id"] if a else None}}


@router.post("/offers/{wid}/decline")
def decline(wid: int):
    with db.tx() as c:
        w = _get(c, wid)
        if w["status"] != "offered":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "진행 중인 제안이 아니에요")
        nxt = _release(c, w, "declined", "대기자 거절")
        w = c.execute("select * from waitlist where id=%s", (wid,)).fetchone()
    return {"data": w_out(w), "meta": {"offer": nxt}}


@router.post("/offers/expire")
def expire():
    with db.tx() as c:
        n = expire_due(c)
    return {"data": {"expired": n}, "meta": {}}


@router.post("/offers")
def offer_now(body: OfferIn):
    """빈 자리를 지금 제안 (UI-04 '제안 발송'). waitlistId 를 주면 그 사람에게, 없으면 조건 맞는 첫 사람에게."""
    with db.tx() as c:
        sh = get_shop(c, body.shopId)
        fe = check_items(sh, "", body.staff)
        if fe:
            raise ApiError(400, "VALIDATION_ERROR", "입력값을 확인해 주세요", fe)
        if body.slotAt <= now_slot():
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "지난 시간에는 제안할 수 없어요")
        if not slot_free(c, body.shopId, body.staff, body.slotAt):
            raise ApiError(409, "SLOT_ALREADY_BOOKED", "이미 예약이 있는 자리예요", {"slotAt": "이미 예약이 있어요"})
        if body.waitlistId:
            w = c.execute("select * from waitlist where id=%s and shop_id=%s", (body.waitlistId, body.shopId)).fetchone()
            if not w or w["status"] != "waiting":
                raise ApiError(409, "INVALID_STATUS_TRANSITION", "대기 중인 사람에게만 제안할 수 있어요")
            t = body.slotAt[11:]
            if body.slotAt[:10] != w["wait_date"] or not (w["time_from"] <= t <= w["time_to"]) or (w["staff"] and w["staff"] != body.staff):
                raise ApiError(400, "VALIDATION_ERROR", "손님이 원하는 시간·담당자 범위가 아니에요", {"slotAt": f"{w['time_from']}~{w['time_to']} 사이로 골라 주세요"})
        o = offer_next(c, body.shopId, body.staff, body.slotAt, only_id=body.waitlistId)
    if not o:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "이 자리에 맞는 대기자가 없어요")
    return {"data": o, "meta": {}}


@router.post("/{wid}/cancel")
def leave(wid: int):
    """손님이 대기를 그만둘 때 (대기 중인 사람만)."""
    with db.tx() as c:
        w = _get(c, wid)
        if w["status"] != "waiting":
            raise ApiError(409, "INVALID_STATUS_TRANSITION", "대기 중인 사람만 빼낼 수 있어요")
        w = c.execute("update waitlist set status='declined' where id=%s returning *", (wid,)).fetchone()
    return {"data": w_out(w), "meta": {}}
