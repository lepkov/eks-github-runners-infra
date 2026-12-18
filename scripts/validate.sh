#!/usr/bin/env bash
# Validates all CDK stacks without deployment (requires AWS credentials
# for the VPC/Route53 context lookups performed at synth time).
# OFFLINE_SYNTH=true uses dummy VPC/zone attributes (CI smoke mode):
#   OFFLINE_SYNTH=true bash scripts/validate.sh

set -euo pipefail

if [ "${OFFLINE_SYNTH:-}" = "true" ]; then
  export offlineSynth=true
  echo "Offline synth mode: dummy VPC/zone attributes, no AWS lookups."
fi

echo "Typechecking TypeScript..."
npm run typecheck

echo "Synthesizing stacks..."

stacks=(
  "S3"
  "EKS"
  "BastionHost"
  "DB"
  "Network"
  "HelmDeployments"
  "Manifests"
)

mkdir -p cdk.out

for stack in "${stacks[@]}"; do
  out_name="$(printf '%s' "$stack" | tr '[:upper:]' '[:lower:]')"
  out_file="cdk.out/${out_name}.yaml"
  echo "Validating stack: $stack"
  if npx cdk synth "$stack" > "$out_file" 2>&1; then
    echo "OK: $stack"
  else
    echo "Error validating stack: $stack" >&2
    tail -n 40 "$out_file" >&2
    exit 1
  fi
done

echo ""
echo "All stacks validated successfully!"
echo "CloudFormation templates saved to cdk.out/"
