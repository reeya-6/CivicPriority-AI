"""
Train and evaluate Random Forest (primary) and Decision Tree (baseline) on the
synthetic infrastructure priority dataset using group-aware splits to prevent
duplicate-scenario leakage across train/val/test sets.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
)
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
from sklearn.tree import DecisionTreeClassifier, export_text

from schema import CATEGORICAL_FEATURES, NUMERIC_FEATURES, PRIORITY_CLASSES

BASE_DIR = Path(__file__).resolve().parent
DATA_CSV = BASE_DIR / "data" / "synthetic_incidents.csv"
ARTIFACTS_DIR = BASE_DIR / "artifacts"
SEED = 42
MODEL_VERSION_RF = "rf-civicpriority-v1.0"
MODEL_VERSION_DT = "dt-baseline-v1.0"


def build_preprocessor() -> ColumnTransformer:
    cat_pipe = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="constant", fill_value="unknown")),
            ("ohe", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]
    )
    num_pipe = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ]
    )
    return ColumnTransformer(
        transformers=[
            ("cat", cat_pipe, CATEGORICAL_FEATURES),
            ("num", num_pipe, NUMERIC_FEATURES),
        ],
        remainder="drop",
    )


def evaluate_classifier(clf_pipe, X_test, y_test) -> dict:
    y_pred = clf_pipe.predict(X_test)
    acc = float(accuracy_score(y_test, y_pred))
    bal_acc = float(balanced_accuracy_score(y_test, y_pred))
    macro_prec = float(precision_score(y_test, y_pred, average="macro", zero_division=0))
    macro_rec = float(recall_score(y_test, y_pred, average="macro", zero_division=0))
    macro_f1 = float(f1_score(y_test, y_pred, average="macro", zero_division=0))

    report = classification_report(
        y_test, y_pred, labels=PRIORITY_CLASSES, output_dict=True, zero_division=0
    )
    per_class_recall = {
        cls: round(float(report[cls]["recall"]), 4) for cls in PRIORITY_CLASSES
    }
    per_class_f1 = {
        cls: round(float(report[cls]["f1-score"]), 4) for cls in PRIORITY_CLASSES
    }
    critical_recall = per_class_recall["Critical"]
    cm = confusion_matrix(y_test, y_pred, labels=PRIORITY_CLASSES).tolist()

    return {
        "accuracy": round(acc, 4),
        "balanced_accuracy": round(bal_acc, 4),
        "macro_precision": round(macro_prec, 4),
        "macro_recall": round(macro_rec, 4),
        "macro_f1": round(macro_f1, 4),
        "critical_recall": critical_recall,
        "per_class_recall": per_class_recall,
        "per_class_f1": per_class_f1,
        "confusion_matrix_labels": PRIORITY_CLASSES,
        "confusion_matrix": cm,
        "test_samples": int(len(y_test)),
    }


def main():
    if not DATA_CSV.exists():
        raise FileNotFoundError(f"Synthetic dataset not found at {DATA_CSV}. Run generate_dataset.py first.")

    df = pd.read_csv(DATA_CSV)
    feature_cols = CATEGORICAL_FEATURES + NUMERIC_FEATURES
    X = df[feature_cols]
    y = df["priority_label"]
    groups = df["scenario_group"]

    # Split 60% train, 20% validation, 20% held-out test using GroupShuffleSplit
    # so identical scenario signatures never span across train and test.
    gss1 = GroupShuffleSplit(n_splits=1, test_size=0.20, random_state=SEED)
    train_val_idx, test_idx = next(gss1.split(X, y, groups=groups))

    X_train_val, y_train_val = X.iloc[train_val_idx], y.iloc[train_val_idx]
    groups_tv = groups.iloc[train_val_idx]
    X_test, y_test = X.iloc[test_idx], y.iloc[test_idx]

    gss2 = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=SEED)
    train_idx, val_idx = next(gss2.split(X_train_val, y_train_val, groups=groups_tv))

    X_train, y_train = X_train_val.iloc[train_idx], y_train_val.iloc[train_idx]
    X_val, y_val = X_train_val.iloc[val_idx], y_train_val.iloc[val_idx]

    # Fit shared preprocessor on training split only
    preprocessor = build_preprocessor()
    X_train_proc = preprocessor.fit_transform(X_train)
    X_val_proc = preprocessor.transform(X_val)
    X_test_proc = preprocessor.transform(X_test)
    feature_names = list(preprocessor.get_feature_names_out())

    # 1. Random Forest (Primary Prototype Classifier)
    rf_model = RandomForestClassifier(
        n_estimators=160,
        max_depth=14,
        min_samples_leaf=4,
        class_weight="balanced_subsample",
        random_state=SEED,
        n_jobs=-1,
    )
    rf_model.fit(X_train_proc, y_train)
    rf_pipe = Pipeline([("preprocessor", preprocessor), ("classifier", rf_model)])

    # 2. Decision Tree (Evaluation Baseline)
    dt_model = DecisionTreeClassifier(
        max_depth=8,
        min_samples_leaf=10,
        class_weight="balanced",
        random_state=SEED,
    )
    dt_model.fit(X_train_proc, y_train)
    dt_pipe = Pipeline([("preprocessor", preprocessor), ("classifier", dt_model)])

    rf_train_metrics = evaluate_classifier(rf_pipe, X_train, y_train)
    rf_val_metrics = evaluate_classifier(rf_pipe, X_val, y_val)
    rf_test_metrics = evaluate_classifier(rf_pipe, X_test, y_test)
    dt_train_metrics = evaluate_classifier(dt_pipe, X_train, y_train)
    dt_val_metrics = evaluate_classifier(dt_pipe, X_val, y_val)
    dt_test_metrics = evaluate_classifier(dt_pipe, X_test, y_test)

    tree_rules_text = export_text(
        dt_model,
        feature_names=[fn.replace("cat__", "").replace("num__", "") for fn in feature_names],
        max_depth=4,
    )

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {
            "pipeline": rf_pipe,
            "feature_names": feature_names,
            "classes": list(rf_model.classes_),
            "version": MODEL_VERSION_RF,
        },
        ARTIFACTS_DIR / "rf_bundle.joblib",
    )
    joblib.dump(
        {
            "pipeline": dt_pipe,
            "feature_names": feature_names,
            "classes": list(dt_model.classes_),
            "version": MODEL_VERSION_DT,
        },
        ARTIFACTS_DIR / "dt_bundle.joblib",
    )

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dataset_disclaimer": (
            "All metrics are computed on held-out synthetic scenarios generated under documented "
            "engineering assumptions. Performance on synthetic labels does NOT establish real-world municipal effectiveness."
        ),
        "split_sizes": {
            "total": int(len(df)),
            "train": int(len(X_train)),
            "validation": int(len(X_val)),
            "test": int(len(X_test)),
            "unique_scenario_groups": int(groups.nunique()),
        },
        "random_forest": {
            "version": MODEL_VERSION_RF,
            "train": rf_train_metrics,
            "validation": rf_val_metrics,
            "test": rf_test_metrics,
        },
        "decision_tree": {
            "version": MODEL_VERSION_DT,
            "train": dt_train_metrics,
            "validation": dt_val_metrics,
            "test": dt_test_metrics,
            "tree_rules_preview": tree_rules_text,
        },
    }

    with open(ARTIFACTS_DIR / "metrics_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("Training and evaluation complete.")
    print(f"Random Forest Test Metrics: {rf_test_metrics}")
    print(f"Decision Tree Test Metrics: {dt_test_metrics}")


if __name__ == "__main__":
    main()
