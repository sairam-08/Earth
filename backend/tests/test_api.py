"""Fast unit tests; live USGS calls are mocked or avoided."""
from __future__ import annotations

import sys
from io import BytesIO
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", tmp_path / "test.sqlite3")
    import app as application
    db.initialize()
    application.app.config.update(TESTING=True, SECRET_KEY="test-secret")
    application._HISTORY_CACHE.update(expires=0, years=[])
    with application.app.test_client() as test_client:
        yield test_client


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json["status"] == "ok"


def test_rejects_invalid_assessment_coordinates(client):
    response = client.post("/api/risk/assess", json={"latitude": 120, "longitude": 0})
    assert response.status_code == 400
    assert "Coordinates" in response.json["error"]


def test_register_login_and_private_alerts(client):
    registered = client.post("/api/auth/register", json={"name": "Test Analyst", "email": "analyst@example.test", "password": "long-test-password"})
    assert registered.status_code == 201
    token = registered.json["token"]
    headers = {"Authorization": f"Bearer {token}"}
    alert = client.post("/api/alerts", json={"min_magnitude": 4.5, "location_query": "Chile"}, headers=headers)
    assert alert.status_code == 201
    assert alert.json["alert"]["location_query"] == "Chile"
    assert client.get("/api/alerts", headers=headers).json["alerts"][0]["min_magnitude"] == 4.5
    assert client.get("/api/alerts").json["alerts"] == []


def test_duplicate_account_rejected(client):
    account = {"name": "Test Analyst", "email": "same@example.test", "password": "long-test-password"}
    assert client.post("/api/auth/register", json=account).status_code == 201
    assert client.post("/api/auth/register", json=account).status_code == 409


def test_admin_can_manage_users_and_regional_csv(client, monkeypatch, tmp_path):
    monkeypatch.setenv("ADMIN_EMAIL", "admin@example.test")
    monkeypatch.setenv("ADMIN_PASSWORD", "admin-test-password")
    admin = client.post("/api/auth/register", json={"name": "Site Admin", "email": "admin@example.test", "password": "admin-test-password"})
    analyst = client.post("/api/auth/register", json={"name": "Analyst", "email": "user@example.test", "password": "analyst-test-password"})
    assert admin.status_code == analyst.status_code == 201
    assert admin.json["user"]["is_admin"] is True
    headers = {"Authorization": f"Bearer {admin.json['token']}"}

    content = b"latitude,longitude,event_count,observation_days,max_magnitude,median_depth_km,source\n1,2,4,365,3.2,12,USGS\n"
    upload = client.post("/api/admin/datasets", data={"file": (BytesIO(content), "regions.csv")}, headers=headers, content_type="multipart/form-data")
    assert upload.status_code == 201
    assert client.get("/api/admin/datasets", headers=headers).json["datasets"][0]["name"] == "regions.csv"
    assert client.delete("/api/admin/datasets/regions.csv", headers=headers).status_code == 200

    analyst_id = analyst.json["user"]["id"]
    assert client.delete(f"/api/admin/users/{analyst_id}", headers=headers).json["deleted"] is True
    assert client.delete(f"/api/admin/users/{admin.json['user']['id']}", headers=headers).status_code == 400
