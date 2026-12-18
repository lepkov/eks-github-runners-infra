#!/usr/bin/env bash
# Lists or deletes CloudWatch Lambda log groups matching a prefix.
# Defaults to dry-run and a project stack prefix so it never wipes unrelated
# Lambda log groups in a shared AWS account.
#
# Usage:
#   bash scripts/clean_loggroups.sh                 # dry-run (prefix /aws/lambda/EKS-)
#   LOG_GROUP_PREFIX=/aws/lambda/EKS- bash scripts/clean_loggroups.sh --delete

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
PREFIX="${LOG_GROUP_PREFIX:-/aws/lambda/EKS-}"
DELETE=false

if [ "${1:-}" = "--delete" ]; then
  DELETE=true
elif [ -n "${1:-}" ]; then
  echo "Usage: $0 [--delete]" >&2
  exit 2
fi

echo "Checking CloudWatch log groups in region '$REGION' with prefix '$PREFIX'..."

mapfile -t log_groups < <(
  aws logs describe-log-groups \
    --log-group-name-prefix "$PREFIX" \
    --region "$REGION" \
    --query 'logGroups[*].logGroupName' \
    --output text | tr '\t' '\n' | sed '/^$/d'
)

if [ "${#log_groups[@]}" -eq 0 ]; then
  echo "No matching log groups found."
  exit 0
fi

for log_group in "${log_groups[@]}"; do
  if [ "$DELETE" = true ]; then
    echo "Deleting log group: $log_group"
    aws logs delete-log-group --log-group-name "$log_group" --region "$REGION" || true
  else
    echo "[dry-run] Would delete log group: $log_group"
  fi
done

if [ "$DELETE" = false ]; then
  echo "Dry-run complete. Re-run with --delete to remove the listed log groups."
else
  echo "CloudWatch log group cleanup complete."
fi
