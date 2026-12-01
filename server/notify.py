"""6단계: 알림 센터 (docs API: /notifications, /notifications/preview, /notifications/dispatch).
규칙 출처: noshow/core.py due_reminders / send_due
- 알림 시점(기본 24h·2h)에 도달했고 아직 안 보낸 (예약, 시점)만. 한 번에 가장 이른 미발송 시점 하나만.
- 이미 확인(1)한 손님에게는 가장 가까운 시점(예: 2h) 알림만.
- 발송 실패는 sent 에 기록하지 않아 다음 실행 때 다시 보낸다 (이력에는 '실패'로 남김).
실제 문자는 보내지 않는다. sender 는 기록만 하는 가짜이며, 매장 설정 '발송 실패 시험'이 켜져 있으면 일부러 실패한다.
"""
import os
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import mask
from .clock import now_kst
from .errors import ApiError
from .shops import get_shop

router = APIRouter(prefix="/api/v1/notifications", tags=["알림"])
WEB = os.environ.get("WEB_BASE", "https://noshow-zero-two.vercel.app").rstrip("/")


class PreviewIn(BaseModel):
    shopId: int = 1
    template: Optional[str] = None


def render(template: str, shop: str, name: str, slot: str, token: str | None) -> str:
    t = datetime.strptime(slot, core.FMT)
    text = template.replace("{shop}", shop).replace("{name}", name).replace("{when}", t.strftime("%m월 %d일 %H:%M"))
    if token:
        text += f"\n방문하시면 이 QR을 보여 주세요: {WEB}/#ticket/{token}"
    return text


class SendFailed(Exception):
    pass


def fake_sender(sh: dict):
    """실제 발송 대신 기록만. '발송 실패 시험'이 켜져 있으면 실패시킨다."""
    def send(phone: str, text: str):
        if sh.get("send_fail_test"):
            raise SendFailed("발송 실패 시험 중 (설정에서 끌 수 있어요)")
    return send


def due(c, sh: dict) -> list[dict]:
    now = now_kst()
    hs = sorted(sh["remind_hours_before"], reverse=True)
    last = min(hs)
    out = []
    rows = c.execute("select * from appts where shop_id=%s and status in ('booked','confirmed') and slot > %s order by slot",
                     (sh["id"], now.strftime(core.FMT))).fetchall()
    sent = {(r["appt_id"], r["hours"]) for r in c.execute(
        "select appt_id, hours from sent where appt_id = any(%s)", ([r["id"] for r in rows] or [0],)).fetchall()}
    for a in rows:
        t = datetime.strptime(a["slot"], core.FMT)
        for h in hs:
            if t - timedelta(hours=h) <= now and (a["id"], h) not in sent:
                if a["status"] == "confirmed" and h != last:
                    continue  # 이미 확인한 손님에겐 마지막 알림만
                out.append({"appt": a, "hours": h, "text": render(sh["template"], sh["name"], a["name"], a["slot"], a["checkin_token"])})
                break        # 한 번에 하나(가장 이른 미발송 시점만)
    return out


def send_due(c, sh: dict) -> dict:
    send = fake_sender(sh)
    ok = fail = 0
    for d in due(c, sh):
        a = d["appt"]
        try:
            send(a["phone"], d["text"])
        except SendFailed as e:
            c.execute("insert into send_log(shop_id,appt_id,kind,hours,name,phone,text,result,error) values(%s,%s,'reminder',%s,%s,%s,%s,'failed',%s)",
                      (sh["id"], a["id"], d["hours"], a["name"], a["phone"], d["text"], str(e)))
            fail += 1
            continue         # 기록하지 않아 다음에 다시 시도 (core.send_due)
        c.execute("insert into sent(appt_id,hours,text) values(%s,%s,%s) on conflict do nothing", (a["id"], d["hours"], d["text"]))
        c.execute("insert into send_log(shop_id,appt_id,kind,hours,name,phone,text,result) values(%s,%s,'reminder',%s,%s,%s,%s,'sent')",
                  (sh["id"], a["id"], d["hours"], a["name"], a["phone"], d["text"]))
        ok += 1
    return {"sent": ok, "failed": fail}


def log_offer(c, shop_id: int, name: str, phone: str, text: str):
    """대기자 제안 문자도 이력에 남긴다 (5단계 연결)."""
    c.execute("insert into send_log(shop_id,kind,name,phone,text,result) values(%s,'offer',%s,%s,%s,'sent')", (shop_id, name, phone, text))


def _item(d: dict) -> dict:
    a = d["appt"]
    return {"appointmentId": a["id"], "customerName": a["name"], "phoneMasked": mask(a["phone"]), "slotAt": a["slot"],
            "status": a["status"], "hours": d["hours"], "text": d["text"]}


def _log(r: dict) -> dict:
    return {"id": r["id"], "appointmentId": r["appt_id"], "kind": r["kind"], "hours": r["hours"], "customerName": r["name"],
            "phoneMasked": mask(r["phone"]), "text": r["text"], "result": r["result"], "error": r["error"],
            "createdAt": r["created_at"].astimezone().isoformat(timespec="seconds")}


@router.get("/due")
def list_due(shopId: int = 1):
    with db.tx() as c:
        sh = get_shop(c, shopId)
        items = [_item(d) for d in due(c, sh)]
        # 재시도 대기: 아직 성공 못 한 것 중 실패 기록이 있는 예약
        failed_ids = {r["appt_id"] for r in c.execute(
            "select distinct appt_id from send_log where shop_id=%s and kind='reminder' and result='failed'", (shopId,)).fetchall()}
    for i in items:
        i["retry"] = i["appointmentId"] in failed_ids
    return {"data": items, "meta": {"total": len(items), "sendFailTest": sh["send_fail_test"], "remindHoursBefore": sh["remind_hours_before"]}}


@router.get("")
def history(shopId: int = 1, result: Optional[str] = None, kind: Optional[str] = None, limit: int = 50):
    where, args = ["shop_id=%s"], [shopId]
    if result:
        where.append("result=%s"); args.append(result)
    if kind:
        where.append("kind=%s"); args.append(kind)
    with db.tx() as c:
        get_shop(c, shopId)
        rows = c.execute(f"select * from send_log where {' and '.join(where)} order by id desc limit %s", args + [min(limit, 200)]).fetchall()
        cnt = c.execute("select result, count(*) n from send_log where shop_id=%s group by result", (shopId,)).fetchall()
    return {"data": [_log(r) for r in rows], "meta": {"counts": {r["result"]: r["n"] for r in cnt}}}


@router.post("/dispatch")
def dispatch(shopId: int = 1):
    """'지금 발송' — 10분 자동 발송(jobs/tick)과 같은 일을 바로 한다."""
    with db.tx() as c:
        sh = get_shop(c, shopId)
        r = send_due(c, sh)
    return {"data": r, "meta": {}}


@router.post("/preview")
def preview(body: PreviewIn):
    with db.tx() as c:
        sh = get_shop(c, body.shopId)
    tpl = body.template if body.template is not None else sh["template"]
    if not tpl.strip():
        raise ApiError(400, "VALIDATION_ERROR", "문구를 입력해 주세요", {"template": "문구가 비었어요"})
    slot = (now_kst() + timedelta(days=1)).replace(hour=14, minute=0).strftime(core.FMT)
    return {"data": {"text": render(tpl, sh["name"], "홍길동", slot, "0" * 32)}, "meta": {}}
