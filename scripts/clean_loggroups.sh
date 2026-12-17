#!/bin/bash

# Clean CloudWatch Log Groups created by CDK deployment (lambda log groups
# from the EKS/KubernetesManifest custom resources).

REGION="${AWS_REGION:-us-east-1}"

echo "Cleaning CloudWatch log groups in region: $REGION"
echo "Listing all /aws/lambda/ log groups..."

log_groups=$(aws logs describe-log-groups \
    --log-group-name-prefix "/aws/lambda/" \
    --region "$REGION" \
    --query 'logGroups[*].logGroupName' \
    --output text)

for log_group in $log_groups; do
    echo "Deleting log group: $log_group"
    aws logs delete-log-group --log-group-name "$log_group" --region "$REGION" || true
done

echo "CloudWatch log groups cleaned!"
