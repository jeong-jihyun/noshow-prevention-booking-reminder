"""5단계(+보완) 대기자 시험: TC-05 취소→첫 대기자, TC-06 거절·시간초과→다음, TC-07 수락, 시간 범위·담당자·매장."""
import pytest
from tests.test_appointments import URL, checkin, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
A, W = "/api/v1/appointments", "/api/v1/waitlist"
D, SLOT = "2031-03-05", "2031-03-05 10:00"


def wait(c, name, phone, tf="10:00", tt="10:00", staff="", shop=1, date=D):
    return c.post(W, json={"shopId": shop, "customerName": name, "phone": phone, "date": date, "timeFrom": tf, "timeTo": tt, "staff": staff, "service": "커트" if shop == 1 else "", "consent": True})


@pytest.fixture()
def setup(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, slotAt=SLOT).json()["data"]                               # 민지 10:00
    w1 = wait(client, "김영희", "010-2222-3333", "09:00", "12:00").json()       # 범위, 아무나
    w2 = wait(client, "윤도현", "010-3333-4444", "10:00", "10:00", "민지").json()  # 민지 지정
    return client, a, w1, w2, monkeypatch


def test_join_rules(setup):
    c, a, w1, w2, _ = setup
    assert w1["data"]["order"] == 1 and w2["data"]["order"] == 2 and w1["data"]["timeTo"] == "12:00"
    assert wait(c, "김영희", "01022223333").status_code == 409                     # 같은 날 같은 번호
    assert wait(c, "", "010-1").status_code == 400
    assert wait(c, "끝이 빠름", "010-5555-6666", "12:00", "10:00").status_code == 400
    assert wait(c, "없는 담당", "010-5555-6667", staff="박원장").status_code == 400
    assert wait(c, "과거", "010-5555-6668", date="2031-03-01").status_code == 400
    # 예전 방식(slotAt 한 시각)도 된다
    r = c.post(W, json={"customerName": "옛방식", "phone": "010-7777-1111", "slotAt": "2031-03-06 11:00", "consent": True})
    assert r.status_code == 201 and r.json()["data"]["timeFrom"] == r.json()["data"]["timeTo"] == "11:00"


def test_tc05_range_match_then_tc07_accept(setup):
    c, a, w1, w2, _ = setup
    off = c.post(f"{A}/{a['id']}/cancel", json={"reason": "손님 요청"}).json()["meta"]["offer"]
    assert off["id"] == w1["data"]["id"] and off["offeredSlot"] == SLOT and off["offeredStaff"] == "민지"
    assert "민지 디자이너" in off["message"] and off["offerExpiresAt"] == "2031-03-04 09:15:00"
    acc = c.post(f"{W}/offers/{off['id']}/accept").json()
    ap = c.get(f"{A}/{acc['meta']['appointmentId']}").json()["data"]
    assert ap["status"] == "confirmed" and ap["staff"] == "민지" and ap["service"] == "커트"


def test_tc06_decline_then_timeout(setup):
    c, a, w1, w2, mp = setup
    off = c.post(f"{A}/{a['id']}/cancel").json()["meta"]["offer"]
    nxt = c.post(f"{W}/offers/{off['id']}/decline").json()["meta"]["offer"]
    assert nxt["id"] == w2["data"]["id"]
    mp.setenv("FAKE_NOW", "2031-03-04 09:16")
    assert c.post("/api/v1/jobs/tick").json()["data"]["offersExpired"] == 1
    st = {e["id"]: e["status"] for g in c.get(W).json()["data"] for e in g["entries"]}
    assert st[w1["data"]["id"]] == "declined" and st[w2["data"]["id"]] == "expired"


def test_staff_specific_not_offered_other_staff(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    b = new(client, slotAt=SLOT, staff="지훈").json()["data"]
    wait(client, "민지만", "010-3333-4444", "10:00", "10:00", "민지")
    assert client.post(f"{A}/{b['id']}/cancel").json()["meta"]["offer"] is None   # 지훈 자리는 민지 지정 손님에게 안 감


def test_out_of_range_not_offered(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    a = new(client, slotAt="2031-03-05 15:00").json()["data"]
    wait(client, "오전만", "010-3333-4444", "09:00", "12:00")
    assert client.post(f"{A}/{a['id']}/cancel").json()["meta"]["offer"] is None


def test_offer_now_specific_and_summary(setup):
    c, a, w1, w2, mp = setup
    # 11:00 지훈 자리는 비어 있음 → 김영희(09~12, 아무나)에게 직접 제안
    o = c.post(f"{W}/offers", json={"shopId": 1, "slotAt": "2031-03-05 11:00", "staff": "지훈", "waitlistId": w1["data"]["id"]}).json()["data"]
    assert o["id"] == w1["data"]["id"] and o["offeredStaff"] == "지훈"
    # 범위 밖 시각은 거절
    r = c.post(f"{W}/offers", json={"shopId": 1, "slotAt": "2031-03-05 13:00", "staff": "민지", "waitlistId": w2["data"]["id"]})
    assert r.status_code == 400
    s = c.get(f"{W}/summary", params={"shopId": 1}).json()["data"]
    assert s["offering"] == 1 and s["waitingAll"] == 1


def test_shops_are_separate(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    assert wait(client, "환자", "010-1212-3434", staff="김의사", shop=2).status_code == 201
    assert client.get(W, params={"shopId": 1}).json()["meta"]["total"] == 0
    assert client.get(W, params={"shopId": 2}).json()["meta"]["total"] == 1
    shops = client.get("/api/v1/shops").json()["data"]
    assert [s["staffLabel"] for s in shops] == ["디자이너", "의사"]
