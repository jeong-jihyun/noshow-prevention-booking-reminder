"""9단계: 업종 프리셋·매장 추가/설정, 현장 순번(1초 등록·중복 방지·단골 이름·호출 기록·셀프 등록)."""
import pytest
from tests.test_appointments import URL, client, new  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")
Q = "/api/v1/queue"


def test_create_shop_with_preset_and_patch(client):
    r = client.post("/api/v1/shops", json={"name": "역삼 국밥", "industry": "restaurant"})
    assert r.status_code == 201, r.text
    s = r.json()["data"]
    assert (s["serviceLabel"], s["queueEnabled"], s["partyEnabled"], s["staff"]) == ("좌석", True, True, [])
    assert client.post("/api/v1/shops", json={"name": "", "industry": "x"}).json()["error"]["fieldErrors"].keys() == {"name", "industry"}
    p = client.patch(f"/api/v1/shops/{s['id']}", json={"name": " 역삼 국밥집 ", "services": ["홀", " 홀", "", "테라스"], "remindHoursBefore": [2, 24, 2]}).json()["data"]
    assert p["name"] == "역삼 국밥집" and p["services"] == ["홀", "테라스"] and p["remindHoursBefore"] == [24, 2]
    bad = client.patch(f"/api/v1/shops/{s['id']}", json={"template": "안녕", "offerValidMinutes": 1, "apptEnabled": False, "queueEnabled": False})
    assert bad.status_code == 400 and set(bad.json()["error"]["fieldErrors"]) == {"template", "offerValidMinutes", "queueEnabled"}
    assert len(client.get("/api/v1/shops/presets/all").json()["data"]) == 6


def test_queue_fast_register_dedupe_and_flow(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 09:00")
    assert client.post(Q, json={"shopId": 1, "phone": "01012345678", "consent": True}).json()["error"]["code"] == "QUEUE_OFF"
    client.patch("/api/v1/shops/1", json={"queueEnabled": True})
    new(client, customerName="홍길동", phone="010-1234-5678")                     # 단골 이력
    assert client.post(Q, json={"shopId": 1, "phone": "01012345678"}).json()["error"]["fieldErrors"].keys() == {"consent"}
    a = client.post(Q, json={"shopId": 1, "phone": "01012345678", "consent": True}).json()
    assert a["data"]["number"] == 1 and a["data"]["name"] == "홍길동" and a["data"]["ahead"] == 0
    b = client.post(Q, json={"shopId": 1, "phone": "010-9999-8888", "consent": True}).json()["data"]
    assert b["number"] == 2 and b["label"] == "손님 8888" and b["ahead"] == 1
    again = client.post(Q, json={"shopId": 1, "phone": "010 1234 5678", "consent": True}).json()
    assert again["meta"]["existing"] is True and again["data"]["number"] == 1     # 같은 날 같은 번호는 그대로
    assert client.post(f"{Q}/{a['data']['id']}/call").json()["data"]["status"] == "called"
    log = client.get("/api/v1/notifications", params={"shopId": 1, "kind": "queue"}).json()["data"]
    assert "1번" in log[0]["text"]
    assert client.post(f"{Q}/{a['data']['id']}/seat").json()["data"]["status"] == "seated"
    assert client.post(f"{Q}/{a['data']['id']}/noshow").status_code == 409
    lst = client.get(Q, params={"shopId": 1}).json()
    assert lst["meta"]["counts"]["seated"] == 1 and lst["meta"]["counts"]["waiting"] == 1
    monkeypatch.setenv("FAKE_NOW", "2031-03-06 09:00")                          # 다음 날은 1번부터
    assert client.post(Q, json={"shopId": 1, "phone": "01055556666", "consent": True}).json()["data"]["number"] == 1


def test_self_register_kiosk_and_ticket(client, monkeypatch):
    monkeypatch.setenv("FAKE_NOW", "2031-03-05 09:00")
    info = client.get("/api/v1/public/shops/2/queue").json()["data"]
    assert info["queueEnabled"] is True and info["waiting"] == 0
    r = client.post("/api/v1/public/shops/2/queue", json={"phone": "01077778888", "consent": True, "via": "kiosk"}).json()["data"]
    assert r["number"] == 1 and r["source"] == "kiosk" and "phoneMasked" not in r
    t = client.get(f"/api/v1/public/queue/{r['token']}").json()["data"]
    assert t["last4"] == "8888" and t["status"] == "waiting" and "name" not in t
    assert client.post(f"/api/v1/public/queue/{r['token']}/cancel").json()["data"]["status"] == "cancelled"
    assert client.get("/api/v1/public/queue/nope").status_code == 404
