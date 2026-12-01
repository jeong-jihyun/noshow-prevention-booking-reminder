from fastapi.testclient import TestClient
from server.app import app


def test_health():
    r = TestClient(app).get("/api/v1/health")
    assert r.status_code == 200
    d = r.json()["data"]
    assert d["status"] == "ok" and d["core"]["slotFormat"] == "%Y-%m-%d %H:%M"
