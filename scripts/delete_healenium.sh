#!/bin/bash

# Destroys all CDK stacks of this project in reverse dependency order.
# The pre-existing VPC is NOT managed by this project and is left untouched.

set -e

echo "WARNING: This will delete the EKS GitHub Runners infrastructure including the database."
echo "Ensure you have backups if needed!"
read -p "Continue? (yes/no): " response

if [ "$response" != "yes" ]; then
    echo "Cancelled."
    exit 0
fi

echo ""
echo "Destroying stacks in order..."

stacks=(
    "Manifests"
    "S3"
    "HelmDeployments"
    "Network"
    "NodeGroup"
    "DB"
    "BastionHost"
    "EKS"
)

for stack in "${stacks[@]}"; do
    echo "Destroying stack: $stack"
    npx cdk destroy "$stack" --force || true
done

echo ""
echo "Cleaning CloudWatch log groups..."
bash scripts/clean_loggroups.sh || true

echo ""
echo "EKS GitHub Runners infrastructure destroyed!"
