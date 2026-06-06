#!/bin/sh
set -e

python -c "from app.s3_sync import bootstrap_data_store; bootstrap_data_store()"

exec uvicorn app.main:app --host 0.0.0.0 --port 8000
