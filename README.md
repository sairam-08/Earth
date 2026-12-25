# Seismic — Earthquake Risk Assessment & Monitoring

A responsive React and Flask application for monitoring **recorded** global earthquake activity from the USGS, exploring historical catalog summaries, and assessing retrospective seismic activity around selected coordinates.

> **Safety and scientific scope:** This project does not predict earthquakes. It cannot predict an earthquake's time, location, or magnitude, and its activity categories are not probabilities, forecasts, or advance warnings. It is an educational monitoring and historical analysis tool, not an emergency service or a substitute for official guidance.

## Project layout

```text
earthquake-ai/
├── backend/
│   ├── app.py                  # Flask API, USGS integration, auth and CRUD
│   ├── db.py                   # SQLite connection helpers
│   ├── schema.sql              # Users, admin, event, assessment, alert, audit tables
│   └── tests/test_api.py       # API unit tests (no live feed needed)
├── frontend/
│   ├── src/App.jsx             # Responsive monitoring dashboard and views
│   ├── src/AdminPanel.jsx      # Protected account/dataset/activity management
│   ├── src/styles.css          # Dark navy responsive UI
│   ├── src/admin.css           # Responsive admin views
│   ├── src/risk.css            # Risk and model-metric details
│   ├── src/main.jsx
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── ml_model/
│   └── train_model.py          # Cleaning, EDA summary, train/test and evaluation
├── datasets/
│   └── sample_region_activity.csv  # Synthetic examples; never served as real data
├── database/                   # SQLite database created on first backend start
├── .env.example
├── requirements.txt
└── README.md
```

## Requirements

- Python 3.10 or newer
- Node.js 18 or newer with npm
- Internet access for live USGS catalog queries and map tiles

## Run in VS Code (Windows PowerShell)

Open two integrated terminals at the project root.

### 1. Configure and start the Flask API

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env`: replace `SECRET_KEY` with a long random secret. To enable an administrator account, set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD`. Register through the app using **both** exact values to create that admin user; regular registrations do not receive admin access. Do not commit `.env`.

Then run:

```powershell
Set-Location backend
..\.venv\Scripts\python.exe app.py
```

The API starts at `http://127.0.0.1:5000`; SQLite tables are initialized automatically in `database/seismic.sqlite3`.

### 2. Start the React frontend

In the second terminal, from the project root:

```powershell
Set-Location frontend
npm install
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). The frontend calls `http://127.0.0.1:5000/api` by default. Set `VITE_API_URL` if the backend runs elsewhere, then restart Vite.

### 3. Train and evaluate the example model (optional)

From the project root, after installing Python requirements:

```powershell
.\.venv\Scripts\python.exe ml_model\train_model.py
```

The bundled CSV is explicitly **synthetic** and exists only to exercise preprocessing and training. Numeric evaluation metrics are withheld for it because they would not represent real-world performance. It produces an illustrative artifact marked `illustrative_only`; the live assessment endpoint deliberately refuses to serve it. For an eligible artifact, supply a cleaned, appropriately sourced regional-summary CSV using the documented columns, including `source` set to `USGS` only when those data genuinely originate from USGS:

```powershell
.\.venv\Scripts\python.exe ml_model\train_model.py --data path\to\verified_region_summaries.csv --algorithm random_forest
```

Use the `decision_tree` option to evaluate the alternative Decision Tree. Training derives retrospective activity-tier labels from event counts and maximum magnitudes. Precision, recall, F1, and a confusion matrix measure agreement with those rule-derived labels on a held-out split; they **do not** measure earthquake forecasting accuracy or scientific predictive skill. A trained real-data model is an optional pattern-analysis aid; the transparent historical activity summary remains available when no eligible model exists. Review provenance and methodology before serving any model.

### Tests and production notes

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests
```

For production, use HTTPS, a strong secret, reviewed CORS origins, protected infrastructure, database backups, and a real notification delivery provider. The development API binds to localhost by default. The alert module saves event thresholds but does not send email/SMS or advance warnings. Apply official local emergency guidance.

## Included features

- Overview dashboard: dark observatory layout with a 3D Earth, clickable USGS epicenters, live-data density cells and pulse rings, a featured event, longitude activity histogram, and strongest recent events.
- Live activity: USGS FDSN event feed, time/magnitude/place filters, periodic refresh, and CSV export.
- Interactive map: Leaflet with OpenStreetMap-compatible dark CARTO tiles; markers scale with magnitude and expose event details.
- Historical analysis: ten-year USGS event counts and maximum-magnitude summaries, cached by the backend for six hours.
- Risk assessment: coordinate/radius/window query and a retrospective activity category with event count, max magnitude, median depth, and a transparent descriptive index.
- Accounts: password hashes, expiring signed tokens, private saved notification rules, and optional environment-configured administrator access.
- Admin summary: user/event snapshots and USGS availability check.
- SQLite persistence: users, earthquake records, risk assessments, notifications, admin membership, and audit activity. Schema is in `backend/schema.sql`.
- Admin tools: remove non-admin accounts and cached records, upload/remove validated regional CSVs, and inspect recent system activity.
- Random Forest initial model and Decision Tree option with holdout classification metrics.

## API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Service health |
| GET | `/api/earthquakes?days=7&min_magnitude=0&limit=300` | Recent USGS events and local cache upsert |
| GET | `/api/history` | Annual USGS event counts and max magnitudes |
| POST | `/api/risk/assess` | Historical activity summary for coordinates/radius/period |
| POST | `/api/auth/register`, `/api/auth/login` | Create account or obtain signed token |
| GET | `/api/auth/me` | Current account |
| GET/POST | `/api/alerts` | List or create event-notification thresholds |
| DELETE | `/api/alerts/<id>` | Delete an owned notification rule |
| GET | `/api/admin/summary` | Admin-only service/user/event summary |
| DELETE | `/api/admin/users/<id>` | Admin-only removal of analyst accounts |
| GET/POST | `/api/admin/datasets` | Admin-only list and CSV upload |
| DELETE | `/api/admin/datasets/<filename>` | Admin-only removal of managed CSV files |
| GET/DELETE | `/api/admin/records[/<id>]` | Admin-only event record access/deletion |
| GET | `/api/admin/model` | Admin-only eligible model metadata |

The model-training CSV uses one row per regional observation window and these columns: `latitude`, `longitude`, `event_count`, `observation_days`, `max_magnitude`, `median_depth_km`, and `source`. `region_id` is optional. Activity tiers are derived transparently: High for at least 50 events and M5+ (or at least 100 events and M4+), Moderate for at least 5 events or M4+, otherwise Low. These are rule-defined retrospective categories, not future outcomes or seismic forecasts.

## Data and interpretation

Live seismic records and historical catalog aggregates come from the USGS FDSN Event Web Service. Returned event records are cached locally in SQLite. Historical counts are cached in memory for six hours. Missing network access is shown as an error state rather than replaced with fabricated live data. The bundled regional-summary CSV is synthetic and is not a sample of actual earthquake observations.
