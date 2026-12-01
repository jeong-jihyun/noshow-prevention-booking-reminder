"""docs 기능정의서 시험 항목 TC-01~09를 서버(API) 기준으로 한 파일에 모은 것 (10단계 마무리).
각 시험 이름에 TC 번호를 붙였다. 세부 경우는 test_appointments·test_notify·test_waitlist·test_replies·test_analytics 에도 있다."""
import pytest
from tests.test_appointments import URL, checkin, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
N = "/api/v1/notifications"


def wait(c, name, phone):
    return c.post("/api/v1/waitlist", json={"shopId": 1, "customerName": name, "phone": phone, "date": "2031-03-05",
                                            "timeFrom": "09:00", "timeTo": "12:00", "consent": True}).json()["data"]


def reply(c, phone, text):
    return c.post("/api/v1/replies", json={"shopId": 1, "phone": phone, "text": text}).json()["data"]


def test_tc01_same_slot_rejected(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    assert new(client).status_code == 201
    r = new(client, customerName="다른손님", phone="010-9999-0000")
    assert r.status_code == 409 and r.json()["error"]["code"] == "SLOT_ALREADY_BOOKED"


def test_tc02_24h_target_once(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    new(client)
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 10:00")
    due = client.get(f"{N}/due", params={"shopId": 1}).json()["data"]
    assert len(due) == 1 and due[0]["hours"] == 24
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"]["sent"] == 1
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"]["sent"] == 0      # 중복 기록 없음


def test_tc03_sender_error_not_recorded_retry(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    new(client)
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 10:00")
    client.patch("/api/v1/shops/1", json={"sendFailTest": True})
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"] == {"sent": 0, "failed": 1}
    assert len(client.get(f"{N}/due", params={"shopId": 1}).json()["data"]) == 1               # 기록 안 됨 → 다시 대상
    client.patch("/api/v1/shops/1", json={"sendFailTest": False})
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"] == {"sent": 1, "failed": 0}


def test_tc04_reply_1_confirms(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    assert reply(client, "010-1234-5678", "1")["result"] == "confirmed"
    assert client.get(f"/api/v1/appointments/{a['id']}").json()["data"]["status"] == "confirmed"


def test_tc05_to_07_cancel_offer_chain(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    w1 = wait(client, "김영희", "010-2222-3333"); w2 = wait(client, "윤도현", "010-3333-4444"); w3 = wait(client, "박세번", "010-5555-6666")
    r = reply(client, "010-1234-5678", "2")                                                     # TC-05
    assert r["result"] == "cancelled" and r["offer"]["id"] == w1["id"]
    assert client.get(f"/api/v1/appointments/{a['id']}").json()["data"]["status"] == "cancelled"
    assert reply(client, "010-2222-3333", "2")["offer"]["id"] == w2["id"]                       # TC-06 거절 → 다음
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:16")                                           # TC-06 15분 초과 → 다음
    client.post("/api/v1/jobs/tick")
    r = reply(client, "010-5555-6666", "1")                                                     # TC-07 수락
    assert r["result"] == "offer_accepted"
    assert client.get(f"/api/v1/appointments/{r['appointmentId']}").json()["data"]["status"] == "confirmed"
    assert w3["id"]


def test_tc08_past_becomes_noshow(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    b = new(client).json()["data"]
    c2 = new(client, customerName="확정손님", phone="010-7777-8888", slotAt="2031-03-05 11:00").json()["data"]
    client.post(f"/api/v1/appointments/{c2['id']}/confirm")
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 11:31")                                           # 30분 유예 뒤
    client.post("/api/v1/jobs/tick")
    for x in (b, c2):
        assert client.get(f"/api/v1/appointments/{x['id']}").json()["data"]["status"] == "noshow"


def test_tc09_noshow_rate(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client).json()["data"]
    new(client, customerName="노쇼", phone="010-7777-8888", slotAt="2031-03-05 11:00")
    x = new(client, customerName="취소", phone="010-1111-2222", slotAt="2031-03-05 12:00").json()["data"]
    client.post(f"/api/v1/appointments/{x['id']}/cancel", json={"reason": "손님 요청"})
    assert checkin(client, a, "2031-03-05 09:55", monkeypatch).status_code == 200
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 13:00")
    client.post("/api/v1/jobs/tick")
    d = client.get("/api/v1/analytics/noshow", params={"shopId": 1, "dateFrom": "2031-03-05", "dateTo": "2031-03-05"}).json()["data"]
    assert (d["totals"]["done"], d["totals"]["noshow"], d["totals"]["noshowRate"]) == (1, 1, 50.0)   # 완료+노쇼가 분모(취소는 빠짐)
