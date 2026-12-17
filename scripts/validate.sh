#!/bin/bash

# Validates all CDK stacks without deployment (requires AWS credentials
# for the VPC/Route53 context lookups performed at synth time).

set -e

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
