"""8단계 노쇼 분석: 합계·고객별·요일/시간대·담당자·대기자 채움·주의 배지."""
import pytest
from tests.test_appointments import URL, checkin, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
A = "/api/v1/analytics/noshow"


def tick(c, now, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", now)
    return c.post("/api/v1/jobs/tick")


def test_noshow_stats(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-01 09:00")
    # 2031-03-03 월요일, 03-04 화요일
    a1 = new(client, slotAt="2031-03-03 10:00").json()["data"]                       # 홍길동 방문
    new(client, slotAt="2031-03-03 14:00", staff="지훈")                               # 홍길동 노쇼
    new(client, slotAt="2031-03-04 14:00", customerName="박노쇼", phone="010-9999-0000")   # 노쇼
    new(client, slotAt="2031-03-04 15:00", customerName="박노쇼", phone="010-9999-0000")   # 노쇼
    c5 = new(client, slotAt="2031-03-04 16:00", customerName="취소", phone="010-1111-2222").json()["data"]
    client.post(f"/api/v1/appointments/{c5['id']}/cancel", json={"reason": "손님 요청"})
    assert checkin(client, a1, "2031-03-03 09:50", monkeypatch).status_code == 200
    tick(client, "2031-03-05 09:00", monkeypatch)

    d = client.get(A, params={"shopId": 1, "dateFrom": "2031-03-01", "dateTo": "2031-03-31"}).json()["data"]
    t = d["totals"]
    assert (t["appointments"], t["done"], t["noshow"], t["cancelled"], t["qrVisits"]) == (5, 1, 3, 1, 1)
    assert t["noshowRate"] == 75.0
    mon, tue = d["byWeekday"][0], d["byWeekday"][1]
    assert (mon["label"], mon["done"], mon["noshow"]) == ("월", 1, 1) and tue["noshow"] == 2
    assert {h["hour"]: h["noshow"] for h in d["byHour"]}[14] == 2
    assert {s["staff"]: s["noshow"] for s in d["byStaff"]} == {"민지": 2, "지훈": 1}
    top = d["customers"][0]
    assert top["name"] == "박노쇼" and top["noshow"] == 2 and top["warn"] is True and "9999" not in top["phoneMasked"][:8]
    hong = next(x for x in d["customers"] if x["name"] == "홍길동")
    assert hong["noshowRate"] == 50.0 and hong["warn"] is False
    assert all(x["name"] != "취소" for x in d["customers"])          # 방문·노쇼가 없는 손님은 목록에서 뺌
    # 손님 명부에도 같은 배지
    book = {x["name"]: x for x in client.get("/api/v1/customers", params={"shopId": 1}).json()["data"]}
    assert book["박노쇼"]["warn"] is True and book["홍길동"]["warn"] is False
    assert d["queue"] == {"enabled": False, "total": 0, "seated": 0, "noshow": 0, "cancelled": 0, "noshowRate": None}
    client.patch("/api/v1/shops/1", json={"queueEnabled": True})
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 12:00")
    q1 = client.post("/api/v1/queue", json={"shopId": 1, "phone": "01011110000", "consent": True}).json()["data"]
    q2 = client.post("/api/v1/queue", json={"shopId": 1, "phone": "01011110001", "consent": True}).json()["data"]
    client.post(f"/api/v1/queue/{q1['id']}/seat"); client.post(f"/api/v1/queue/{q2['id']}/noshow")
    qd = client.get(A, params={"shopId": 1, "dateFrom": "2031-03-01", "dateTo": "2031-03-31"}).json()["data"]["queue"]
    assert (qd["total"], qd["seated"], qd["noshow"], qd["noshowRate"]) == (2, 1, 1, 50.0)
    # 다른 기간은 비어 있음
    e = client.get(A, params={"shopId": 1, "dateFrom": "2031-04-01", "dateTo": "2031-04-30"}).json()["data"]
    assert e["totals"]["appointments"] == 0 and e["totals"]["noshowRate"] is None and e["customers"] == []


def test_period_validation_and_default(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-31 12:00")
    r = client.get(A, params={"shopId": 1, "dateFrom": "2031-04-01", "dateTo": "2031-03-01"})
    assert r.status_code == 400 and "dateFrom" in r.json()["error"]["fieldErrors"]
    assert client.get(A, params={"dateFrom": "3/1"}).status_code == 400
    p = client.get(A, params={"shopId": 1}).json()["data"]["period"]
    assert p == {"from": "2031-03-02", "to": "2031-03-31"}            # 기본: 오늘 포함 30일
    assert client.get(A, params={"shopId": 99}).status_code == 404
