"""손님용 공개 대기 현황판 (로그인 없음). 손님은 대기 등록을 할 수 없고 현황만 본다.
이름·번호 같은 개인정보는 내보내지 않고 숫자만 보여 준다."""
from fastapi import APIRouter

from . import db
from .clock import now_kst, now_slot
from .shops import get_shop
from .waitlist import expire_due

router = APIRouter(prefix="/api/v1/public", tags=["손님용(공개)"])


@router.get("/shops/{shop_id}/status")
def board(shop_id: int):
    today, now = now_slot()[:10], now_slot()
    with db.tx() as c:
        expire_due(c)
        s = get_shop(c, shop_id)
        days = c.execute("""select wait_date d, count(*) filter (where status='waiting') waiting, count(*) filter (where status='offered') offering
            from waitlist where shop_id=%s and wait_date || ' ' || time_to > %s group by wait_date order by wait_date limit 7""", (shop_id, now)).fetchall()
        filled = c.execute("select count(*) n from waitlist where shop_id=%s and status='accepted' and wait_date=%s", (shop_id, today)).fetchone()["n"]
    t = next((d for d in days if d["d"] == today), {"waiting": 0, "offering": 0})
    return {"data": {"shop": {"id": s["id"], "name": s["name"], "industry": s["industry"]},
                     "today": today, "waitingToday": t["waiting"], "offeringToday": t["offering"], "filledToday": filled,
                     "waitingAll": sum(d["waiting"] for d in days),
                     "days": [{"date": d["d"], "waiting": d["waiting"], "offering": d["offering"]} for d in days],
                     "updatedAt": now_kst().strftime("%Y-%m-%d %H:%M:%S")}, "meta": {}}


@router.get("/tickets/{token}")
def ticket(token: str):
    """손님 QR 화면. 코드를 아는 사람(예약한 손님)만 볼 수 있고, 이름은 가린다."""
    from .checkin import token_of, window_of
    t = token_of(token)
    with db.tx() as c:
        r = c.execute("select a.*, s.name shop_name, s.industry, s.service_label, s.staff_label from appts a join shops s on s.id=a.shop_id where checkin_token=%s",
                      (t,)).fetchone() if t else None
    if not r:
        from .errors import ApiError
        raise ApiError(404, "RESOURCE_NOT_FOUND", "예약을 찾을 수 없어요. 매장에 문의해 주세요")
    start, end = window_of(r["slot"])
    nm = r["name"]
    masked = nm[0] + "*" * (len(nm) - 2) + nm[-1] if len(nm) > 2 else nm[0] + "*"
    return {"data": {"shop": {"name": r["shop_name"], "industry": r["industry"]}, "customerName": masked, "slotAt": r["slot"],
                     "service": r["service"], "staff": r["staff"], "serviceLabel": r["service_label"], "staffLabel": r["staff_label"],
                     "status": r["status"], "checkedInAt": r["checked_in_at"].isoformat(timespec="seconds") if r["checked_in_at"] else None,
                     "windowFrom": start.strftime("%H:%M"), "windowTo": end.strftime("%H:%M"), "token": t}, "meta": {}}
