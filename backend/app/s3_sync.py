"""Sync local SQLite data directory to/from S3 for durable storage on ECS."""

from __future__ import annotations

import logging
import os
import signal
import threading
import time
from pathlib import Path

logger = logging.getLogger(__name__)

SYNC_INTERVAL_SEC = int(os.getenv("S3_SYNC_INTERVAL_SEC", "300"))
DATA_PREFIX = os.getenv("S3_DATA_PREFIX", "data/")


def _bucket() -> str | None:
    name = os.getenv("S3_DATA_BUCKET", "").strip()
    return name or None


def _data_dir() -> Path:
    return Path(os.getenv("DATA_DIR", "./data")).resolve()


def _client():
    import boto3

    return boto3.client("s3")


def restore_from_s3() -> None:
    bucket = _bucket()
    if not bucket:
        return

    data_dir = _data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "generated").mkdir(parents=True, exist_ok=True)
    (data_dir / "uploads").mkdir(parents=True, exist_ok=True)

    s3 = _client()
    paginator = s3.get_paginator("list_objects_v2")
    restored = 0
    for page in paginator.paginate(Bucket=bucket, Prefix=SYNC_PREFIX()):
        for obj in page.get("Contents", []):
            key = obj["Key"]
            if key.endswith("/"):
                continue
            rel = key[len(SYNC_PREFIX()) :]
            if not rel:
                continue
            dest = data_dir / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            s3.download_file(bucket, key, str(dest))
            restored += 1

    logger.info("S3 restore complete: %s objects from s3://%s/%s", restored, bucket, SYNC_PREFIX())


def SYNC_PREFIX() -> str:
    prefix = DATA_PREFIX.strip("/")
    return f"{prefix}/" if prefix else ""


def upload_to_s3() -> None:
    bucket = _bucket()
    if not bucket:
        return

    data_dir = _data_dir()
    if not data_dir.exists():
        return

    s3 = _client()
    uploaded = 0
    for path in data_dir.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(data_dir).as_posix()
        key = f"{SYNC_PREFIX()}{rel}"
        s3.upload_file(str(path), bucket, key)
        uploaded += 1

    logger.info("S3 upload complete: %s objects to s3://%s/%s", uploaded, bucket, SYNC_PREFIX())


_stop = threading.Event()


def _sync_loop() -> None:
    while not _stop.wait(SYNC_INTERVAL_SEC):
        try:
            upload_to_s3()
        except Exception:
            logger.exception("Periodic S3 sync failed")


def start_background_sync() -> threading.Thread | None:
    if not _bucket():
        return None

    def _on_signal(signum, _frame):
        logger.info("Signal %s — flushing data to S3", signum)
        _stop.set()
        try:
            upload_to_s3()
        except Exception:
            logger.exception("Final S3 sync failed")

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    thread = threading.Thread(target=_sync_loop, name="s3-sync", daemon=True)
    thread.start()
    return thread


def bootstrap_data_store() -> None:
    """Restore from S3 on first boot; keep local DB on subsequent restarts."""
    data_dir = _data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "FoundrOS.db"

    if not _bucket():
        logger.info("S3_DATA_BUCKET not set — using local data directory only")
        return

    # Never overwrite a populated local database with a potentially stale S3 snapshot.
    if db_path.exists() and db_path.stat().st_size > 4096:
        logger.info(
            "Local database present (%s bytes) — skipping S3 restore, syncing uploads only",
            db_path.stat().st_size,
        )
        start_background_sync()
        return

    try:
        restore_from_s3()
    except Exception:
        logger.exception("S3 restore failed — starting with empty/local data")

    start_background_sync()
    time.sleep(0.5)
