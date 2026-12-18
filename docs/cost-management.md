# Cost management with Kubecost

Active when `kubecostEnabled=true`. Kubecost shows label-based allocations
immediately (in-cluster Prometheus). Full AWS billing accuracy requires
CUR (Cost and Usage Report) integration, configured out-of-band below —
no account IDs or bucket names are committed to this repository.

## Enable AWS CUR integration (owner account, one time)

1. AWS Billing console → Cost and Usage Reports → enable a **daily**
   report delivered to an S3 bucket you own (e.g. `cur-reports-<account>`),
   `text/CSV` or Parquet, include resource IDs.
2. Create a least-privilege IAM policy for Kubecost and attach it via **IRSA**
   (preferred over static IAM access keys):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ce:GetCostAndUsage", "ce:GetCostAndUsageWithResources"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::<cur-bucket>", "arn:aws:s3:::<cur-bucket>/*"]
    }
  ]
}
```

3. If you cannot use IRSA, create the config secrets out-of-band (values never
   enter git). Kubecost 2.9 also requires a federated-store config secret
   (`kubecost-federated-store`, key `config`, referenced from
   `helm/values/kubecost.yaml`):

```bash
kubectl -n kubecost create secret generic kubecost-aws \
  --from-literal=aws-access-key-id=<redacted> \
  --from-literal=aws-secret-access-key=<redacted> \
  --from-literal=cur-bucket=<cur-bucket> \
  --from-literal=cur-prefix=<report-path-prefix> \
  --from-literal=region=<aws-region>

kubectl -n kubecost create secret generic kubecost-federated-store \
  --from-literal=config='type: S3
config:
  bucket: <etl-bucket>
  endpoint: s3.amazonaws.com
  region: <aws-region>
  access_key: <redacted>
  secret_key: <redacted>'
```

Then set `kubecost.awsSecretName: kubecost-aws` in
`helm/values/kubecost.yaml` (name only — safe to commit).

Without CUR, Kubecost still allocates cluster costs by
namespace/label (`app.kubernetes.io/name`, `cost-center` from Kyverno
mutation); the UI is labelled cluster-scope only. Do not present
cluster-scope numbers as AWS bill totals.

## Access

UI is ClusterIP-only (no built-in authN): from the bastion,

```bash
kubectl -n kubecost port-forward svc/<kubecost-service> 9099:80
# open http://localhost:9099 in your tunnel
```

## Queries worth running

```bash
# 7-day allocations grouped by namespace
curl -s 'http://localhost:9099/model/allocations?window=7d&aggregate=namespace'

# Runner cost (input for per-test-run estimate below)
curl -s 'http://localhost:9099/model/allocations?window=7d&aggregate=namespace&filter=namespace:arc-runners'
```

## Monthly review template

| Namespace                 | 7d cost (Kubecost) | Trend | Action                           |
| ------------------------- | ------------------ | ----- | -------------------------------- |
| arc-runners               |                    |       | runner pool sizing / spot review |
| healenium                 |                    |       | replica/resource right-sizing    |
| selenium                  |                    |       | node pool idle time              |
| kubecost + monitoring     |                    |       | overhead watch                   |
| cluster total vs AWS bill |                    |       | CUR reconciliation delta         |

## Per-test-run cost heuristic

`cost-per-run ≈ (arc-runners allocation + selenium allocation) / workflow runs in period`

Document the run count source (GitHub Actions usage report) next to the
number; treat the result as a trend metric, not billing-grade accounting.

## Known limits

- Bundled Prometheus retention is 7d (`helm/values/kubecost.yaml`) —
  long-term trends come from CUR, not from the in-cluster store.
- Idle-node and unallocated costs need CUR to reconcile with the bill.
- Kubecost alerts/budgets may require a paid tier; the monthly review
  above works on the OSS path.
