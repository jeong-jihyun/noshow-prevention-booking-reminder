"""7단계: 손님 답장 처리. 규칙 출처: noshow/core.py handle_reply
- 그 번호로 '제안 중'인 빈자리가 있으면: 1·네·예·수락·yes·y = 수락 / 2·아니오·아니요·거절·no·n = 거절(→ 다음 대기자)
- 아니면 가장 가까운 앞으로의 예약(확인대기·예약확정)에: 1 = 확인 / 2·취소 = 취소(→ 대기자 제안)
- 알아듣지 못하면 아무것도 바꾸지 않는다 (result = null)
들어오는 길: 매장 직원이 입력(POST /replies) 또는 문자 업체 웹훅(POST /webhooks/sms-reply, 서명 확인).
"""
import hashlib
import hmac
import json
import os
from typing import Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from . import db
from .appointments import mask, norm_phone
from .clock import now_kst, now_slot
from .errors import ApiError
from .waitlist import _release, expire_due, offer_next, w_out
from .shops import get_shop

router = APIRouter(prefix="/api/v1", tags=["손님 답장"])
YES = {"1", "네", "예", "수락", "yes", "y"}
NO = {"2", "아니오", "아니요", "거절", "no", "n"}
LABEL = {"confirmed": "예약 확인으로 바꿨어요", "cancelled": "예약을 취소했어요", "offer_accepted": "빈자리 제안을 수락해 예약이 확정됐어요",
         "offer_declined": "빈자리 제안을 거절했어요", None: "알아듣지 못한 답장이에요 (바뀐 것 없음)"}


class ReplyIn(BaseModel):
    shopId: Optional[int] = None
    phone: str
    text: str


def handle_reply(c, shop_id: int | None, phone: str, text: str) -> dict:
    """core.handle_reply 와 같다. 호출 측 트랜잭션 안에서 실행."""
    t = (text or "").strip().replace(" ", "").lower()
    p = "".join(ch for ch in phone if ch.isdigit())
    expire_due(c)
    shop_q, shop_a = ("and shop_id=%s", [shop_id]) if shop_id else ("", [])
    w = c.execute(f"select * from waitlist where replace(phone,'-','')=%s and status='offered' {shop_q} order by id desc limit 1 for update",
                  [p] + shop_a).fetchone()
    if w:
        if t in YES:
            a = c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() "
                          "where shop_id=%s and phone=%s and slot=%s and staff=%s and status='offered' returning id",
                          (w["shop_id"], w["phone"], w["offered_slot"], w["offered_staff"] or "")).fetchone()
            c.execute("update waitlist set status='accepted' where id=%s", (w["id"],))
            return {"result": "offer_accepted", "appointmentId": a["id"] if a else None, "shopId": w["shop_id"], "offer": None}
        if t in NO:
            nxt = _release(c, w, "declined", "대기자 거절(답장)")
            return {"result": "offer_declined", "appointmentId": None, "shopId": w["shop_id"], "offer": nxt}
    a = c.execute(f"select * from appts where regexp_replace(phone,'\\D','','g')=%s and status in ('booked','confirmed') and slot > %s {shop_q} "
                  "order by slot limit 1 for update", [p, now_slot()] + shop_a).fetchone()
    if not a:
        return {"result": None, "appointmentId": None, "shopId": shop_id, "offer": None}
    if t == "1":
        c.execute("update appts set status='confirmed', status_changed_at=now(), updated_at=now() where id=%s", (a["id"],))
        return {"result": "confirmed", "appointmentId": a["id"], "shopId": a["shop_id"], "offer": None}
    if t in ("2", "취소"):
        c.execute("update appts set status='cancelled', cancel_reason='손님 답장(2)', status_changed_at=now(), updated_at=now() where id=%s", (a["id"],))
        nxt = offer_next(c, a["shop_id"], a["staff"], a["slot"])
        return {"result": "cancelled", "appointmentId": a["id"], "shopId": a["shop_id"], "offer": nxt}
    return {"result": None, "appointmentId": a["id"], "shopId": a["shop_id"], "offer": None}


def _record(c, r: dict, phone: str, text: str, channel: str) -> dict:
    row = c.execute("insert into replies(shop_id,phone,text,result,appt_id,channel) values(%s,%s,%s,%s,%s,%s) returning *",
                    (r["shopId"], norm_phone(phone), text.strip()[:200], r["result"], r["appointmentId"], channel)).fetchone()
    return {**r, "id": row["id"], "message": LABEL[r["result"]]}


@router.post("/replies")
def staff_reply(body: ReplyIn):
    """매장 직원이 전화·문자로 들은 답을 넣는다."""
    phone = norm_phone(body.phone)
    if len("".join(ch for ch in phone if ch.isdigit())) not in (10, 11):
        raise ApiError(400, "VALIDATION_ERROR", "휴대폰 번호를 확인해 주세요", {"phone": "010-0000-0000 형식으로 입력해 주세요"})
    if not body.text.strip():
        raise ApiError(400, "VALIDATION_ERROR", "답장 내용을 입력해 주세요", {"text": "비었어요"})
    with db.tx() as c:
        if body.shopId:
            get_shop(c, body.shopId)
        r = handle_reply(c, body.shopId, phone, body.text)
        if r["shopId"] is None:
            r["shopId"] = body.shopId
        return {"data": _record(c, r, phone, body.text, "staff"), "meta": {}}


@router.get("/replies")
def reply_history(shopId: int, phone: Optional[str] = None, limit: int = 30):
    where, args = ["shop_id=%s"], [shopId]
    if phone:
        where.append("replace(phone,'-','')=%s"); args.append("".join(ch for ch in phone if ch.isdigit()))
    with db.tx() as c:
        rows = c.execute(f"select * from replies where {' and '.join(where)} order by id desc limit %s", args + [min(limit, 100)]).fetchall()
    return {"data": [{"id": r["id"], "phoneMasked": mask(r["phone"]), "text": r["text"], "result": r["result"], "message": LABEL[r["result"]],
                      "appointmentId": r["appt_id"], "channel": r["channel"], "createdAt": r["created_at"].isoformat(timespec="seconds")} for r in rows],
            "meta": {}}


@router.post("/webhooks/sms-reply")
async def webhook(request: Request):
    """문자 업체가 손님 답장을 넘겨주는 자리 (지금은 연결된 업체 없음).
    본문: {"from": "010-...", "text": "1", "shopId": 1(선택)}, 헤더 X-Signature = HMAC-SHA256(본문, SMS_WEBHOOK_SECRET) 16진수.
    SMS_WEBHOOK_SECRET 환경변수가 없으면 꺼져 있다 (503)."""
    secret = os.environ.get("SMS_WEBHOOK_SECRET", "")
    if not secret:
        raise ApiError(503, "WEBHOOK_DISABLED", "문자 업체 연결 전이라 웹훅이 꺼져 있어요")
    raw = await request.body()
    sig = request.headers.get("X-Signature", "")
    good = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, good):
        raise ApiError(401, "BAD_SIGNATURE", "서명이 맞지 않아요")
    try:
        j = json.loads(raw)
        phone, text = norm_phone(str(j["from"])), str(j["text"])
    except Exception:
        raise ApiError(400, "VALIDATION_ERROR", "from, text 가 필요해요")
    with db.tx() as c:
        r = handle_reply(c, j.get("shopId"), phone, text)
        return {"data": _record(c, r, phone, text, "webhook"), "meta": {}}
