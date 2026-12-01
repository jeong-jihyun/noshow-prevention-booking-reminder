"""방문자 앱: 번호+코드 로그인, 틀림 제한, 내 예약(모든 매장), 확인·취소(→대기자 제안), 남의 예약 차단."""
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
V = "/api/v1/visitor"


def login(c, phone, code):
    return c.post(f"{V}/login", json={"phone": phone, "code": code})


def test_login_and_my_appointments_across_shops(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, customerName="홍길동").json()["data"]
    new(client, shopId=2, staff="김의사", service="내과", slotAt="2031-03-06 09:00", customerName="홍길동")
    new(client, phone="010-9999-8888", slotAt="2031-03-05 11:00", customerName="남")       # 다른 사람
    assert len(a["accessCode"]) == 4
    r = login(client, "01012345678", a["accessCode"]).json()["data"]
    assert r["name"] == "홍*동"
    h = {"X-Visitor-Token": r["token"]}
    m = client.get(f"{V}/me", headers=h).json()["data"]
    assert [x["shop"]["name"] for x in m["upcoming"]] == ["예시 헤어샵", "바른마음 의원"] and len(m["shops"]) == 2
    assert all("phone" not in x for x in m["upcoming"]) and m["upcoming"][0]["canConfirm"] is True
    assert client.get(f"{V}/me").status_code == 401


def test_wrong_code_limited(client):
    a = new(client).json()["data"]
    bad = "0000" if a["accessCode"] != "0000" else "1111"
    for i in range(5):
        r = login(client, "010-1234-5678", bad)
        assert r.status_code == 401
    assert login(client, "010-1234-5678", a["accessCode"]).status_code == 429   # 맞는 코드도 잠김
    assert login(client, "010-1234", "12").status_code == 400


def test_confirm_cancel_and_offer(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    other = new(client, phone="010-9999-8888", slotAt="2031-03-05 11:00").json()["data"]
    client.post("/api/v1/waitlist", json={"shopId": 1, "customerName": "김영희", "phone": "010-2222-3333", "date": "2031-03-05",
                                           "timeFrom": "09:00", "timeTo": "12:00", "consent": True})
    h = {"X-Visitor-Token": login(client, "01012345678", a["accessCode"]).json()["data"]["token"]}
    assert client.post(f"{V}/me/appointments/{a['id']}/confirm", headers=h).json()["data"]["status"] == "confirmed"
    assert client.post(f"{V}/me/appointments/{a['id']}/confirm", headers=h).status_code == 409
    assert client.post(f"{V}/me/appointments/{other['id']}/cancel", headers=h).status_code == 404   # 남의 예약
    assert client.post(f"{V}/me/appointments/{a['id']}/cancel", headers=h).json()["data"]["status"] == "cancelled"
    w = client.get("/api/v1/waitlist", params={"shopId": 1}).json()["data"][0]["entries"][0]
    assert w["status"] == "offered" and w["offeredSlot"] == "2031-03-05 10:00"
    client.post(f"{V}/logout", headers=h)
    assert client.get(f"{V}/me", headers=h).status_code == 401
