#!/usr/bin/env bash
# Tests connectivity to the Aurora PostgreSQL cluster.
# Usage:
#   DB_CLUSTER_ENDPOINT=<aurora-writer-endpoint> bash scripts/test_db.sh
# Database settings (dbName/dbUsername/dbPassword/dbPort) are read from .env
# in the repository root when present.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SCRIPT_DIR/../.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/../.env"
  set +a
fi

RDS_HOST="${DB_CLUSTER_ENDPOINT:?Set DB_CLUSTER_ENDPOINT to the Aurora cluster writer endpoint}"
PORT="${dbPort:-5432}"

PGPASSWORD="${dbPassword:?dbPassword is not set}" psql \
  "host=$RDS_HOST port=$PORT dbname=${dbName:?dbName is not set} user=${dbUsername:?dbUsername is not set} sslmode=require" \
  -c '\q'

echo "Successfully connected to the PostgreSQL database."
