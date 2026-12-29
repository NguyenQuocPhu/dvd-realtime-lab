#!/usr/bin/env bash
# Run DVD Realtime Lab from the repository root
set -e
cd "$(dirname "$0")/.."
if [ -x ".venv/bin/python" ]; then
  exec .venv/bin/python webdemo/server.py
fi
exec python3 webdemo/server.py
