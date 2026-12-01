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
            "sendFailTest": s.get("send_fail_test", False), "apptEnabled": s.get("appt_enabled", True),
            "queueEnabled": s.get("queue_enabled", False), "partyEnabled": s.get("party_enabled", False)}


# 업종을 고르면 채워 주는 기본값 (설정에서 고칠 수 있음)
PRESETS = {
    "salon": {"label": "미용실", "service_label": "시술", "staff_label": "디자이너", "services": ["커트", "펌", "염색", "클리닉"], "staff": ["원장"], "appt": True, "queue": False, "party": False},
    "clinic": {"label": "병원", "service_label": "진료과", "staff_label": "의사", "services": ["내과", "가정의학과", "건강검진"], "staff": ["원장"], "appt": True, "queue": True, "party": False},
    "restaurant": {"label": "식당", "service_label": "좌석", "staff_label": "담당", "services": ["홀", "룸"], "staff": [], "appt": True, "queue": True, "party": True},
    "bank": {"label": "은행", "service_label": "업무", "staff_label": "창구", "services": ["입출금", "대출 상담", "외환", "카드"], "staff": ["1번 창구", "2번 창구"], "appt": True, "queue": True, "party": False},
    "public": {"label": "관공서", "service_label": "업무", "staff_label": "창구", "services": ["증명서 발급", "전입신고", "복지 상담"], "staff": ["1번 창구", "2번 창구"], "appt": False, "queue": True, "party": False},
    "etc": {"label": "기타", "service_label": "항목", "staff_label": "담당자", "services": [], "staff": [], "appt": True, "queue": True, "party": False},
}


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


@router.get("/presets/all")
def presets():
    return {"data": [{"industry": k, "label": v["label"], "serviceLabel": v["service_label"], "staffLabel": v["staff_label"],
                      "services": v["services"], "staff": v["staff"], "apptEnabled": v["appt"], "queueEnabled": v["queue"],
                      "partyEnabled": v["party"]} for k, v in PRESETS.items()], "meta": {}}


class ShopPatch(BaseModel):
    sendFailTest: Optional[bool] = None
    name: Optional[str] = None
    industry: Optional[str] = None
    serviceLabel: Optional[str] = None
    staffLabel: Optional[str] = None
    services: Optional[list[str]] = None
    staff: Optional[list[str]] = None
    template: Optional[str] = None
    remindHoursBefore: Optional[list[int]] = None
    offerValidMinutes: Optional[int] = None
    apptEnabled: Optional[bool] = None
    queueEnabled: Optional[bool] = None
    partyEnabled: Optional[bool] = None


def _clean(xs: list[str]) -> list[str]:
    out = []
    for x in (x.strip() for x in xs):
        if x and x not in out:
            out.append(x[:20])
    return out[:20]


def _check(b: ShopPatch) -> dict:
    fe = {}
    if b.name is not None and not b.name.strip():
        fe["name"] = "매장 이름을 넣어 주세요"
    if b.industry is not None and b.industry not in PRESETS:
        fe["industry"] = "업종을 골라 주세요"
    for k in ("serviceLabel", "staffLabel"):
        v = getattr(b, k)
        if v is not None and not v.strip():
            fe[k] = "호칭을 넣어 주세요"
    if b.template is not None and "{when}" not in b.template:
        fe["template"] = "문구에 {when}(예약 시간)이 꼭 들어가야 해요"
    if b.remindHoursBefore is not None and (not b.remindHoursBefore or any(h < 1 or h > 72 for h in b.remindHoursBefore)):
        fe["remindHoursBefore"] = "알림 시점을 1개 이상(1~72시간) 골라 주세요"
    if b.offerValidMinutes is not None and not 5 <= b.offerValidMinutes <= 120:
        fe["offerValidMinutes"] = "5~120분 사이로 정해 주세요"
    if b.apptEnabled is False and b.queueEnabled is False:
        fe["queueEnabled"] = "예약과 현장 순번 중 하나는 켜 두어야 해요"
    return fe


COLS = {"sendFailTest": "send_fail_test", "name": "name", "industry": "industry", "serviceLabel": "service_label",
        "staffLabel": "staff_label", "services": "services", "staff": "staff", "template": "template",
        "remindHoursBefore": "remind_hours_before", "offerValidMinutes": "offer_valid_minutes",
        "apptEnabled": "appt_enabled", "queueEnabled": "queue_enabled", "partyEnabled": "party_enabled"}


@router.patch("/{shop_id}")
def patch(shop_id: int, body: ShopPatch):
    fe = _check(body)
    with db.tx() as c:
        cur = get_shop(c, shop_id)
        appt = cur["appt_enabled"] if body.apptEnabled is None else body.apptEnabled
        queue = cur["queue_enabled"] if body.queueEnabled is None else body.queueEnabled
        if not appt and not queue:
            fe["queueEnabled"] = "예약과 현장 순번 중 하나는 켜 두어야 해요"
        if fe:
            raise ApiError(400, "VALIDATION_ERROR", "설정을 확인해 주세요", fe)
        vals = body.model_dump(exclude_none=True)
        for k in ("services", "staff"):
            if k in vals:
                vals[k] = _clean(vals[k])
        if "remindHoursBefore" in vals:
            vals["remindHoursBefore"] = sorted(set(vals["remindHoursBefore"]), reverse=True)
        for k in ("name", "serviceLabel", "staffLabel"):
            if k in vals:
                vals[k] = vals[k].strip()
        for k, v in vals.items():
            c.execute(f"update shops set {COLS[k]}=%s where id=%s", (v, shop_id))
        return {"data": shop_out(get_shop(c, shop_id)), "meta": {}}


class ShopIn(BaseModel):
    name: str = ""
    industry: str = ""


@router.post("", status_code=201)
def create(body: ShopIn):
    """새 매장: 이름 + 업종만 받으면 업종 기본값으로 채운다."""
    fe = {}
    if not body.name.strip():
        fe["name"] = "매장 이름을 넣어 주세요"
    if body.industry not in PRESETS:
        fe["industry"] = "업종을 골라 주세요"
    if fe:
        raise ApiError(400, "VALIDATION_ERROR", "입력을 확인해 주세요", fe)
    p = PRESETS[body.industry]
    with db.tx() as c:
        r = c.execute("""insert into shops(name,industry,service_label,staff_label,services,staff,appt_enabled,queue_enabled,party_enabled)
            values(%s,%s,%s,%s,%s,%s,%s,%s,%s) returning *""", (body.name.strip()[:40], body.industry, p["service_label"], p["staff_label"],
                                                               p["services"], p["staff"], p["appt"], p["queue"], p["party"])).fetchone()
    return {"data": shop_out(r), "meta": {}}
