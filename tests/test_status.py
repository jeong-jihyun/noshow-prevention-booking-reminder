"""4단계 상태 처리 시험 (TC-04 확인, TC-08 노쇼, TC-09 준비)."""
import pytest
from tests.test_appointments import URL, checkin, client, new  # noqa: F401  (fixture 재사용)

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
A = "/api/v1/appointments"


def test_confirm_only_from_booked(client):
    a = new(client).json()["data"]
    assert client.post(f"{A}/{a['id']}/confirm").json()["data"]["status"] == "confirmed"
    r = client.post(f"{A}/{a['id']}/confirm")
    assert r.status_code == 409 and r.json()["error"]["code"] == "INVALID_STATUS_TRANSITION"


def test_cancel_with_reason_and_frees_slot(client):
    a = new(client).json()["data"]
    r = client.post(f"{A}/{a['id']}/cancel", json={"reason": "손님 요청"}).json()
    assert r["data"]["status"] == "cancelled" and r["data"]["cancelReason"] == "손님 요청" and r["meta"]["offer"] is None
    assert client.post(f"{A}/{a['id']}/cancel").status_code == 409
    assert new(client, phone="010-2222-3333").status_code == 201  # 같은 시간 다시 예약 가능


def test_manual_complete_removed(client):
    a = new(client).json()["data"]
    r = client.post(f"{A}/{a['id']}/complete")
    assert r.status_code == 409 and r.json()["error"]["code"] == "QR_REQUIRED"


def test_manual_noshow_only_after_grace(client, monkeypatch):
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 10:20")   # 아직 QR 인정 시간
    assert client.post(f"{A}/{a['id']}/noshow").status_code == 409
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 10:31")
    assert client.post(f"{A}/{a['id']}/noshow").json()["data"]["status"] == "noshow"


def test_tc08_tick_marks_past_and_is_idempotent(client, monkeypatch):
    past = new(client, slotAt="2031-03-05 10:00").json()["data"]
    conf = new(client, slotAt="2031-03-05 11:00", phone="010-2222-3333").json()["data"]
    client.post(f"{A}/{conf['id']}/confirm")
    future = new(client, slotAt="2031-03-05 15:00", phone="010-4444-5555").json()["data"]
    done = new(client, slotAt="2031-03-05 09:00", phone="010-6666-7777").json()["data"]
    assert checkin(client, done, "2031-03-05 08:45", monkeypatch).status_code == 200
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 12:00")
    assert client.post("/api/v1/jobs/tick").json()["data"]["noshowMarked"] == 2
    assert client.post("/api/v1/jobs/tick").json()["data"]["noshowMarked"] == 0
    st = {i: client.get(f"{A}/{i}").json()["data"]["status"] for i in (past["id"], conf["id"], future["id"], done["id"])}
    assert st == {past["id"]: "noshow", conf["id"]: "noshow", future["id"]: "booked", done["id"]: "done"}


def test_tick_waits_30_minutes_before_noshow(client, monkeypatch):
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 10:25")
    assert client.post("/api/v1/jobs/tick").json()["data"]["noshowMarked"] == 0
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 10:31")
    assert client.post("/api/v1/jobs/tick").json()["data"]["noshowMarked"] == 1


def test_qr_checkin_window_and_rules(client, monkeypatch):
    a = new(client, slotAt="2031-03-05 10:00").json()["data"]
    assert len(a["checkinToken"]) == 32
    r = checkin(client, a, "2031-03-05 09:29", monkeypatch)
    assert r.status_code == 409 and r.json()["error"]["code"] == "TOO_EARLY" and "09:30" in r.json()["error"]["message"]
    r = checkin(client, a, "2031-03-05 10:31", monkeypatch)
    assert r.status_code == 409 and r.json()["error"]["code"] == "TOO_LATE"
    r = checkin(client, a, "2031-03-05 09:55", monkeypatch, shop=2)
    assert r.json()["error"]["code"] == "OTHER_SHOP"
    r = checkin(client, a, "2031-03-05 09:55", monkeypatch, shop=1)
    assert r.status_code == 200 and r.json()["data"]["status"] == "done" and r.json()["data"]["checkedInAt"]
    assert checkin(client, a, "2031-03-05 09:56", monkeypatch).json()["error"]["code"] == "ALREADY_CHECKED_IN"
    assert client.post("/api/v1/checkin", json={"code": "hello"}).json()["error"]["code"] == "INVALID_QR"
    assert client.post("/api/v1/checkin", json={"code": "a" * 32}).status_code == 404


def test_ticket_page_masks_name(client):
    a = new(client, customerName="홍길동").json()["data"]
    t = client.get(f"/api/v1/public/tickets/{a['checkinToken']}").json()["data"]
    assert t["customerName"] == "홍*동" and t["windowFrom"] == "09:30" and t["windowTo"] == "10:30" and "phone" not in t
    assert client.get("/api/v1/public/tickets/zzzz").status_code == 404
