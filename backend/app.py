"""Flask API for observed USGS activity and retrospective risk summaries."""
from __future__ import annotations

import math
import os
import re
import sqlite3
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from typing import Any, Callable

import requests
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from dotenv import load_dotenv
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
from db import connect, initialize

USGS_QUERY_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
USGS_COUNT_URL = "https://earthquake.usgs.gov/fdsnws/event/1/count"
MODEL_DIR = Path(__file__).resolve().parent.parent / "ml_model" / "artifacts"
DATASET_DIR = Path(__file__).resolve().parent.parent / "datasets" / "managed"
app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "local-development-key-change-me")
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024
CORS(app, resources={r"/api/*": {"origins": os.environ.get("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")}})
initialize()
_HISTORY_CACHE: dict[str, Any] = {"expires": 0.0, "years": []}


def _token_serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(app.config["SECRET_KEY"], salt="seismic-auth-v1")


def _get_user() -> dict[str, Any] | None:
    if hasattr(g, "user"):
        return g.user
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        g.user = None
        return None
    try:
        payload = _token_serializer().loads(header[7:], max_age=60 * 60 * 24 * 14)
    except (BadSignature, SignatureExpired):
        g.user = None
        return None
    with connect() as connection:
        row = connection.execute("SELECT id, name, email, is_admin FROM users WHERE id = ?", (payload.get("id"),)).fetchone()
    g.user = dict(row) if row else None
    return g.user


def _required_user(admin: bool = False) -> Callable:
    def decorator(function: Callable) -> Callable:
        @wraps(function)
        def wrapped(*args: Any, **kwargs: Any):
            user = _get_user()
            if user is None:
                return jsonify(error="Sign in is required."), 401
            if admin and not user["is_admin"]:
                return jsonify(error="Administrator privileges are required."), 403
            return function(*args, **kwargs)
        return wrapped
    return decorator


