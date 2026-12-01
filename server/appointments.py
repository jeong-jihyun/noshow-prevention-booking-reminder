"""예약 API (docs API 설계서 3장). 규칙은 noshow/core.py 와 같다.
- 이름 필수, 휴대폰 01[016789]-XXXX-XXXX, 시간 YYYY-MM-DD HH:MM  (core._check)
- 같은 시간 활성 예약(booked/confirmed/offered) 1건 — 5단계 보완: 매장+담당자별 1건 (담당자 없는 매장은 매장별 1건)
"""
from datetime import datetime
from typing import Optional

import psycopg
from fastapi import APIRouter, Query
from pydantic import BaseModel

from noshow import core
from . import db
from .errors import ApiError
from .custdb import touch
from .shops import check_items, get_shop

router = APIRouter(prefix="/api/v1/appointments", tags=["예약"])
ACTIVE = ("booked", "confirmed", "offered")
STATUSES = ("booked", "confirmed", "cancelled", "offered", "done", "noshow")
EDITABLE = ("booked", "confirmed")


class ApptIn(BaseModel):
    shopId: int = 1
    customerName: str
    phone: str
    slotAt: str
    service: str = ""
    staff: str = ""
    note: str = ""
    consent: bool = False


class ApptPatch(BaseModel):
    customerName: Optional[str] = None
    phone: Optional[str] = None
    slotAt: Optional[str] = None
    service: Optional[str] = None
    staff: Optional[str] = None
    note: Optional[str] = None


def mask(p: str) -> str:
    d = p.replace("-", "")
    return f"{d[:3]}-****-{d[-4:]}" if len(d) >= 10 else "***"


def norm_phone(p: str) -> str:
    d = (p or "").replace("-", "").strip()
    return f"{d[:3]}-{d[3:-4]}-{d[-4:]}" if d.isdigit() and len(d) in (10, 11) else (p or "").strip()


def out(r: dict, full_phone: bool = False) -> dict:
    o = {"id": r["id"], "shopId": r.get("shop_id", 1), "customerName": r["name"], "service": r.get("service", ""), "staff": r.get("staff", ""), "phoneMasked": mask(r["phone"]), "slotAt": r["slot"],
         "status": r["status"], "note": r["memo"], "cancelReason": r.get("cancel_reason", ""),
         "consentAt": r["consent_at"].isoformat(timespec="seconds") if r.get("consent_at") else None,
         "checkedInAt": r["checked_in_at"].isoformat(timespec="seconds") if r.get("checked_in_at") else None,
         "createdAt": r["created_at"].isoformat(timespec="seconds"), "updatedAt": r["updated_at"].isoformat(timespec="seconds")}
    if full_phone:
        o["phone"] = r["phone"]
        o["checkinToken"] = r.get("checkin_token")  # 손님 QR 화면 주소에 쓰는 코드 (매장 직원에게만)
        o["accessCode"] = r.get("access_code")      # (예전) 방문자 앱 로그인 코드
    o["source"] = r.get("source", "staff")        # staff=매장 등록, visitor=손님 신청
    return o


def validate(name: str, phone: str, slot: str) -> None:
    """core._check 를 그대로 호출하고, 실패한 칸을 fieldErrors 로 알려 준다."""
    fe = {}
    if not (name or "").strip():
        fe["customerName"] = "이름을 입력해 주세요"
    if not core.PHONE.match(phone or ""):
        fe["phone"] = "010-0000-0000 형식으로 입력해 주세요"
    try:
        datetime.strptime(slot or "", core.FMT)
    except ValueError:
        fe["slotAt"] = "시간은 YYYY-MM-DD HH:MM 형식이어야 해요"
    if fe:
        raise ApiError(400, "VALIDATION_ERROR", "입력값을 확인해 주세요", fe)
    core._check(name, phone, slot)  # 같은 규칙 재확인 (규칙이 바뀌면 여기서 드러남)


def slot_taken() -> ApiError:
    return ApiError(409, "SLOT_ALREADY_BOOKED", "이미 예약된 시간입니다", {"slotAt": "이미 예약된 시간입니다. 대기자로 등록할 수 있어요"})


def items_or_raise(c, shop_id: int, service: str, staff: str) -> dict:
    sh = get_shop(c, shop_id)
    fe = check_items(sh, service, staff)
    if fe:
        raise ApiError(400, "VALIDATION_ERROR", "입력값을 확인해 주세요", fe)
    return sh


