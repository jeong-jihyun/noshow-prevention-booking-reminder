"""예약 API (docs API 설계서 3장). 규칙은 noshow/core.py 와 같다.
- 이름 필수, 휴대폰 01[016789]-XXXX-XXXX, 시간 YYYY-MM-DD HH:MM  (core._check)
- 같은 시간에 활성 예약(booked/confirmed/offered)은 1건  (core.add → '이미 예약된 시간입니다')
"""
from datetime import datetime
from typing import Optional

import psycopg
from fastapi import APIRouter, Query
from pydantic import BaseModel

from noshow import core
from . import db
from .errors import ApiError

router = APIRouter(prefix="/api/v1/appointments", tags=["예약"])
ACTIVE = ("booked", "confirmed", "offered")
STATUSES = ("booked", "confirmed", "cancelled", "offered", "done", "noshow")
EDITABLE = ("booked", "confirmed")


class ApptIn(BaseModel):
    customerName: str
    phone: str
    slotAt: str
    note: str = ""


class ApptPatch(BaseModel):
    customerName: Optional[str] = None
    phone: Optional[str] = None
    slotAt: Optional[str] = None
    note: Optional[str] = None


def mask(p: str) -> str:
    d = p.replace("-", "")
    return f"{d[:3]}-****-{d[-4:]}" if len(d) >= 10 else "***"


def norm_phone(p: str) -> str:
    d = (p or "").replace("-", "").strip()
    return f"{d[:3]}-{d[3:-4]}-{d[-4:]}" if d.isdigit() and len(d) in (10, 11) else (p or "").strip()


def out(r: dict, full_phone: bool = False) -> dict:
    o = {"id": r["id"], "customerName": r["name"], "phoneMasked": mask(r["phone"]), "slotAt": r["slot"],
         "status": r["status"], "note": r["memo"], "cancelReason": r.get("cancel_reason", ""),
         "createdAt": r["created_at"].isoformat(timespec="seconds"), "updatedAt": r["updated_at"].isoformat(timespec="seconds")}
    if full_phone:
        o["phone"] = r["phone"]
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


@router.get("")
def list_appts(dateFrom: Optional[str] = None, dateTo: Optional[str] = None, status: Optional[str] = None,
               q: Optional[str] = None, page: int = Query(1, ge=1), pageSize: int = Query(20, ge=1, le=100)):
    where, args = [], []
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
    w = ("where " + " and ".join(where)) if where else ""
    with db.tx() as c:
        total = c.execute(f"select count(*) n from appts {w}", args).fetchone()["n"]
        rows = c.execute(f"select * from appts {w} order by slot, id limit %s offset %s", args + [pageSize, (page - 1) * pageSize]).fetchall()
    return {"data": [out(r) for r in rows], "meta": {"page": page, "pageSize": pageSize, "total": total}}


@router.post("", status_code=201)
def create_appt(body: ApptIn):
    phone = norm_phone(body.phone)
    validate(body.customerName, phone, body.slotAt)
    try:
        with db.tx() as c:
            r = c.execute("insert into appts(name,phone,slot,memo) values(%s,%s,%s,%s) returning *",
                          (body.customerName.strip(), phone, body.slotAt, body.note.strip())).fetchone()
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
            validate(name, phone, slot)
            r = c.execute("update appts set name=%s, phone=%s, slot=%s, memo=%s, updated_at=now() where id=%s returning *",
                          (name.strip(), phone, slot, memo, appt_id)).fetchone()
    except psycopg.errors.UniqueViolation:
        raise slot_taken()
    return {"data": out(r, full_phone=True), "meta": {}}
