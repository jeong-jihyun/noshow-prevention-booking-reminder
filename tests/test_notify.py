"""6단계 알림 센터: TC-02(시점별 1회), TC-03(실패는 기록 안 해 재시도), 확인 손님은 마지막 알림만, QR 링크 포함."""
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
N = "/api/v1/notifications"


def due(c):
    return c.get(f"{N}/due", params={"shopId": 1}).json()


def test_tc02_once_per_point(client, monkeypatch):
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:59")
    assert due(client)["data"] == []
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 10:00")
    d = due(client)["data"]
    assert len(d) == 1 and d[0]["hours"] == 24 and "#ticket/" + a["checkinToken"] in d[0]["text"] and "03월 05일 10:00" in d[0]["text"]
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"] == {"sent": 1, "failed": 0}
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"] == {"sent": 0, "failed": 0}   # 같은 시점 두 번 안 보냄
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 08:00")
    assert [x["hours"] for x in due(client)["data"]] == [2]
    assert client.get(f"/api/v1/appointments/{a['id']}").json()["data"]["reminders"][0]["hours"] == 24   # 상세 알림 기록


def test_confirmed_gets_last_only(client, monkeypatch):
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    client.post(f"/api/v1/appointments/{a['id']}/confirm")
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 12:00")
    assert due(client)["data"] == []               # 24h 는 건너뜀
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 08:30")
    assert [x["hours"] for x in due(client)["data"]] == [2]


def test_tc03_failure_not_recorded_then_retry(client, monkeypatch):
    new(client, slotAt="2031-03-05 10:00")
    client.patch("/api/v1/shops/1", json={"sendFailTest": True})
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 10:00")
    assert client.post(f"{N}/dispatch", params={"shopId": 1}).json()["data"] == {"sent": 0, "failed": 1}
    d = due(client)
    assert len(d["data"]) == 1 and d["data"][0]["retry"] is True and d["meta"]["sendFailTest"] is True
    client.patch("/api/v1/shops/1", json={"sendFailTest": False})
    t = client.post("/api/v1/jobs/tick").json()["data"]              # 10분 자동 처리가 다시 보냄
    assert t["remindersSent"] == 1 and t["remindersFailed"] == 0
    h = client.get(N, params={"shopId": 1}).json()
    assert [x["result"] for x in h["data"]] == ["sent", "failed"] and h["meta"]["counts"] == {"sent": 1, "failed": 1}


def test_offer_message_logged_and_preview(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    client.post("/api/v1/waitlist", json={"shopId": 1, "customerName": "김영희", "phone": "010-2222-3333", "date": "2031-03-05",
                                           "timeFrom": "10:00", "timeTo": "10:00", "consent": True})
    client.post(f"/api/v1/appointments/{a['id']}/cancel")
    h = client.get(N, params={"shopId": 1, "kind": "offer"}).json()["data"]
    assert len(h) == 1 and "자리가 비었습니다" in h[0]["text"] and h[0]["phoneMasked"] == "010-****-3333"
    p = client.post(f"{N}/preview", json={"shopId": 1, "template": "[{shop}] {name}님 {when}"}).json()["data"]["text"]
    assert p.startswith("[예시 헤어샵] 홍길동님") and "#ticket/" in p
    assert client.post(f"{N}/preview", json={"shopId": 1, "template": " "}).status_code == 400
