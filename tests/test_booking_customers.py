"""9단계 보완: 업종 바꾸면 기본값 통째 교체, 매장별 고객 DB·자동완성, 손님 예약 신청(매장 확정), 전화번호만으로 들어가기."""
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")


def test_industry_change_replaces_items(client):
    s = client.patch("/api/v1/shops/1", json={"industry": "restaurant"}).json()["data"]
    assert (s["industry"], s["serviceLabel"], s["services"], s["staff"], s["queueEnabled"], s["partyEnabled"]) == ("restaurant", "좌석", ["홀", "룸"], [], True, True)
    assert (s["openTime"], s["closeTime"]) == ("11:00", "21:00")
    b = client.patch("/api/v1/shops/1", json={"industry": "bank", "staff": ["A창구"]}).json()["data"]
    assert b["serviceLabel"] == "업무" and b["staff"] == ["A창구"]                 # 같은 요청의 직접 값은 덮어씀
    client.patch("/api/v1/shops/1", json={"serviceLabel": "용무"})
    assert client.post("/api/v1/shops/1/apply-preset").json()["data"]["serviceLabel"] == "업무"
    assert client.patch("/api/v1/shops/1", json={"openTime": "20:00", "closeTime": "09:00"}).status_code == 400


def test_customer_db_per_shop_and_search(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    new(client, customerName="홍길동", phone="010-1234-5678")
    new(client, customerName="홍길동", phone="010-1234-5678", shopId=2, staff="김의사", service="내과")
    client.patch("/api/v1/shops/1", json={"queueEnabled": True})
    client.post("/api/v1/queue", json={"shopId": 1, "phone": "01077776666", "consent": True})
    s1 = client.get("/api/v1/customers/search", params={"shopId": 1, "q": "5678"}).json()["data"]
    assert len(s1) == 1 and s1[0]["phone"] == "010-1234-5678" and s1[0]["name"] == "홍길동"
    assert client.get("/api/v1/customers/search", params={"shopId": 1, "q": "홍"}).json()["data"][0]["key"] == "01012345678"
    assert client.get("/api/v1/customers/search", params={"shopId": 1, "q": "56"}).json()["data"] == []   # 숫자는 3자리부터
    book = client.get("/api/v1/customers", params={"shopId": 1}).json()
    assert book["meta"]["total"] == 2 and {c["queues"] for c in book["data"]} == {0, 1}                  # 순번 손님도 명부에
    assert client.get("/api/v1/customers", params={"shopId": 2}).json()["meta"]["total"] == 1             # 매장별로 따로
    m = client.patch("/api/v1/customers/01012345678", params={"shopId": 1}, json={"memo": "창가 자리 선호"}).json()["data"]
    assert m["memo"] == "창가 자리 선호"


def test_visitor_request_booking_and_enter(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-04 09:00")
    lst = client.get("/api/v1/public/shops").json()["data"]
    assert {s["id"] for s in lst} == {1, 2} and "phone" not in str(lst)
    sl = client.get("/api/v1/public/shops/1/slots", params={"date": "2031-03-05"}).json()["data"]
    assert sl[0]["time"] == "10:00" and all(x["available"] for x in sl)
    body = {"customerName": "김손님", "phone": "010-2222-3333", "date": "2031-03-05", "time": "10:00", "service": "커트", "consent": True}
    r = client.post("/api/v1/public/shops/1/appointments", json=body)
    assert r.status_code == 201, r.text
    a = r.json()["data"]
    assert a["status"] == "booked" and a["staff"] == "민지" and a["checkinToken"]                    # 빈 담당 자동 배정
    assert client.post("/api/v1/public/shops/1/appointments", json=body).json()["error"]["code"] == "ALREADY_BOOKED"
    r2 = client.post("/api/v1/public/shops/1/appointments", json=body | {"phone": "010-4444-5555"}).json()["data"]
    assert r2["staff"] == "지훈"
    full = client.get("/api/v1/public/shops/1/slots", params={"date": "2031-03-05"}).json()["data"][0]
    assert full["available"] is False
    assert client.post("/api/v1/public/shops/1/appointments", json=body | {"phone": "010-6666-7777"}).json()["error"]["code"] == "SLOT_ALREADY_BOOKED"
    assert client.post("/api/v1/public/shops/1/appointments", json=body | {"time": "10:07"}).json()["error"]["fieldErrors"]["time"]
    st = client.get(f"/api/v1/appointments/{a['id']}").json()["data"]
    assert st["source"] == "visitor"
    tok = client.post("/api/v1/public/enter", json={"phone": "01022223333"}).json()["data"]["token"]
    me = client.get("/api/v1/visitor/me", headers={"X-Visitor-Token": tok}).json()["data"]
    assert me["upcoming"][0]["id"] == a["id"] and "queues" in me
    assert me["upcoming"][0]["requested"] is True and me["upcoming"][0]["canConfirm"] is False
    h = {"X-Visitor-Token": tok}
    assert client.post(f"/api/v1/visitor/me/appointments/{a['id']}/confirm", headers=h).json()["error"]["code"] == "STORE_CONFIRM_REQUIRED"
    assert client.post(f"/api/v1/appointments/{a['id']}/confirm").json()["data"]["status"] == "confirmed"   # 매장이 확정
    assert client.get("/api/v1/customers/search", params={"shopId": 1, "q": "3333"}).json()["data"][0]["name"] == "김손님"