def _public_user(user: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    return {"id": user["id"], "name": user["name"], "email": user["email"], "is_admin": bool(user["is_admin"])}


def _issue_token(user_id: int) -> str:
    return _token_serializer().dumps({"id": user_id})


def _audit(action: str, details: str = "", user_id: int | None = None) -> None:
    try:
        with connect() as connection:
            connection.execute("INSERT INTO system_activity(user_id, action, details) VALUES(?,?,?)", (user_id, action, details[:240]))
    except sqlite3.Error:
        app.logger.exception("Unable to write the system activity log")


def _to_iso(timestamp_ms: int | float | None) -> str | None:
    if timestamp_ms is None:
        return None
    return datetime.fromtimestamp(float(timestamp_ms) / 1000, timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_feature(feature: dict[str, Any]) -> dict[str, Any] | None:
    properties = feature.get("properties") or {}
    geometry = feature.get("geometry") or {}
    coordinates = geometry.get("coordinates") or []
    if len(coordinates) < 2 or properties.get("mag") is None:
        return None
    return {
        "id": str(feature.get("id") or properties.get("code") or ""),
        "magnitude": float(properties["mag"]),
        "place": str(properties.get("place") or "Location unavailable"),
        "time": _to_iso(properties.get("time")),
        "depth_km": float(coordinates[2]) if len(coordinates) > 2 and coordinates[2] is not None else None,
        "latitude": float(coordinates[1]),
        "longitude": float(coordinates[0]),
        "source": "USGS",
    }


def _save_events(events: list[dict[str, Any]]) -> None:
    if not events:
        return
    with connect() as connection:
        connection.executemany(
            """INSERT INTO earthquake_records(id, magnitude, place, occurred_at, depth_km, latitude, longitude, source)
            VALUES(:id, :magnitude, :place, :time, :depth_km, :latitude, :longitude, :source)
            ON CONFLICT(id) DO UPDATE SET magnitude=excluded.magnitude, place=excluded.place,
            occurred_at=excluded.occurred_at, depth_km=excluded.depth_km, latitude=excluded.latitude,
            longitude=excluded.longitude, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')""",
            events,
        )


def _fetch_geojson(params: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        response = requests.get(USGS_QUERY_URL, params={"format": "geojson", **params}, timeout=(5, 25), headers={"User-Agent": "SeismicRiskMonitor/1.0"})
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as error:
        raise RuntimeError("The USGS earthquake catalog is temporarily unavailable.") from error
    normalized = [_normalize_feature(feature) for feature in payload.get("features", [])]
    return [event for event in normalized if event is not None]


def _fetch_count(start: datetime, end: datetime) -> int:
    try:
        response = requests.get(USGS_COUNT_URL, params={"format": "text", "starttime": start.date().isoformat(), "endtime": end.date().isoformat(), "minmagnitude": 0}, timeout=(4, 10), headers={"User-Agent": "SeismicRiskMonitor/1.0"})
        response.raise_for_status()
        return int(response.text.strip())
    except (requests.RequestException, ValueError):
        return -1


def _model_for_real_data() -> tuple[Any | None, dict[str, Any] | None]:
    model_path, metadata_path = MODEL_DIR / "risk_model.joblib", MODEL_DIR / "metadata.json"
    if not model_path.exists() or not metadata_path.exists():
        return None, None
    try:
        import json
        import joblib
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        if metadata.get("illustrative_only"):
            return None, metadata
        return joblib.load(model_path), metadata
    except (OSError, ValueError, ImportError):
        return None, None


def _activity_metrics(events: list[dict[str, Any]], days: int) -> dict[str, Any]:
    magnitudes = [event["magnitude"] for event in events]
    depths = sorted(event["depth_km"] for event in events if event["depth_km"] is not None)
    count = len(events)
    max_magnitude = max(magnitudes) if magnitudes else None
    median_depth = None
    if depths:
        middle = len(depths) // 2
        median_depth = depths[middle] if len(depths) % 2 else (depths[middle - 1] + depths[middle]) / 2
    annual_rate = count / max(days / 365.25, 1 / 365.25)
    # A transparent, descriptive index only: this is not a probability or forecast.
    activity_index = min(100.0, (math.log1p(annual_rate) / math.log1p(100)) * 65 + (max(max_magnitude or 0, 0) / 10) * 35)
    if (count >= 50 and (max_magnitude or 0) >= 5) or (count >= 100 and (max_magnitude or 0) >= 4):
        category = "High"
    elif count >= 5 or (max_magnitude or 0) >= 4:
        category = "Moderate"
    else:
        category = "Low"
    return {"event_count": count, "max_magnitude": max_magnitude, "median_depth_km": median_depth, "events_per_year": round(annual_rate, 3), "activity_index": round(activity_index, 1), "risk_category": category}


@app.get("/api/health")
def health():
    return jsonify(status="ok", service="seismic-api", timestamp=datetime.now(timezone.utc).isoformat())


@app.post("/api/auth/register")
def register():
    body = request.get_json(silent=True) or {}
    name, email, password = str(body.get("name", "")).strip(), str(body.get("email", "")).strip().lower(), str(body.get("password", ""))
    if len(name) < 2 or len(name) > 100 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return jsonify(error="Enter a valid name and email address."), 400
    if len(password) < 8:
        return jsonify(error="Password must be at least 8 characters."), 400
    is_admin = bool(os.environ.get("ADMIN_EMAIL") and email == os.environ["ADMIN_EMAIL"].strip().lower() and os.environ.get("ADMIN_PASSWORD") == password)
    try:
        with connect() as connection:
            cursor = connection.execute("INSERT INTO users(name, email, password_hash, is_admin) VALUES(?,?,?,?)", (name, email, generate_password_hash(password), int(is_admin)))
            user_id = cursor.lastrowid
            if is_admin:
                connection.execute("INSERT INTO admins(user_id) VALUES(?)", (user_id,))
            user = connection.execute("SELECT id, name, email, is_admin FROM users WHERE id=?", (user_id,)).fetchone()
    except sqlite3.IntegrityError:
        return jsonify(error="An account with that email already exists."), 409
    _audit("user_registered", "Administrator account" if is_admin else "Analyst account", user["id"])
    return jsonify(token=_issue_token(user["id"]), user=_public_user(user)), 201


@app.post("/api/auth/login")
def login():
    body = request.get_json(silent=True) or {}
    email, password = str(body.get("email", "")).strip().lower(), str(body.get("password", ""))
    with connect() as connection:
        user = connection.execute("SELECT id, name, email, password_hash, is_admin FROM users WHERE email=?", (email,)).fetchone()
    if user is None or not check_password_hash(user["password_hash"], password):
        return jsonify(error="Email or password is incorrect."), 401
    _audit("user_signed_in", "Account session created", user["id"])
    return jsonify(token=_issue_token(user["id"]), user=_public_user(user))


@app.get("/api/auth/me")
@_required_user()
def current_user():
    return jsonify(user=_public_user(_get_user()))


@app.get("/api/earthquakes")
def earthquakes():
    try:
        days = int(request.args.get("days", 7))
        limit = int(request.args.get("limit", 300))
        min_magnitude = float(request.args.get("min_magnitude", 0))
    except ValueError:
        return jsonify(error="days, limit, and min_magnitude must be valid numbers."), 400
    if days < 1 or days > 365 or limit < 1 or limit > 2000 or min_magnitude < -2 or min_magnitude > 10:
        return jsonify(error="Use days 1–365, limit 1–2000, and magnitude -2–10."), 400
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=days)
    try:
        events = _fetch_geojson({"starttime": start.isoformat(), "endtime": end.isoformat(), "minmagnitude": min_magnitude, "orderby": "time", "limit": limit})
        _save_events(events)
    except RuntimeError as error:
        return jsonify(error=str(error)), 502
    events.sort(key=lambda event: event["time"] or "", reverse=True)
    return jsonify(events=events, count=len(events), queried_days=days, source="USGS", fetched_at=end.isoformat())


@app.get("/api/history")
def history():
    now = datetime.now(timezone.utc)
    if _HISTORY_CACHE["expires"] > now.timestamp():
        return jsonify(years=_HISTORY_CACHE["years"], source="USGS", updated_at=now.isoformat(), cached=True)
    years = []
    requests_by_year = []
    for year in range(now.year - 9, now.year + 1):
        start, end = datetime(year, 1, 1, tzinfo=timezone.utc), min(datetime(year + 1, 1, 1, tzinfo=timezone.utc), now)
        if start >= now:
            continue
        requests_by_year.append((year, start, end))
    def fetch_year(item: tuple[int, datetime, datetime]) -> dict[str, Any]:
        year, start, end = item
        count = _fetch_count(start, end)
        max_magnitude = None
        try:
            results = _fetch_geojson({"starttime": start.isoformat(), "endtime": end.isoformat(), "minmagnitude": 0, "orderby": "magnitude", "limit": 1})
            if results:
                max_magnitude = results[0]["magnitude"]
        except RuntimeError:
            pass
        return {"year": year, "event_count": count, "max_magnitude": max_magnitude}
    with ThreadPoolExecutor(max_workers=5) as executor:
        summaries = list(executor.map(fetch_year, requests_by_year))
    for summary in summaries:
        count, max_magnitude, year = summary["event_count"], summary["max_magnitude"], summary["year"]
        if count >= 0:
            years.append({"year": year, "event_count": count, "max_magnitude": max_magnitude})
    if not years:
        with connect() as connection:
            rows = connection.execute("SELECT substr(occurred_at,1,4) AS year, count(*) AS event_count, max(magnitude) AS max_magnitude FROM earthquake_records GROUP BY year ORDER BY year").fetchall()
        years = [{"year": int(row["year"]), "event_count": row["event_count"], "max_magnitude": row["max_magnitude"]} for row in rows]
    _HISTORY_CACHE.update(expires=now.timestamp() + 21600, years=years)
    return jsonify(years=years, source="USGS", updated_at=now.isoformat())


@app.post("/api/risk/assess")
def assess_risk():
    body = request.get_json(silent=True) or {}
    try:
        latitude, longitude = float(body.get("latitude")), float(body.get("longitude"))
        radius_km, days = float(body.get("radius_km", 100)), int(body.get("days", 3650))
    except (TypeError, ValueError):
        return jsonify(error="Provide numeric latitude, longitude, radius_km, and days."), 400
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180 and 10 <= radius_km <= 500 and 30 <= days <= 36500):
        return jsonify(error="Coordinates, radius (10–500 km), or period (30–36500 days) are outside supported ranges."), 400
    end = datetime.now(timezone.utc)
    try:
        events = _fetch_geojson({"latitude": latitude, "longitude": longitude, "maxradiuskm": radius_km, "starttime": (end - timedelta(days=days)).isoformat(), "endtime": end.isoformat(), "minmagnitude": 0, "orderby": "time", "limit": 20000})
        _save_events(events)
    except RuntimeError as error:
        return jsonify(error=str(error)), 502
    metrics = _activity_metrics(events, days)
    model, metadata = _model_for_real_data()
    method = "historical_activity_rules"
    confidence = None
    if model is not None:
        features = [[metrics["event_count"], metrics["events_per_year"], metrics["max_magnitude"] or 0, metrics["median_depth_km"] or 0]]
        metrics["risk_category"] = str(model.predict(features)[0]).title()
        method = "random_forest_historical_activity_classifier"
        if hasattr(model, "predict_proba"):
            confidence = round(float(max(model.predict_proba(features)[0])), 3)
    user = _get_user()
    with connect() as connection:
        cursor = connection.execute("""INSERT INTO risk_assessments(user_id, latitude, longitude, radius_km, observation_days, risk_category, activity_index, event_count, max_magnitude, median_depth_km, method) VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (user["id"] if user else None, latitude, longitude, radius_km, days, metrics["risk_category"], metrics["activity_index"], metrics["event_count"], metrics["max_magnitude"], metrics["median_depth_km"], method))
        assessment_id = cursor.lastrowid
    _audit("risk_assessment_created", f"{metrics['risk_category']} historical activity · {metrics['event_count']} events", user["id"] if user else None)
    return jsonify(id=assessment_id, latitude=latitude, longitude=longitude, radius_km=radius_km, observation_days=days, **metrics, method=method, model_confidence=confidence, model_metrics=(metadata or {}).get("evaluation", {}) if model is not None else {}, method_note="Retrospective activity category based on events recorded in the selected area and time window. It is not a probability or forecast; no future earthquake timing, location, or magnitude is predicted.", data_source="USGS FDSN Event Web Service", analyzed_at=end.isoformat())


@app.get("/api/alerts")
def get_alerts():
    user = _get_user()
    owner = user["id"] if user else None
    with connect() as connection:
        rows = connection.execute("SELECT id, min_magnitude, location_query, is_active, created_at FROM notifications WHERE user_id IS ? AND is_active=1 ORDER BY created_at DESC", (owner,)).fetchall()
    return jsonify(alerts=[dict(row) for row in rows])


@app.post("/api/alerts")
def create_alert():
    body = request.get_json(silent=True) or {}
    try:
        magnitude = float(body.get("min_magnitude"))
    except (TypeError, ValueError):
        return jsonify(error="Enter a numeric magnitude threshold."), 400
    location = str(body.get("location_query") or "").strip() or None
    if not 0 <= magnitude <= 10 or (location and len(location) > 120):
        return jsonify(error="Magnitude must be between 0 and 10; location text is limited to 120 characters."), 400
    user = _get_user()
    with connect() as connection:
        cursor = connection.execute("INSERT INTO notifications(user_id, min_magnitude, location_query) VALUES(?,?,?)", (user["id"] if user else None, magnitude, location))
        row = connection.execute("SELECT id, min_magnitude, location_query, is_active, created_at FROM notifications WHERE id=?", (cursor.lastrowid,)).fetchone()
    _audit("notification_rule_created", f"Magnitude {magnitude:g}+ {location or 'worldwide'}", user["id"] if user else None)
    return jsonify(alert=dict(row)), 201


@app.delete("/api/alerts/<int:alert_id>")
def delete_alert(alert_id: int):
    user = _get_user()
    owner = user["id"] if user else None
    with connect() as connection:
        cursor = connection.execute("DELETE FROM notifications WHERE id=? AND user_id IS ?", (alert_id, owner))
    if cursor.rowcount == 0:
        return jsonify(error="Notification rule not found."), 404
    _audit("notification_rule_deleted", f"Rule {alert_id} deleted", user["id"] if user else None)
    return jsonify(deleted=True)


@app.get("/api/admin/summary")
@_required_user(admin=True)
def admin_summary():
    with connect() as connection:
        users = connection.execute("SELECT id, name, email, is_admin, created_at FROM users ORDER BY created_at DESC LIMIT 100").fetchall()
        records = connection.execute("SELECT id, magnitude, place, occurred_at AS time, depth_km, latitude, longitude, source FROM earthquake_records ORDER BY occurred_at DESC LIMIT 12").fetchall()
        activity = connection.execute("SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name FROM system_activity a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 30").fetchall()
        user_count = connection.execute("SELECT count(*) FROM users").fetchone()[0]
        record_count = connection.execute("SELECT count(*) FROM earthquake_records").fetchone()[0]
    try:
        response = requests.get(USGS_COUNT_URL, params={"format": "text", "starttime": (datetime.now(timezone.utc) - timedelta(days=1)).date().isoformat(), "minmagnitude": 0}, timeout=(3, 5))
        response.raise_for_status()
        usgs_available = response.ok
    except requests.RequestException:
        usgs_available = False
    return jsonify(users=[_public_user(row) for row in users], records=[dict(row) for row in records], activity=[dict(row) for row in activity], status={"user_count": user_count, "record_count": record_count, "usgs_api_available": usgs_available})


@app.delete("/api/admin/users/<int:user_id>")
@_required_user(admin=True)
def delete_user(user_id: int):
    actor = _get_user()
    with connect() as connection:
        target = connection.execute("SELECT is_admin FROM users WHERE id=?", (user_id,)).fetchone()
        if target is None:
            return jsonify(error="User account not found."), 404
        if target["is_admin"] or user_id == actor["id"]:
            return jsonify(error="Administrator accounts and your current account cannot be removed here."), 400
        connection.execute("DELETE FROM users WHERE id=?", (user_id,))
    _audit("user_account_deleted", f"User {user_id} removed by administrator", actor["id"])
    return jsonify(deleted=True)


@app.get("/api/admin/datasets")
@_required_user(admin=True)
def list_datasets():
    DATASET_DIR.mkdir(parents=True, exist_ok=True)
    files = [{"name": path.name, "size_bytes": path.stat().st_size, "updated_at": datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat()} for path in sorted(DATASET_DIR.glob("*.csv")) if path.is_file()]
    return jsonify(datasets=files)


@app.post("/api/admin/datasets")
@_required_user(admin=True)
def upload_dataset():
    file = request.files.get("file")
    if file is None or not file.filename:
        return jsonify(error="Choose a CSV file to upload."), 400
    filename = secure_filename(file.filename)
    if not filename.lower().endswith(".csv"):
        return jsonify(error="Only CSV datasets are accepted."), 400
    try:
        reader = csv.DictReader(line.decode("utf-8-sig") for line in file.stream)
        required = {"latitude", "longitude", "event_count", "observation_days", "max_magnitude", "median_depth_km"}
        columns = set(reader.fieldnames or [])
        if not required.issubset(columns):
            return jsonify(error=f"CSV must include: {', '.join(sorted(required))}."), 400
        if next(reader, None) is None:
            return jsonify(error="The CSV must contain at least one data row."), 400
    except (UnicodeDecodeError, csv.Error):
        return jsonify(error="The uploaded file is not a readable UTF-8 CSV."), 400
    DATASET_DIR.mkdir(parents=True, exist_ok=True)
    destination = DATASET_DIR / filename
    file.stream.seek(0)
    file.save(destination)
    actor = _get_user()
    _audit("dataset_uploaded", f"Uploaded {filename}", actor["id"])
    return jsonify(dataset={"name": filename, "size_bytes": destination.stat().st_size}), 201


@app.delete("/api/admin/datasets/<path:filename>")
@_required_user(admin=True)
def delete_dataset(filename: str):
    safe_name = secure_filename(filename)
    target = (DATASET_DIR / safe_name).resolve()
    if not safe_name or target.parent != DATASET_DIR.resolve() or not target.is_file():
        return jsonify(error="Managed dataset not found."), 404
    target.unlink()
    actor = _get_user()
    _audit("dataset_deleted", f"Deleted {safe_name}", actor["id"])
    return jsonify(deleted=True)


@app.get("/api/admin/records")
@_required_user(admin=True)
def admin_records():
    with connect() as connection:
        records = connection.execute("SELECT id, magnitude, place, occurred_at, depth_km, latitude, longitude, source FROM earthquake_records ORDER BY occurred_at DESC LIMIT 500").fetchall()
    return jsonify(records=[dict(row) for row in records])


@app.delete("/api/admin/records/<event_id>")
@_required_user(admin=True)
def delete_record(event_id: str):
    with connect() as connection:
        cursor = connection.execute("DELETE FROM earthquake_records WHERE id=?", (event_id,))
    if cursor.rowcount == 0:
        return jsonify(error="Earthquake record not found."), 404
    _audit("earthquake_record_deleted", f"Record {event_id} removed by administrator", _get_user()["id"])
    return jsonify(deleted=True)


@app.get("/api/admin/model")
@_required_user(admin=True)
def model_status():
    model, metadata = _model_for_real_data()
    return jsonify(available=model is not None, metadata=metadata)


@app.errorhandler(404)
def not_found(_error):
    return jsonify(error="API route not found."), 404


@app.errorhandler(413)
def request_too_large(_error):
    return jsonify(error="Uploaded file is larger than the 10 MB limit."), 413


if __name__ == "__main__":
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "5000")), debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
