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
