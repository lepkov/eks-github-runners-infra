#!/usr/bin/env bash
# Verifies the AWS credentials/profile/region used for CDK deployments.
# Usage:
#   AWS_PROFILE=my-profile AWS_REGION=us-east-1 bash scripts/check-aws-identity.sh

set -euo pipefail

PROFILE="${AWS_PROFILE:-default}"
REGION="${AWS_REGION:-us-east-1}"

echo "Checking AWS identity for profile '${PROFILE}' in region '${REGION}'..."

aws sts get-caller-identity --profile "$PROFILE" --region "$REGION"

echo ""
echo "CDK will deploy to the account above. Make sure it manages the VPC"
echo "referenced by vpcId in your .env file."