@router.get("")
def list_appts(shopId: int = 1, staff: Optional[str] = None, dateFrom: Optional[str] = None, dateTo: Optional[str] = None, status: Optional[str] = None,
               q: Optional[str] = None, page: int = Query(1, ge=1), pageSize: int = Query(20, ge=1, le=100)):
    where, args = ["shop_id = %s"], [shopId]
    if staff is not None:
        where.append("staff = %s"); args.append(staff)
    if dateFrom:
        where.append("slot >= %s"); args.append(dateFrom[:10] + " 00:00")
    if dateTo:
        where.append("slot <= %s"); args.append(dateTo[:10] + " 23:59")
    if status:
        sts = [s for s in status.split(",") if s in STATUSES]
        if not sts:
            raise ApiError(400, "VALIDATION_ERROR", "알 수 없는 상태입니다", {"status": "booked, confirmed 같은 값만 쓸 수 있어요"})
        where.append("status = any(%s)"); args.append(sts)
    if q:
        where.append("(name ilike %s or replace(phone,'-','') like %s)"); args += [f"%{q}%", f"%{q.replace('-', '')}%"]
    w = "where " + " and ".join(where)
    with db.tx() as c:
        total = c.execute(f"select count(*) n from appts {w}", args).fetchone()["n"]
        rows = c.execute(f"select * from appts {w} order by slot, id limit %s offset %s", args + [pageSize, (page - 1) * pageSize]).fetchall()
    return {"data": [out(r) for r in rows], "meta": {"page": page, "pageSize": pageSize, "total": total}}


@router.post("", status_code=201)
def create_appt(body: ApptIn):
    phone = norm_phone(body.phone)
    validate(body.customerName, phone, body.slotAt)
    if not body.consent:
        raise ApiError(400, "CONSENT_REQUIRED", "손님의 개인정보·문자 수신 동의를 받아야 등록할 수 있어요", {"consent": "동의를 받고 체크해 주세요"})
    try:
        with db.tx() as c:
            items_or_raise(c, body.shopId, body.service, body.staff)
            r = c.execute("insert into appts(shop_id,name,phone,slot,service,staff,memo,consent_at) values(%s,%s,%s,%s,%s,%s,%s,now()) returning *",
                          (body.shopId, body.customerName.strip(), phone, body.slotAt, body.service, body.staff, body.note.strip())).fetchone()
            touch(c, body.shopId, phone, body.customerName)
    except psycopg.errors.UniqueViolation:
        raise slot_taken()
    return {"data": out(r, full_phone=True), "meta": {}}


def _get(c, appt_id: int) -> dict:
    r = c.execute("select * from appts where id=%s", (appt_id,)).fetchone()
    if not r:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "예약을 찾을 수 없습니다")
    return r


@router.get("/{appt_id}")
def get_appt(appt_id: int):
    with db.tx() as c:
        r = _get(c, appt_id)
        sent = c.execute("select hours, sent_at from sent where appt_id=%s order by hours desc", (appt_id,)).fetchall()
    o = out(r, full_phone=True)
    o["reminders"] = [{"hours": s["hours"], "sentAt": s["sent_at"].isoformat(timespec="seconds")} for s in sent]
    return {"data": o, "meta": {}}


@router.patch("/{appt_id}")
def patch_appt(appt_id: int, body: ApptPatch):
    try:
        with db.tx() as c:
            r = _get(c, appt_id)
            if r["status"] not in EDITABLE:
                raise ApiError(409, "INVALID_STATUS_TRANSITION", "확인대기·확인 상태의 예약만 고칠 수 있어요")
            name = body.customerName if body.customerName is not None else r["name"]
            phone = norm_phone(body.phone) if body.phone is not None else r["phone"]
            slot = body.slotAt if body.slotAt is not None else r["slot"]
            memo = body.note.strip() if body.note is not None else r["memo"]
            service = body.service if body.service is not None else r["service"]
            staff = body.staff if body.staff is not None else r["staff"]
            validate(name, phone, slot)
            items_or_raise(c, r["shop_id"], service, staff)
            r = c.execute("update appts set name=%s, phone=%s, slot=%s, service=%s, staff=%s, memo=%s, updated_at=now() where id=%s returning *",
                          (name.strip(), phone, slot, service, staff, memo, appt_id)).fetchone()
    except psycopg.errors.UniqueViolation:
        raise slot_taken()
    return {"data": out(r, full_phone=True), "meta": {}}
