"""현장 순번(번호표) — 식당·은행·관공서·병원 접수처럼 '오면 줄 서는' 방식.
1초 등록: 휴대폰 번호만 받는다. 이름은 선택이고, 이 매장에 온 적 있는 번호면 이름을 자동으로 채운다.
같은 날 이미 줄 선 번호면 새로 만들지 않고 그 순번을 돌려준다(중복 방지).
실제 문자는 보내지 않는다 — 호출 문구는 발송 이력에 '기록'만 한다."""
import secrets
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from noshow import core
from . import db
from .appointments import mask, norm_phone
from .clock import now_kst
from .errors import ApiError
from .custdb import touch
from .shops import get_shop

router = APIRouter(prefix="/api/v1/queue", tags=["현장 순번"])
pub = APIRouter(prefix="/api/v1/public", tags=["손님용(공개)"])
ACTIVE = ("waiting", "called")


def today() -> str:
    return now_kst().strftime("%Y-%m-%d")


def digits(p: str) -> str:
    return "".join(ch for ch in (p or "") if ch.isdigit())


def label(r: dict) -> str:
    """이름이 없으면 번호 뒤 4자리로 부른다."""
    return r["name"] or f"손님 {r['phone'][-4:]}"


def q_out(r: dict, ahead: Optional[int] = None) -> dict:
    o = {"id": r["id"], "number": r["number"], "date": r["qdate"], "name": r["name"], "label": label(r), "phoneMasked": mask(r["phone"]),
         "party": r["party"], "service": r["service"], "status": r["status"], "source": r["source"], "token": r["token"],
         "createdAt": r["created_at"].isoformat(timespec="seconds"),
         "calledAt": r["called_at"].isoformat(timespec="seconds") if r["called_at"] else None}
    if ahead is not None:
        o["ahead"] = ahead
    return o


def _ahead(c, r: dict) -> int:
    return c.execute("select count(*) n from queue where shop_id=%s and qdate=%s and status='waiting' and number<%s",
                     (r["shop_id"], r["qdate"], r["number"])).fetchone()["n"]


class QueueIn(BaseModel):
    shopId: int = 1
    phone: str = ""
    name: str = ""
    party: int = 1
    service: str = ""
    consent: bool = False


def register(c, body: QueueIn, source: str) -> tuple[dict, bool]:
    p = digits(body.phone)
    fe = {}
    if not core.PHONE.match(norm_phone(p)):
        fe["phone"] = "휴대폰 번호를 확인해 주세요"
    if not body.consent:
        fe["consent"] = "순번 안내 문자 수신에 동의해 주세요"
    if not 1 <= body.party <= 30:
        fe["party"] = "인원은 1~30명이에요"
    sh = c.execute("select * from shops where id=%s for update", (body.shopId,)).fetchone()  # 같은 매장 순번은 한 줄로
    if not sh:
        get_shop(c, body.shopId)
    if not sh["queue_enabled"]:
        raise ApiError(409, "QUEUE_OFF", "이 매장은 현장 순번을 쓰지 않아요")
    if body.service and sh["services"] and body.service not in sh["services"]:
        fe["service"] = f"이 매장에 없는 {sh['service_label']}이에요"
    if fe:
        raise ApiError(400, "VALIDATION_ERROR", "입력을 확인해 주세요", fe)
    d = today()
    old = c.execute("select * from queue where shop_id=%s and qdate=%s and phone=%s and status in ('waiting','called')",
                    (sh["id"], d, p)).fetchone()
    if old:
        return old, True
    name = body.name.strip()[:20]
    if not name:  # 단골이면 이름 자동
        k = c.execute("""select name from (
              select name, created_at from appts where shop_id=%(s)s and regexp_replace(phone,'\\D','','g')=%(p)s
              union all select name, created_at from waitlist where shop_id=%(s)s and regexp_replace(phone,'\\D','','g')=%(p)s
              union all select name, created_at from queue where shop_id=%(s)s and phone=%(p)s and name<>'') t
            order by created_at desc limit 1""", {"s": sh["id"], "p": p}).fetchone()
        name = k["name"] if k else ""
    n = c.execute("select coalesce(max(number),0)+1 n from queue where shop_id=%s and qdate=%s", (sh["id"], d)).fetchone()["n"]
    r = c.execute("""insert into queue(shop_id,qdate,number,phone,name,party,service,source,token)
        values(%s,%s,%s,%s,%s,%s,%s,%s,%s) returning *""",
                  (sh["id"], d, n, p, name, body.party if sh["party_enabled"] else 1, body.service, source, secrets.token_urlsafe(9))).fetchone()
    touch(c, sh["id"], p, name)
    return r, False


@router.post("", status_code=201)
def add(body: QueueIn):
    with db.tx() as c:
        r, existed = register(c, body, "staff")
        return {"data": q_out(r, _ahead(c, r)), "meta": {"existing": existed}}


