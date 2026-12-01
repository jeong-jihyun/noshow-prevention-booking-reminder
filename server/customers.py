"""손님 명부 (5단계 보완2). 예약 손님과 대기 손님을 매장별로 '휴대폰 번호' 기준으로 묶는다.
따로 표를 두지 않고 예약·대기 기록에서 바로 만든다(항상 최신, 중복 저장 없음)."""
from typing import Optional

from fastapi import APIRouter

from . import db
from .appointments import mask, out as appt_out
from .errors import ApiError
from .shops import get_shop
from .analytics import WARN_NOSHOW
from .waitlist import w_out

router = APIRouter(prefix="/api/v1/customers", tags=["손님 명부"])

SUMMARY_SQL = """
with p as (
  select regexp_replace(phone,'\\D','','g') k, name, created_at, 'a' src, status, slot, checked_in_at is not null qr from appts where shop_id=%(s)s and not (memo='대기자 제안' and status='cancelled')
  union all
  select regexp_replace(phone,'\\D','','g'), name, created_at, 'w', status, coalesce(offered_slot, wait_date||' '||time_from), false from waitlist where shop_id=%(s)s
)
select k,
  (array_agg(name order by created_at desc))[1] as name,
  count(*) filter (where src='a' and status not in ('offered')) as appts,
  count(*) filter (where src='w') as waits,
  count(*) filter (where src='a' and status='done') as done,
  count(*) filter (where src='a' and status='noshow') as noshow,
  max(slot) filter (where src='a' and status='done') as last_visit,
  count(*) filter (where src='a' and status='done' and qr) as qr_visits,
  max(created_at) as last_activity
from p group by k
"""


def _phone(k: str) -> str:
    return f"{k[:3]}-{k[3:-4]}-{k[-4:]}" if len(k) in (10, 11) else k


def _row(r: dict) -> dict:
    total = r["done"] + r["noshow"]
    return {"key": r["k"], "name": r["name"], "phoneMasked": mask(r["k"]), "appointments": r["appts"], "waits": r["waits"],
            "done": r["done"], "qrVisits": r["qr_visits"], "noshow": r["noshow"], "warn": r["noshow"] >= WARN_NOSHOW, "noshowRate": None if not total else round(100 * r["noshow"] / total, 1),
            "lastVisit": r["last_visit"], "lastActivity": r["last_activity"].isoformat(timespec="seconds")}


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
