"""예약 API 시험 (TC-01 등). TEST_DATABASE_URL 이 있을 때만 실제 PostgreSQL 로 돈다."""
import os, pathlib
import pytest
from fastapi.testclient import TestClient

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL 없음")


@pytest.fixture()
def client(monkeypatch):
    import psycopg
    monkeypatch.setenv("DATABASE_URL", URL)
    from server import db
    db._good_dsn = None
    with psycopg.connect(URL, autocommit=True) as c:
        c.execute("drop table if exists customers, queue, replies, visitor_sessions, visitor_attempts, send_log, sent, waitlist, settings, appts, shops cascade")
        for f in sorted(pathlib.Path("server/sql").glob("*.sql")):
            c.execute(f.read_text(encoding="utf-8"))
    from server.app import app
    return TestClient(app)


def checkin(c, appt, now, monkeypatch, shop=None):
    """QR 방문 확인 (방문완료는 QR로만). now 는 'YYYY-MM-DD HH:MM'"""
    monkeypatch.setenv("FAKE_NOW", now)
    return c.post("/api/v1/checkin", json={"code": f"https://x.vercel.app/#ticket/{appt['checkinToken']}", "shopId": shop})


def new(c, **kw):
    b = {"customerName": "홍길동", "phone": "01012345678", "slotAt": "2031-03-05 10:00", "note": "", "staff": "민지", "service": "커트", "consent": True} | kw
    return c.post("/api/v1/appointments", json=b)


def test_create_get_and_mask(client):
    r = new(client)
    assert r.status_code == 201, r.text
    d = r.json()["data"]
    assert d["status"] == "booked" and d["phone"] == "010-1234-5678" and d["phoneMasked"] == "010-****-5678"
    g = client.get(f"/api/v1/appointments/{d['id']}").json()["data"]
    assert g["customerName"] == "홍길동" and g["reminders"] == []


def test_tc01_same_slot_blocked(client):
    assert new(client).status_code == 201
    r = new(client, customerName="김영희", phone="010-2222-3333")
    assert r.status_code == 409 and r.json()["error"]["code"] == "SLOT_ALREADY_BOOKED"


def test_validation_messages(client):
    r = new(client, customerName=" ", phone="02-123", slotAt="내일")
    e = r.json()["error"]
    assert r.status_code == 400 and set(e["fieldErrors"]) == {"customerName", "phone", "slotAt"}


def test_list_filters_and_search(client):
    new(client); new(client, slotAt="2031-03-06 11:00", customerName="김영희", phone="010-2222-3333")
    j = client.get("/api/v1/appointments", params={"dateFrom": "2031-03-06", "dateTo": "2031-03-06"}).json()
    assert j["meta"]["total"] == 1 and j["data"][0]["customerName"] == "김영희"
    assert client.get("/api/v1/appointments", params={"q": "2222"}).json()["meta"]["total"] == 1
    assert client.get("/api/v1/appointments", params={"status": "booked"}).json()["meta"]["total"] == 2
    assert client.get("/api/v1/appointments", params={"status": "zzz"}).status_code == 400


def test_patch_and_slot_conflict(client):
    a = new(client).json()["data"]; b = new(client, slotAt="2031-03-05 11:00").json()["data"]
    r = client.patch(f"/api/v1/appointments/{b['id']}", json={"slotAt": a["slotAt"]})
    assert r.status_code == 409
    r = client.patch(f"/api/v1/appointments/{b['id']}", json={"slotAt": "2031-03-05 12:00", "note": "염색"})
    assert r.status_code == 200 and r.json()["data"]["note"] == "염색"
    assert client.get("/api/v1/appointments/9999").status_code == 404


def test_cancelled_slot_reusable(client):
    """취소된 예약의 시간은 다시 예약 가능 (one_per_slot 은 활성 상태만)."""
    import psycopg
    a = new(client).json()["data"]
    with psycopg.connect(URL, autocommit=True) as c:
        c.execute("update appts set status='cancelled' where id=%s", (a["id"],))
    assert new(client, customerName="김영희", phone="010-2222-3333").status_code == 201


def test_staff_rules(client):
    """5단계 보완: 담당자별 1건. 같은 시각이라도 다른 디자이너면 예약 가능, 담당자 매장은 담당자 필수."""
    assert new(client).status_code == 201
    assert new(client, staff="지훈", phone="010-2222-3333").status_code == 201
    assert new(client, staff="민지", phone="010-4444-5555").status_code == 409
    r = new(client, staff="", phone="010-6666-7777", slotAt="2031-03-05 11:00")
    assert r.status_code == 400 and "staff" in r.json()["error"]["fieldErrors"]
    assert new(client, staff="없는사람", slotAt="2031-03-05 12:00").status_code == 400
    # 담당자 없는 매장(2번은 의사 있음 → 3번 매장 만들어 시험)
    import psycopg
    with psycopg.connect(URL, autocommit=True) as c:
        c.execute("insert into shops(id,name,industry) overriding system value values (3,'1인 네일','etc')")
    assert new(client, shopId=3, staff="", service="").status_code == 201
    assert new(client, shopId=3, staff="", service="", phone="010-8888-9999").status_code == 409
    # 매장별로 목록이 나뉜다
    assert client.get("/api/v1/appointments", params={"shopId": 3}).json()["meta"]["total"] == 1
