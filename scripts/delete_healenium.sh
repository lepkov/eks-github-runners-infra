#!/usr/bin/env bash
# Destroys all CDK stacks of this project in reverse dependency order.
# The pre-existing VPC is NOT managed by this project and is left untouched.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "WARNING: This will delete the EKS GitHub Runners infrastructure including the database."
echo "Ensure you have backups if needed!"
read -r -p "Continue? (yes/no): " response

if [ "$response" != "yes" ]; then
  echo "Cancelled."
  exit 0
fi

echo ""
echo "Destroying stacks in order..."

# S3 is destroyed after EKS because the worker-node IAM role references the bucket ARN.
stacks=(
  "Manifests"
  "HelmDeployments"
  "Network"
  "DB"
  "BastionHost"
  "EKS"
  "S3"
)

for stack in "${stacks[@]}"; do
  echo "Destroying stack: $stack"
  npx cdk destroy "$stack" --force || echo "NOTE: stack '$stack' could not be destroyed (may not exist)."
done

echo ""
echo "Review leftover CloudWatch log groups (dry-run; pass --delete to clean_loggroups.sh to remove):"
bash "$SCRIPT_DIR/clean_loggroups.sh" || true

echo ""
echo "EKS GitHub Runners infrastructure destroy sequence finished."
