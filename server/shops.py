"""매장(업체) — 병원·미용실 등. 매장마다 항목 이름(진료과/시술, 의사/디자이너), 항목 목록, 알림 설정을 따로 가진다."""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from . import db
from .errors import ApiError

router = APIRouter(prefix="/api/v1/shops", tags=["매장"])


def shop_out(s: dict) -> dict:
    return {"id": s["id"], "name": s["name"], "industry": s["industry"], "serviceLabel": s["service_label"],
            "staffLabel": s["staff_label"], "services": s["services"], "staff": s["staff"], "template": s["template"],
            "remindHoursBefore": s["remind_hours_before"], "offerValidMinutes": s["offer_valid_minutes"],
            "sendFailTest": s.get("send_fail_test", False)}


def get_shop(c, shop_id: int) -> dict:
    s = c.execute("select * from shops where id=%s", (shop_id,)).fetchone()
    if not s:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "매장을 찾을 수 없습니다", {"shopId": "없는 매장이에요"})
    return s


def check_items(s: dict, service: str, staff: str, staff_any_ok: bool = False) -> dict:
    """매장 항목 검사. 담당자 목록이 있는 매장은 담당자를 꼭 골라야 한다(대기자는 '아무나' 허용)."""
    fe = {}
    if service and s["services"] and service not in s["services"]:
        fe["service"] = f"이 매장에 없는 {s['service_label']}이에요"
    if s["staff"]:
        if not staff and not staff_any_ok:
            fe["staff"] = f"{s['staff_label']}를 골라 주세요"
        elif staff and staff not in s["staff"]:
            fe["staff"] = f"이 매장에 없는 {s['staff_label']}예요"
    elif staff:
        fe["staff"] = "이 매장은 담당자를 나누지 않아요"
    return fe


@router.get("")
def list_shops():
    with db.tx() as c:
        rows = c.execute("select * from shops order by id").fetchall()
    return {"data": [shop_out(s) for s in rows], "meta": {"total": len(rows)}}


@router.get("/{shop_id}")
def one(shop_id: int):
    with db.tx() as c:
        return {"data": shop_out(get_shop(c, shop_id)), "meta": {}}


class ShopPatch(BaseModel):
    sendFailTest: Optional[bool] = None  # 6단계: 발송 실패 시험 스위치 (나머지 설정은 9단계)


@router.patch("/{shop_id}")
def patch(shop_id: int, body: ShopPatch):
    with db.tx() as c:
        get_shop(c, shop_id)
        if body.sendFailTest is not None:
            c.execute("update shops set send_fail_test=%s where id=%s", (body.sendFailTest, shop_id))
        return {"data": shop_out(get_shop(c, shop_id)), "meta": {}}