@router.get("")
def list_today(shopId: int = 1, date: Optional[str] = None):
    d = date or today()
    with db.tx() as c:
        get_shop(c, shopId)
        rows = c.execute("select * from queue where shop_id=%s and qdate=%s order by number", (shopId, d)).fetchall()
    cnt = {k: sum(1 for r in rows if r["status"] == k) for k in ("waiting", "called", "seated", "noshow", "cancelled")}
    return {"data": [q_out(r) for r in rows], "meta": {"date": d, "counts": cnt}}


def _move(qid: int, to: str, allowed: tuple[str, ...]):
    with db.tx() as c:
        r = c.execute("select * from queue where id=%s for update", (qid,)).fetchone()
        if not r:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "순번을 찾을 수 없어요")
        if r["status"] not in allowed:
            raise ApiError(409, "INVALID_STATE", "이미 처리된 순번이에요")
        if to == "called":
            r = c.execute("update queue set status='called', called_at=now() where id=%s returning *", (qid,)).fetchone()
            sh = get_shop(c, r["shop_id"])
            text = f"[{sh['name']}] {r['number']}번 {label(r)}님, 차례가 되었어요. 지금 와 주세요."
            c.execute("insert into send_log(shop_id,kind,name,phone,text,result) values(%s,'queue',%s,%s,%s,'sent')",
                      (sh["id"], label(r), r["phone"], text))
        else:
            r = c.execute("update queue set status=%s, done_at=now() where id=%s returning *", (to, qid)).fetchone()
        return {"data": q_out(r), "meta": {}}


@router.post("/{qid}/call")
def call(qid: int):
    return _move(qid, "called", ACTIVE)          # 다시 부르기도 가능


@router.post("/{qid}/seat")
def seat(qid: int):
    return _move(qid, "seated", ACTIVE)


@router.post("/{qid}/noshow")
def noshow(qid: int):
    return _move(qid, "noshow", ACTIVE)


@router.post("/{qid}/cancel")
def cancel(qid: int):
    return _move(qid, "cancelled", ACTIVE)


# ── 손님용(공개): 입구 태블릿·입구 QR 셀프 등록, 내 순번표 ──
class SelfIn(QueueIn):
    via: str = "qr"   # 'kiosk' | 'qr'


@pub.get("/shops/{shop_id}/queue")
def pub_info(shop_id: int):
    """셀프 등록 화면용: 매장 이름, 지금 대기 팀 수, 마지막 호출 번호 (개인정보 없음)."""
    with db.tx() as c:
        s = get_shop(c, shop_id)
        st = c.execute("""select count(*) filter (where status='waiting') waiting,
              max(number) filter (where status in ('called','seated')) last_called from queue where shop_id=%s and qdate=%s""",
                       (shop_id, today())).fetchone()
    return {"data": {"shop": {"id": s["id"], "name": s["name"], "industry": s["industry"]}, "queueEnabled": s["queue_enabled"],
                     "partyEnabled": s["party_enabled"], "serviceLabel": s["service_label"], "services": s["services"],
                     "waiting": st["waiting"], "lastCalled": st["last_called"]}, "meta": {}}


@pub.post("/shops/{shop_id}/queue", status_code=201)
def pub_join(shop_id: int, body: SelfIn):
    body.shopId = shop_id
    with db.tx() as c:
        r, existed = register(c, body, "kiosk" if body.via == "kiosk" else "qr")
        o = q_out(r, _ahead(c, r))
    o.pop("phoneMasked"); o["name"] = ""; o["label"] = f"{r['phone'][-4:]}"
    return {"data": o, "meta": {"existing": existed}}


@pub.get("/queue/{token}")
def pub_ticket(token: str):
    """내 순번표: 링크(token)를 가진 사람만. 이름·번호는 뒤 4자리만."""
    with db.tx() as c:
        r = c.execute("select q.*, s.name shop_name from queue q join shops s on s.id=q.shop_id where token=%s", (token,)).fetchone()
        if not r:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "순번표를 찾을 수 없어요")
        ahead = _ahead(c, r) if r["status"] == "waiting" else 0
    return {"data": {"shop": {"id": r["shop_id"], "name": r["shop_name"]}, "number": r["number"], "date": r["qdate"],
                     "last4": r["phone"][-4:], "party": r["party"], "service": r["service"], "status": r["status"],
                     "ahead": ahead, "token": r["token"]}, "meta": {}}


@pub.post("/queue/{token}/cancel")
def pub_cancel(token: str):
    with db.tx() as c:
        r = c.execute("select id from queue where token=%s", (token,)).fetchone()
    if not r:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "순번표를 찾을 수 없어요")
    _move(r["id"], "cancelled", ("waiting",))
    return pub_ticket(token)
