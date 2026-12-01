"""5단계 보완2: 동의 필수, 손님용 현황판(숫자만), 손님 명부."""
import pytest
from tests.test_appointments import URL, checkin, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
W = "/api/v1/waitlist"


def wait(c, **kw):
    b = {"shopId": 1, "customerName": "김영희", "phone": "010-2222-3333", "date": "2031-03-05", "timeFrom": "13:00", "timeTo": "18:00", "consent": True} | kw
    return c.post(W, json=b)


def test_consent_required_for_appt_and_wait(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    r = new(client, consent=False)
    assert r.status_code == 400 and r.json()["error"]["code"] == "CONSENT_REQUIRED"
    assert new(client).json()["data"]["consentAt"] is not None
    assert wait(client, consent=False).json()["error"]["code"] == "CONSENT_REQUIRED"
    assert wait(client).status_code == 201


def test_public_board_numbers_only(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 09:00")
    wait(client); wait(client, customerName="윤도현", phone="010-3333-4444", date="2031-03-06")
    b = client.get("/api/v1/public/shops/1/status").json()["data"]
    assert b["waitingToday"] == 1 and b["waitingAll"] == 2 and [d["date"] for d in b["days"]] == ["2031-03-05", "2031-03-06"]
    text = str(b)
    assert "김영희" not in text and "3333" not in text          # 개인정보 없음
    assert client.post("/api/v1/public/shops/1/waitlist", json={}).status_code in (404, 405)  # 손님 등록 없음


def test_customer_book_merges_appts_and_waits(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, phone="010-2222-3333", customerName="김영희").json()["data"]
    wait(client)
    assert checkin(client, a, "2031-03-05 09:50", monkeypatch).status_code == 200
    lst = client.get("/api/v1/customers", params={"shopId": 1}).json()
    assert lst["meta"]["total"] == 1
    c0 = lst["data"][0]
    assert (c0["name"], c0["appointments"], c0["waits"], c0["done"], c0["qrVisits"], c0["noshowRate"]) == ("김영희", 1, 1, 1, 1, 0.0)
    d = client.get(f"/api/v1/customers/{c0['key']}", params={"shopId": 1}).json()["data"]
    assert d["phone"] == "010-2222-3333" and len(d["appointmentsList"]) == 1 and len(d["waitlistList"]) == 1
    assert client.get("/api/v1/customers", params={"shopId": 1, "q": "3333"}).json()["meta"]["total"] == 1
    assert client.get("/api/v1/customers", params={"shopId": 2}).json()["meta"]["total"] == 0
