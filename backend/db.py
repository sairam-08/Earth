"""SQLite connection and small persistence helpers."""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
DATABASE_PATH = Path(os.environ.get("DATABASE_PATH", BASE_DIR.parent / "database" / "seismic.sqlite3"))
if not DATABASE_PATH.is_absolute():
    DATABASE_PATH = (BASE_DIR.parent / DATABASE_PATH).resolve()


class ClosingConnection(sqlite3.Connection):
    """Close SQLite handles when used with a normal ``with`` statement."""

    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


def connect() -> sqlite3.Connection:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=20, factory=ClosingConnection)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    return connection


def initialize() -> None:
    schema = (BASE_DIR / "schema.sql").read_text(encoding="utf-8")
    with connect() as connection:
        connection.executescript(schema)


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None
