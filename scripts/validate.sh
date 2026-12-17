#!/bin/bash

# Validates all CDK stacks without deployment (requires AWS credentials
# for the VPC/Route53 context lookups performed at synth time).
# OFFLINE_SYNTH=true uses dummy VPC/zone attributes (CI smoke mode):
#   OFFLINE_SYNTH=true bash scripts/validate.sh

set -e

if [ "${OFFLINE_SYNTH:-}" = "true" ]; then
    export offlineSynth=true
    echo "Offline synth mode: dummy VPC/zone attributes, no AWS lookups."
fi

echo "Building TypeScript..."
npm run build

echo "Synthesizing stacks..."

stacks=(
    "EKS"
    "BastionHost"
    "DB"
    "NodeGroup"
    "Network"
    "HelmDeployments"
    "S3"
    "Manifests"
)

mkdir -p cdk.out

for stack in "${stacks[@]}"; do
    echo "Validating stack: $stack"
    if npx cdk synth "$stack" > "cdk.out/${stack,,}.yaml" 2>&1; then
        echo "OK: $stack"
    else
        echo "Error validating stack: $stack"
        exit 1
    fi
done

echo ""
echo "All stacks validated successfully!"
echo "CloudFormation templates saved to cdk.out/"
