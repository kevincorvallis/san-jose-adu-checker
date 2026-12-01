#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
exec "${PYTHON_BIN:-python3}" aws/deploy.py "$@"
