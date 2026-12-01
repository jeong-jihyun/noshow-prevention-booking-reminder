"""8단계 노쇼 분석 (docs UI-06, API GET /analytics/noshow).
기간 안의 예약을 합계·고객별·요일/시간대별·담당자별로 센다. 노쇼율 = 노쇼 / (방문 완료 + 노쇼).
'주의 손님' 배지는 기간과 상관없이 이 매장 노쇼 누적 2회 이상이면 붙는다(예약을 막지는 않음)."""
import re
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter

from . import db
from .appointments import mask
from .clock import now_kst
from .errors import ApiError
from .shops import get_shop

router = APIRouter(prefix="/api/v1/analytics", tags=["노쇼 분석"])
WARN_NOSHOW = 2
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# 대기자 제안으로 만들어졌다가 거절·만료로 취소된 예약, 제안 중(offered)인 예약은 세지 않는다
BASE = """from appts where shop_id=%(s)s and substr(slot,1,10) between %(f)s and %(t)s
  and status <> 'offered' and not (memo='대기자 제안' and status='cancelled')"""


def rate(done: int, noshow: int):
    return None if done + noshow == 0 else round(100 * noshow / (done + noshow), 1)


def _cnt(r: dict) -> dict:
    return {"done": r["done"], "noshow": r["noshow"], "noshowRate": rate(r["done"], r["noshow"])}


@router.get("/noshow")
def noshow_stats(shopId: int = 1, dateFrom: Optional[str] = None, dateTo: Optional[str] = None):
    today = now_kst().date()
    f = dateFrom or (today - timedelta(days=29)).isoformat()
    t = dateTo or today.isoformat()
    bad = {k: "날짜 형식은 YYYY-MM-DD 입니다" for k, v in (("dateFrom", f), ("dateTo", t)) if not DATE.match(v)}
    if bad:
        raise ApiError(400, "VALIDATION_ERROR", "기간을 확인해 주세요", bad)
    if f > t:
        raise ApiError(400, "VALIDATION_ERROR", "시작일이 종료일보다 늦어요", {"dateFrom": "시작일이 종료일보다 늦어요"})
    a = {"s": shopId, "f": f, "t": t}
    cnt = "count(*) filter (where status='done') done, count(*) filter (where status='noshow') noshow"
    with db.tx() as c:
        sh = get_shop(c, shopId)
        tot = c.execute(f"""select count(*) total, {cnt},
            count(*) filter (where status='cancelled') cancelled,
            count(*) filter (where status in ('booked','confirmed')) open,
            count(*) filter (where status='done' and checked_in_at is not null) qr {BASE}""", a).fetchone()
        wd = c.execute(f"select extract(isodow from to_date(substr(slot,1,10),'YYYY-MM-DD'))::int d, {cnt} {BASE} group by 1", a).fetchall()
        hr = c.execute(f"select substr(slot,12,2)::int h, {cnt} {BASE} group by 1 order by 1", a).fetchall()
        st = c.execute(f"select staff, count(*) total, {cnt} {BASE} group by 1 order by 1", a).fetchall()
        cu = c.execute(f"""select regexp_replace(phone,'\\D','','g') k, (array_agg(name order by created_at desc))[1] name,
            count(*) total, {cnt} {BASE} group by 1""", a).fetchall()
        # 누적 노쇼(배지용): 기간과 상관없이
        allno = {r["k"]: r["n"] for r in c.execute(
            "select regexp_replace(phone,'\\D','','g') k, count(*) n from appts where shop_id=%s and status='noshow' group by 1", (shopId,)).fetchall()}
        # 대기자 채움: 기간 안 빈자리에 대기자에게 간 제안과 그중 수락
        wf = c.execute("""select count(*) offers, count(*) filter (where status='accepted') accepted from waitlist
            where shop_id=%(s)s and offered_slot is not null and substr(offered_slot,1,10) between %(f)s and %(t)s""", a).fetchone()

        # 현장 순번: 입장(=방문) 대비 불참 (10단계)
        qs = c.execute("""select count(*) total, count(*) filter (where status='seated') seated, count(*) filter (where status='noshow') noshow,
              count(*) filter (where status='cancelled') cancelled from queue where shop_id=%(s)s and qdate between %(f)s and %(t)s""", a).fetchone()

    by_wd = {r["d"]: r for r in wd}
    weekdays = [{"weekday": d, "label": "월화수목금토일"[d - 1], **_cnt(by_wd.get(d, {"done": 0, "noshow": 0}))} for d in range(1, 8)]
    customers = [{"key": r["k"], "name": r["name"], "phoneMasked": mask(r["k"]), "appointments": r["total"], **_cnt(r),
                  "noshowAll": allno.get(r["k"], 0), "warn": allno.get(r["k"], 0) >= WARN_NOSHOW}
                 for r in cu if r["done"] + r["noshow"] > 0]
    customers.sort(key=lambda x: (-x["noshow"], -(x["noshowRate"] or 0), x["name"]))
    return {"data": {
        "period": {"from": f, "to": t},
        "totals": {"appointments": tot["total"], **_cnt(tot), "cancelled": tot["cancelled"], "upcoming": tot["open"], "qrVisits": tot["qr"]},
        "byWeekday": weekdays,
        "byHour": [{"hour": r["h"], **_cnt(r)} for r in hr],
        "byStaff": [{"staff": r["staff"] or "지정 안 함", "appointments": r["total"], **_cnt(r)} for r in st],
        "waitFill": {"offers": wf["offers"], "accepted": wf["accepted"]},
        "queue": {"enabled": sh["queue_enabled"], "total": qs["total"], "seated": qs["seated"], "noshow": qs["noshow"],
                  "cancelled": qs["cancelled"], "noshowRate": rate(qs["seated"], qs["noshow"])},
        "customers": customers,
        "staffLabel": sh["staff_label"],
        "warnThreshold": WARN_NOSHOW,
    }, "meta": {}}
