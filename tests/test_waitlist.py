"""5단계 대기자 시험 (TC-05 취소→첫 대기자 제안, TC-06 거절·시간초과→다음, TC-07 수락)."""
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
A, W = "/api/v1/appointments", "/api/v1/waitlist"
SLOT = "2031-03-05 10:00"


def wait(c, name, phone, slot=SLOT):
    return c.post(W, json={"customerName": name, "phone": phone, "slotAt": slot})


@pytest.fixture()
def setup(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, slotAt=SLOT).json()["data"]
    w1 = wait(client, "김영희", "010-2222-3333").json()
    w2 = wait(client, "윤도현", "010-3333-4444").json()
    return client, a, w1, w2, monkeypatch


def test_join_rules(setup):
    c, a, w1, w2, _ = setup
    assert w1["data"]["order"] == 1 and w2["data"]["order"] == 2 and w1["meta"]["slotFree"] is False
    assert wait(c, "김영희", "01022223333").status_code == 409            # 같은 번호 중복
    assert wait(c, "", "010-1", SLOT).status_code == 400                   # 입력 검사
    assert wait(c, "과거", "010-5555-6666", "2031-03-01 10:00").status_code == 400  # 지난 시간


def test_tc05_cancel_offers_first_then_tc07_accept(setup):
    c, a, w1, w2, _ = setup
    r = c.post(f"{A}/{a['id']}/cancel", json={"reason": "손님 요청"}).json()
    off = r["meta"]["offer"]
    assert off["id"] == w1["data"]["id"] and off["status"] == "offered" and off["offerExpiresAt"] == "2031-03-04 09:15:00"
    assert "15분 안에 1(예약)/2(거절)" in off["message"]
    # 제안 중에는 같은 시간에 새 예약이 막힌다
    assert new(c, slotAt=SLOT, phone="010-9999-9999").status_code == 409
    acc = c.post(f"{W}/offers/{off['id']}/accept").json()
    assert acc["data"]["status"] == "accepted"
    assert c.get(f"{A}/{acc['meta']['appointmentId']}").json()["data"]["status"] == "confirmed"


def test_tc06_decline_then_timeout_moves_on(setup):
    c, a, w1, w2, mp = setup
    off = c.post(f"{A}/{a['id']}/cancel").json()["meta"]["offer"]
    nxt = c.post(f"{W}/offers/{off['id']}/decline").json()["meta"]["offer"]
    assert nxt["id"] == w2["data"]["id"]
    mp.setenv("FAKE_NOW", "2031-03-04 09:16")
    t = c.post("/api/v1/jobs/tick").json()["data"]
    assert t["offersExpired"] == 1
    g = {e["id"]: e["status"] for e in c.get(W, params={"slotAt": SLOT}).json()["data"][0]["entries"]}
    assert g == {w1["data"]["id"]: "declined", w2["data"]["id"]: "expired"}
    assert c.get(W, params={"slotAt": SLOT}).json()["data"][0]["slotFree"] is True


def test_accept_after_expiry_rejected(setup):
    c, a, w1, w2, mp = setup
    off = c.post(f"{A}/{a['id']}/cancel").json()["meta"]["offer"]
    mp.setenv("FAKE_NOW", "2031-03-04 09:20")
    r = c.post(f"{W}/offers/{off['id']}/accept")
    assert r.status_code in (409, 422)   # 목록·조회가 먼저 만료를 처리했으면 409, 아니면 422
    assert c.get(f"{W}/offers/{w2['data']['id']}").json()["data"]["status"] == "offered"  # 다음 사람에게 넘어감


def test_offer_now_and_leave(setup):
    c, a, w1, w2, _ = setup
    c.post(f"{W}/{w2['data']['id']}/cancel")
    assert c.post(f"{W}/offers", json={"slotAt": SLOT}).status_code == 409   # 아직 예약이 있음
    c.post(f"{A}/{a['id']}/complete")  # done 은 활성 아님 → 빈 시간
    o = c.post(f"{W}/offers", json={"slotAt": SLOT}).json()["data"]
    assert o["id"] == w1["data"]["id"]
