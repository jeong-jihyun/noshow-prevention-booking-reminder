"""손님 명부 (5단계 보완2). 예약 손님과 대기 손님을 매장별로 '휴대폰 번호' 기준으로 묶는다.
따로 표를 두지 않고 예약·대기 기록에서 바로 만든다(항상 최신, 중복 저장 없음)."""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from . import db
from .appointments import mask, out as appt_out
from .errors import ApiError
from .shops import get_shop
from .analytics import WARN_NOSHOW
from .waitlist import w_out

router = APIRouter(prefix="/api/v1/customers", tags=["손님 명부"])

SUMMARY_SQL = """
select cu.phone k, cu.name, cu.memo, cu.created_at,
  coalesce(a.appts,0) appts, coalesce(a.done,0) done, coalesce(a.noshow,0) noshow, a.last_visit, coalesce(a.qr,0) qr_visits,
  coalesce(w.n,0) waits, coalesce(q.n,0) queues,
  greatest(cu.updated_at, a.last_at, w.last_at, q.last_at) last_activity
from customers cu
left join (select regexp_replace(phone,'\\D','','g') k, count(*) filter (where status<>'offered') appts,
    count(*) filter (where status='done') done, count(*) filter (where status='noshow') noshow,
    max(slot) filter (where status='done') last_visit, count(*) filter (where status='done' and checked_in_at is not null) qr, max(created_at) last_at
  from appts where shop_id=%(s)s and not (memo='대기자 제안' and status='cancelled') group by 1) a on a.k=cu.phone
left join (select regexp_replace(phone,'\\D','','g') k, count(*) n, max(created_at) last_at from waitlist where shop_id=%(s)s group by 1) w on w.k=cu.phone
left join (select phone k, count(*) n, max(created_at) last_at from queue where shop_id=%(s)s group by 1) q on q.k=cu.phone
where cu.shop_id=%(s)s
"""


def _phone(k: str) -> str:
    return f"{k[:3]}-{k[3:-4]}-{k[-4:]}" if len(k) in (10, 11) else k


def _row(r: dict) -> dict:
    total = r["done"] + r["noshow"]
    return {"key": r["k"], "name": r["name"], "phoneMasked": mask(r["k"]), "appointments": r["appts"], "waits": r["waits"],
            "done": r["done"], "qrVisits": r["qr_visits"], "noshow": r["noshow"], "warn": r["noshow"] >= WARN_NOSHOW, "noshowRate": None if not total else round(100 * r["noshow"] / total, 1),
            "lastVisit": r["last_visit"], "lastActivity": r["last_activity"].isoformat(timespec="seconds"),
            "queues": r["queues"], "memo": r["memo"]}


@router.get("")
def list_customers(shopId: int = 1, q: Optional[str] = None, page: int = 1, pageSize: int = 50):
    with db.tx() as c:
        get_shop(c, shopId)
        where, args = "", {"s": shopId}
        if q:
            where = "where name ilike %(q)s or k like %(d)s"
            args |= {"q": f"%{q}%", "d": f"%{''.join(ch for ch in q if ch.isdigit()) or '@'}%"}
        rows = c.execute(f"select * from ({SUMMARY_SQL}) t {where} order by last_activity desc limit %(l)s offset %(o)s",
                         args | {"l": pageSize, "o": (page - 1) * pageSize}).fetchall()
        total = c.execute(f"select count(*) n from ({SUMMARY_SQL}) t {where}", args).fetchone()["n"]
    return {"data": [_row(r) for r in rows], "meta": {"page": page, "pageSize": pageSize, "total": total}}


@router.get("/search")
def search(shopId: int = 1, q: str = ""):
    """예약·대기·순번 등록 때 자동완성: 이름 일부나 번호 일부(뒤 4자리 등)로 이 매장 고객만 찾는다."""
    q = q.strip()
    dg = "".join(ch for ch in q if ch.isdigit())
    if len(q) < 1 or (dg and len(dg) < 3):
        return {"data": [], "meta": {}}
    with db.tx() as c:
        get_shop(c, shopId)
        rows = c.execute(f"""select * from ({SUMMARY_SQL}) t where {'k like %(d)s' if dg else 'name ilike %(n)s'}
            order by last_activity desc limit 8""", {"s": shopId, "d": f"%{dg}%", "n": f"%{q}%"}).fetchall()
    return {"data": [_row(r) | {"phone": _phone(r["k"])} for r in rows], "meta": {}}


class CustPatch(BaseModel):
    name: Optional[str] = None
    memo: Optional[str] = None


@router.patch("/{key}")
def patch_customer(key: str, body: CustPatch, shopId: int = 1):
    k = "".join(ch for ch in key if ch.isdigit())
    with db.tx() as c:
        r = c.execute("update customers set name=coalesce(%s,name), memo=coalesce(%s,memo), updated_at=now() where shop_id=%s and phone=%s returning id",
                      (body.name.strip()[:20] if body.name is not None else None, body.memo[:300] if body.memo is not None else None, shopId, k)).fetchone()
    if not r:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "손님을 찾을 수 없습니다")
    return customer(k, shopId)


@router.get("/{key}")
def customer(key: str, shopId: int = 1):
    """한 손님의 예약·대기 이력 (최근 것부터)."""
    k = "".join(ch for ch in key if ch.isdigit())
    with db.tx() as c:
        sh = get_shop(c, shopId)
        s = c.execute(f"select * from ({SUMMARY_SQL}) t where k=%(k)s", {"s": shopId, "k": k}).fetchone()
        if not s:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "손님을 찾을 수 없습니다")
        ap = c.execute("select * from appts where shop_id=%s and regexp_replace(phone,'\\D','','g')=%s and not (memo='대기자 제안' and status='cancelled') "
                       "order by slot desc", (shopId, k)).fetchall()
        wl = c.execute("select * from waitlist where shop_id=%s and regexp_replace(phone,'\\D','','g')=%s order by wait_date desc, id desc", (shopId, k)).fetchall()
    o = _row(s)
    o["phone"] = _phone(k)
    o["appointmentsList"] = [appt_out(a) for a in ap if a["status"] != "offered"]
    o["waitlistList"] = [w_out(w, sh=sh) for w in wl]
    return {"data": o, "meta": {}}
