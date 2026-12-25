"""Train an activity-tier classifier on regional historical summaries.

Targets are transparent historical activity bins, not future earthquake outcomes.
See README for interpretation and the synthetic-data guard in the API.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix, f1_score, precision_score, recall_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

ROOT = Path(__file__).resolve().parents[1]
FEATURES = ["event_count", "events_per_year", "max_magnitude", "median_depth_km"]
TIERS = ["Low", "Moderate", "High"]
REQUIRED = {"latitude", "longitude", "event_count", "observation_days", "max_magnitude", "median_depth_km"}


def derive_activity_tier(row: pd.Series) -> str:
    """Create descriptive labels from the observed window, not forecast labels."""
    count, magnitude = float(row["event_count"]), float(row["max_magnitude"])
    if (count >= 50 and magnitude >= 5) or (count >= 100 and magnitude >= 4):
        return "High"
    if count >= 5 or magnitude >= 4:
        return "Moderate"
    return "Low"


def load_data(path: Path) -> tuple[pd.DataFrame, bool]:
    data = pd.read_csv(path)
    missing_columns = REQUIRED - set(data.columns)
    if missing_columns:
        raise ValueError(f"CSV is missing required columns: {', '.join(sorted(missing_columns))}")
    for column in REQUIRED:
        data[column] = pd.to_numeric(data[column], errors="coerce")
    data = data.dropna(subset=["latitude", "longitude", "event_count", "observation_days"])
    data = data[(data.latitude.between(-90, 90)) & (data.longitude.between(-180, 180))]
    data = data[(data.event_count >= 0) & (data.observation_days > 0)]
    if len(data) < 12:
        raise ValueError("At least 12 valid regional summaries are required for a holdout evaluation.")
    data["max_magnitude"] = data["max_magnitude"].fillna(0).clip(-2, 10)
    data["median_depth_km"] = data["median_depth_km"].fillna(data["median_depth_km"].median()).clip(lower=0)
    data["events_per_year"] = data["event_count"] / (data["observation_days"] / 365.25)
    source = data["source"].astype(str).str.lower() if "source" in data.columns else pd.Series("unknown", index=data.index)
    # By default only explicitly USGS-sourced data is eligible to serve a model in the API.
    illustrative_only = not bool((source == "usgs").all())
    data["activity_tier"] = data.apply(derive_activity_tier, axis=1)
    if data["activity_tier"].nunique() < 2:
        raise ValueError("The cleaned dataset needs at least two activity tiers to train a classifier.")
    return data, illustrative_only


def main() -> None:
    parser = argparse.ArgumentParser(description="Train a descriptive historical earthquake activity-tier model.")
    parser.add_argument("--data", type=Path, default=ROOT / "datasets" / "sample_region_activity.csv", help="Regional summary CSV (the bundled default is synthetic).")
    parser.add_argument("--algorithm", choices=("random_forest", "decision_tree"), default="random_forest")
    parser.add_argument("--output", type=Path, default=ROOT / "ml_model" / "artifacts")
    args = parser.parse_args()

    data, illustrative_only = load_data(args.data)
    counts = data.activity_tier.value_counts()
    stratify = data.activity_tier if counts.min() >= 2 else None
    X_train, X_test, y_train, y_test = train_test_split(data[FEATURES], data["activity_tier"], test_size=0.25, random_state=42, stratify=stratify)
    classifier = RandomForestClassifier(n_estimators=250, min_samples_leaf=2, class_weight="balanced", random_state=42) if args.algorithm == "random_forest" else DecisionTreeClassifier(max_depth=5, min_samples_leaf=2, class_weight="balanced", random_state=42)
    model = Pipeline([("imputer", SimpleImputer(strategy="median")), ("scale", StandardScaler()), ("classifier", classifier)])
    model.fit(X_train, y_train)
    predicted = model.predict(X_test)
    report = classification_report(y_test, predicted, labels=TIERS, output_dict=True, zero_division=0)
    computed_evaluation = {
        "holdout_rows": int(len(y_test)),
        "macro_precision": round(float(precision_score(y_test, predicted, labels=TIERS, average="macro", zero_division=0)), 4),
        "macro_recall": round(float(recall_score(y_test, predicted, labels=TIERS, average="macro", zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_test, predicted, labels=TIERS, average="macro", zero_division=0)), 4),
        "per_class": {label: {metric: round(float(report[label][metric]), 4) for metric in ("precision", "recall", "f1-score", "support")} for label in TIERS},
        "confusion_matrix_labels": TIERS,
        "confusion_matrix": confusion_matrix(y_test, predicted, labels=TIERS).tolist(),
    }
    evaluations = computed_evaluation if not illustrative_only else {
        "status": "withheld_for_synthetic_example",
        "holdout_rows": int(len(y_test)),
        "reason": "The bundled data and rule-derived labels are synthetic; classification metrics would not represent real-world performance.",
    }
    source_hash = hashlib.sha256(args.data.read_bytes()).hexdigest()
    eda = {
        "feature_describe": {column: {key: float(value) for key, value in values.items()} for column, values in data[FEATURES].describe().to_dict().items()},
        "missing_values_after_cleaning": {column: int(value) for column, value in data[FEATURES].isna().sum().items()},
        "class_balance": {str(key): int(value) for key, value in counts.items()},
    }
    args.output.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.output / "risk_model.joblib")
    metadata = {
        "algorithm": args.algorithm,
        "features": FEATURES,
        "target": "activity_tier (rule-derived retrospective category)",
        "rows_after_cleaning": int(len(data)),
        "tier_counts": {str(key): int(value) for key, value in counts.items()},
        "exploratory_summary": eda,
        "evaluation": evaluations,
        "source_file": args.data.name,
        "source_sha256": source_hash,
        "illustrative_only": illustrative_only,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "interpretation": "The model groups historical observations into activity tiers. These metrics measure agreement with retrospective rule-derived labels only; they do not measure earthquake forecasting skill or probability.",
    }
    (args.output / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(json.dumps(metadata, indent=2))
    if illustrative_only:
        print("\nIllustrative-only model: the API will not use it for live assessments.")


if __name__ == "__main__":
    main()
