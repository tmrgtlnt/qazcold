"""Проверки сервера и модуля анализа. Запуск из корня: python -m pytest tests -q"""
import importlib, math, os, sys, tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "tools")]
os.environ.update(QAZCOLD_DB=str(Path(tempfile.mkdtemp()) / "t.db"), QAZCOLD_DEVICE_KEY="k1")
os.environ.pop("DATABASE_URL", None)
import main  # noqa: E402
from analytics import analyse  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from model import simulate  # noqa: E402

H = {"X-QazCold-Request": "1"}
DK = {"X-Device-Key": "k1"}
PW = {"admin": "admin12345", "dispatcher": "dispatcher123", "observer": "observer123"}
EQ = dict(store_id=1, name="Витрина", type="refrigerator", min_temp=2, max_temp=6, device_id="ESP-T", sensor_id="AM2301-T")


@pytest.fixture(scope="module", autouse=True)
def app():
    with TestClient(main.app) as c:
        yield c


def client(role=None):
    c = TestClient(main.app, headers=H)
    if role:
        assert c.post("/api/login", json={"username": role, "password": PW[role]}).status_code == 200
    return c


def test_dashboard_requires_login():
    assert client().get("/api/dashboard").status_code == 401


def test_wrong_password():
    assert client().post("/api/login", json={"username": "admin", "password": "x"}).status_code == 401


def test_password_is_hashed():
    with main.db() as con:
        h = con.execute("SELECT password_hash AS h FROM users WHERE id=1").fetchone()["h"]
    assert "admin12345" not in h and len(h.split("$")[1]) == 64


def test_csrf_header_required():
    c = client("admin"); c.headers.pop("X-QazCold-Request")
    assert c.post("/api/stores", json={}).status_code == 403


@pytest.mark.parametrize("role,code", [("admin", 200), ("dispatcher", 403), ("observer", 403)])
def test_only_admin_lists_users(role, code):
    assert client(role).get("/api/users").status_code == code


@pytest.mark.parametrize("role,code", [("admin", 200), ("dispatcher", 200), ("observer", 403)])
def test_threshold_rights(role, code):
    assert client(role).patch("/api/equipment/2/thresholds", json={"min_temp": 2, "max_temp": 6}).status_code == code


def test_min_must_be_below_max():
    assert client("admin").patch("/api/equipment/2/thresholds", json={"min_temp": 6, "max_temp": 2}).status_code == 400


def test_store_outside_kazakhstan_rejected():
    s = dict(name="A", city="Алматы", address="B", lat=10, lng=10)
    assert client("admin").post("/api/stores", json=s).status_code == 400


def test_delete_store_cascades():
    c = client("admin")
    sid = c.post("/api/stores", json=dict(name="A", city="Алматы", address="B", lat=43, lng=77)).json()["id"]
    eid = c.post("/api/equipment", json={**EQ, "store_id": sid, "device_id": "ESP-DEL"}).json()["id"]
    assert c.delete(f"/api/stores/{sid}").status_code == 200
    assert c.get(f"/api/equipment/{eid}/history").status_code == 404


def test_last_admin_protected():
    assert client("admin").delete("/api/users/1").status_code == 400


@pytest.mark.parametrize("t,st", [(4, "NORMAL"), (6, "NORMAL"), (6.1, "WARNING"), (9, "CRITICAL"), (1.9, "WARNING"), (-1, "CRITICAL"), (None, "OFFLINE")])
def test_status_rule(t, st):
    assert main.compute_status(dict(status="NORMAL", temperature=t, min_temp=2, max_temp=6, critical_margin=3)) == st


def test_telemetry_flow():
    c = client("admin")
    eid = c.post("/api/equipment", json=EQ).json()["id"]
    d = TestClient(main.app)
    assert d.post("/api/telemetry", json={"device_id": "ESP-T", "temperature": 4}).status_code == 401
    assert d.post("/api/telemetry", headers=DK, json={"device_id": "NOPE", "temperature": 4}).status_code == 404
    assert d.post("/api/telemetry", headers=DK, json={"device_id": "ESP-T", "temperature": 200}).status_code == 400
    assert d.post("/api/telemetry", headers=DK, json={"device_id": "ESP-T", "temperature": 7}).json()["status"] == "WARNING"
    assert d.post("/api/telemetry", headers=DK, json={"device_id": "ESP-T", "temperature": None}).json()["status"] == "SENSOR_ERROR"
    assert len(c.get(f"/api/equipment/{eid}/history?hours=6").json()) == 2


def test_silent_device_goes_offline():
    c, d = client("admin"), TestClient(main.app)
    eid = c.post("/api/equipment", json={**EQ, "device_id": "ESP-OLD"}).json()["id"]
    old = (datetime.now(timezone.utc) - timedelta(minutes=11)).isoformat()
    d.post("/api/telemetry", headers=DK, json={"device_id": "ESP-OLD", "temperature": 4, "timestamp": old})
    e = next(x for x in c.get("/api/dashboard").json()["equipment"] if x["id"] == eid)
    assert e["status"] == "OFFLINE"


def test_analysis_without_data():
    assert client("observer").get("/api/equipment/1/analysis").json()["state"] == "NO_DATA"


def test_analysis_normal_run():
    x, _, _ = simulate(10003)
    assert analyse([(i * 60, v) for i, v in enumerate(x[:2880])], 2, 6)["state"] == "OK"


def test_analysis_detects_leak_and_stuck():
    x, _, on = simulate(10001, "leak", onset_h=40)
    states = {analyse([(i * 60, v) for i, v in enumerate(x[:m])], 2, 6)["state"] for m in range(on, len(x), 60)}
    assert states & {"COOLING_WEAK", "FORECAST"}
    # ответ не зависит от минуты запроса: незавершённый интервал не учитывается
    assert len({str(analyse([(i * 60, v) for i, v in enumerate(x[:m])], 2, 6)) for m in range(3000, 3005)}) == 1
    x, _, on = simulate(10001, "stuck", onset_h=40)
    assert analyse([(i * 60, v) for i, v in enumerate(x[:on + 70])], 2, 6)["state"] == "SENSOR_STUCK"
