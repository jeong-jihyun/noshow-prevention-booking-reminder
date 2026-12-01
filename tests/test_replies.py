"""7단계 손님 답장: core.handle_reply 규칙(TC-04·05·06·07 답장 경로), 웹훅 서명, 방문자 앱 제안 수락·거절, 대기만 한 손님 로그인."""
import hashlib, hmac, json
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
W = "/api/v1/waitlist"


def reply(c, phone, text, shop=1):
    return c.post("/api/v1/replies", json={"shopId": shop, "phone": phone, "text": text}).json()["data"]


def wait(c, name, phone):
    return c.post(W, json={"shopId": 1, "customerName": name, "phone": phone, "date": "2031-03-05", "timeFrom": "09:00",
                           "timeTo": "12:00", "consent": True}).json()["data"]


def test_reply_rules(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    w1 = wait(client, "김영희", "010-2222-3333"); wait(client, "윤도현", "010-3333-4444")
    assert reply(client, "010-1234-5678", "몰라요")["result"] is None                       # 알아듣지 못함
    assert reply(client, "01012345678", "1")["result"] == "confirmed"                       # TC-04
    r = reply(client, "010-1234-5678", "취소")                                             # TC-05
    assert r["result"] == "cancelled" and r["offer"]["id"] == w1["id"]
    r = reply(client, "010-2222-3333", "아니요")                                           # TC-06 거절 → 다음
    assert r["result"] == "offer_declined" and r["offer"]["customerName"] == "윤도현"
    r = reply(client, "010-3333-4444", "네")                                               # TC-07 수락
    assert r["result"] == "offer_accepted" and r["appointmentId"]
    h = client.get("/api/v1/replies", params={"shopId": 1}).json()["data"]
    assert [x["result"] for x in h] == ["offer_accepted", "offer_declined", "cancelled", "confirmed", None]


def test_webhook_signature(client, monkeypatch):
    body = json.dumps({"from": "010-1234-5678", "text": "1"}).encode()
    assert client.post("/api/v1/webhooks/sms-reply", content=body).status_code == 503         # 비밀키 없으면 꺼짐
    monkeypatch.setenv("SMS_WEBHOOK_SECRET", "test-secret")
    assert client.post("/api/v1/webhooks/sms-reply", content=body, headers={"X-Signature": "bad"}).status_code == 401
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    new(client)
    sig = hmac.new(b"test-secret", body, hashlib.sha256).hexdigest()
    r = client.post("/api/v1/webhooks/sms-reply", content=body, headers={"X-Signature": sig}).json()["data"]
    assert r["result"] == "confirmed"
    assert client.get("/api/v1/replies", params={"shopId": 1}).json()["data"][0]["channel"] == "webhook"


def test_visitor_offer_accept_decline_and_wait_only_login(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    w1 = wait(client, "김영희", "010-2222-3333"); w2 = wait(client, "윤도현", "010-3333-4444")
    client.post(f"/api/v1/appointments/{a['id']}/cancel")
    # 대기만 한 손님도 대기 코드로 로그인
    tok = client.post("/api/v1/visitor/login", json={"phone": "010-2222-3333", "code": w1["accessCode"]}).json()["data"]["token"]
    h = {"X-Visitor-Token": tok}
    m = client.get("/api/v1/visitor/me", headers=h).json()["data"]
    assert len(m["offers"]) == 1 and m["offers"][0]["slotAt"] == "2031-03-05 10:00" and m["name"] == "김*희"
    assert client.post(f"/api/v1/visitor/me/offers/{w2['id']}/accept", headers=h).status_code == 404   # 남의 제안
    assert client.post(f"/api/v1/visitor/me/offers/{w1['id']}/decline", headers=h).json()["data"]["declined"] is True
    m = client.get("/api/v1/visitor/me", headers=h).json()["data"]
    assert m["past"] == [] and m["offers"] == []      # 거절한 제안은 '취소된 예약'으로 보이지 않는다
    tok2 = client.post("/api/v1/visitor/login", json={"phone": "010-3333-4444", "code": w2["accessCode"]}).json()["data"]["token"]
    h2 = {"X-Visitor-Token": tok2}
    o = client.get("/api/v1/visitor/me", headers=h2).json()["data"]["offers"][0]
    assert client.post(f"/api/v1/visitor/me/offers/{o['id']}/accept", headers=h2).json()["data"]["accepted"] is True
    assert client.get("/api/v1/visitor/me", headers=h2).json()["data"]["upcoming"][0]["status"] == "confirmed"
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:30")
    assert client.post(f"/api/v1/visitor/me/offers/{o['id']}/accept", headers=h2).status_code == 409
