# EKS GitHub Runners Infrastructure

![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)
![Kubernetes](https://img.shields.io/badge/kubernetes-1.37-326ce5.svg)
![AWS CDK](https://img.shields.io/badge/aws--cdk-2.279-ff9900.svg)
![Node](https://img.shields.io/badge/node-%3E%3D22-83cd29.svg)
[![CI](https://github.com/lepkov/eks-github-runners-infra/actions/workflows/ci.yml/badge.svg)](https://github.com/lepkov/eks-github-runners-infra/actions/workflows/ci.yml)
[![Security](https://github.com/lepkov/eks-github-runners-infra/actions/workflows/security.yml/badge.svg)](https://github.com/lepkov/eks-github-runners-infra/actions/workflows/security.yml)

AWS CDK (TypeScript) infrastructure that deploys a **private Amazon EKS cluster**
running **GitHub Actions self-hosted runners (ARC)**, the **Healenium**
self-healing proxy for Selenium tests, and a **Selenium Grid** — backed by
**Aurora PostgreSQL**, fronted by an ALB + Route53, and administered through a
Session Manager bastion host. Datadog monitoring and SentinelOne security agent
are included as optional integrations.

This is a sanitized, version-pinned reference implementation. Every
environment-specific value (AWS account, VPC, credentials, zone) comes from a
git-ignored `.env` file — see [Configuration](#configuration).

## Architecture

```mermaid
flowchart TB
    gh[GitHub workflow<br/>triggers runner job] --> arc[ARC scale-set<br/>listener + ephemeral runners]
    arc --> nodes[EKS worker nodes<br/>AL2023 ARM64 / Graviton<br/>Karpenter NodePool]
    nodes --> hlm[Healenium<br/>hlm-proxy + hlm-backend]
    nodes --> sel[Selenium Grid]
    hlm --> db[(Aurora PostgreSQL 18.6<br/>writer + reader)]
    sel --> hlm
    alb[ALB + Route53 private zone] --> pg[pgAdmin]
    alb --> hlm
    bastion[Bastion host via SSM<br/>Session Manager] -.->|kubectl / psql| nodes
    bastion -.-> db
```

## What's deployed

| Stack                                                                                                                   | Contents                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EKS`                                                                                                                   | EKS 1.37 cluster (private endpoint, KMS secrets encryption), aws-auth/access entries, VPC CNI / kube-proxy / CoreDNS / metrics-server add-ons, IAM roles for bastion & nodes, Load Balancer Controller service account, Kubernetes secrets for integrations |
| `BastionHost`                                                                                                           | Single-instance ASG (AL2023 ARM64) with kubectl/AWS CLI/Helm/psql preinstalled; access via SSM Session Manager only                                                                                                                                         |
| `DB`                                                                                                                    | Aurora PostgreSQL 18.6 cluster (Graviton, Performance Insights, encrypted, 7-day backups) + `healenium` schema bootstrap                                                                                                                                    |
| `Network`                                                                                                               | Internet-facing ALB, target groups for pgAdmin / Healenium proxy / backend, host-header listener rules (`pgadmin.`, `hlm-proxy.`, `hlm.` subdomains of your zone), Route53 records                                                                          |
| `HelmDeployments`                                                                                                       | Pinned Helm releases: Karpenter 1.7.0, cert-manager v1.21.3, AWS Load Balancer Controller 3.8.0, Datadog 3.286.1, ARC scale-set controller/listener 0.15.1, Healenium 2.1.9, Selenium Grid 0.66.0, pgAdmin 1.72.0, SentinelOne agent 26.3.1                 |
| Optional platform components (`gitopsEnabled` / `kyvernoEnabled` / `kubecostEnabled` / `istioEnabled`, all default off) | Argo CD 10.20.12 + Image Updater 1.5.3 (GitOps delivery, see `docs/gitops.md`), Kyverno 3.9.2 policies in `policies/`, Kubecost 2.9.7 (see `docs/cost-management.md`), Istio istiod/gateway 1.32.2 with mesh config in `manifests/istio/`                   |
| `S3`                                                                                                                    | Private, SSL-enforced bucket for screenshots                                                                                                                                                                                                                |
| `Manifests`                                                                                                             | `TargetGroupBinding` manifests wiring EKS Services to the ALB target groups, plus Karpenter `NodePool`/`EC2NodeClass` (Graviton, on-demand, consolidation)                                                                                                  |

Healenium images are pinned to the upstream chart defaults
(`hlm-backend 3.4.10`, `hlm-proxy 2.1.9`, `hlm-selector-imitator 1.6`).
Newer Docker Hub images exist (backend 4.0.0 / proxy 2.3.0, Nov 2026) but are
not yet referenced by the upstream chart — bump the tags in
`helm/values/healenium.yaml` together with a chart update.

## Prerequisites

1. **AWS account** with permissions for EKS, RDS/Aurora, EC2, ELB, Route53, IAM, KMS, S3.
2. **Pre-existing VPC** with public and private subnets (NAT egress for private nodes)
   and a **private Route53 hosted zone** for your domain. Karpenter discovers
   subnets/security groups by tag: private subnets need
   `karpenter.sh/discovery=<clusterName>` (e.g. `eks`) and the usual
   `kubernetes.io/cluster/<clusterName>=owned` tag.
3. **AWS CLI v2**, configured (`aws configure` or your SSO/profile setup).
4. **Node.js >= 22** and npm.
5. **Helm 3** and **kubectl** (used for the ARC example in `examples/`).

## Quick start

```bash
git clone https://github.com/lepkov/eks-github-runners-infra.git
cd eks-github-runners-infra
npm install
cp .env.example .env   # then edit .env — see Configuration below
```

Verify the target account, then bootstrap CDK (first time only) and validate:

```bash
bash scripts/check-aws-identity.sh

npm run build
npx cdk bootstrap aws://YOUR_AWS_ACCOUNT_ID/YOUR_AWS_REGION   # first time only
bash scripts/validate.sh                                      # synth-checks every stack
```

Deploy everything, then administer the cluster through the bastion host:

```bash
npx cdk deploy --all
```

1. In the AWS Console open **Systems Manager → Session Manager** and start a
   session on the bastion host instance.
2. On the bastion: `aws eks update-kubeconfig --name eks --region YOUR_REGION`
3. `kubectl get nodes` — nodes are ARM64 instances provisioned by Karpenter
   from the `default` NodePool (on-demand Graviton, consolidation enabled).

To attach runners for your own repositories, customize and apply
`examples/arc-scale-set.yaml`:

```bash
kubectl apply -f examples/arc-scale-set.yaml
```

Individual stacks can be deployed separately, e.g. `npx cdk deploy EKS`,
`npx cdk deploy DB`, `npx cdk deploy HelmDeployments`.

## Configuration

All settings are read from `.env` (see `.env.example` for the template).
Required keys fail fast at synth time when missing.

| Variable                                                                            | Required                    | Description                                                                                   |
| ----------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------- |
| `awsAccount`, `awsRegion`                                                           | yes                         | Target AWS account and region                                                                 |
| `vpcId`                                                                             | yes                         | Existing VPC with public + private subnets                                                    |
| `envName`, `envType`                                                                | `envName` yes               | Tagging (`Environment` / `EnvironmentType`)                                                   |
| `dbName`, `dbUsername`, `dbPassword`, `dbPort`                                      | yes (port defaults to 5432) | Aurora PostgreSQL database                                                                    |
| `pgAdminUsername`                                                                   | yes                         | pgAdmin login e-mail                                                                          |
| `route53zoneUrl`                                                                    | yes                         | Private hosted zone domain                                                                    |
| `arcSecret`                                                                         | no                          | GitHub token for ARC (`controller-manager` secret). Runner deployments are skipped when unset |
| `datadogSecret`                                                                     | no                          | Datadog API key (enables the `datadog-secret` Kubernetes secret)                              |
| `sentinelOneSecret`                                                                 | no                          | SentinelOne site key (empty = agent offline mode)                                             |
| `dockerUsername` / `dockerPassword` / `dockerEmail`                                 | no                          | Docker Hub pull secret (`regcred`) for runner images                                          |
| `containerRegistryHost` / `containerRegistryUsername` / `containerRegistryPassword` | no                          | Private registry mirror for vendor agent images (SentinelOne pull secret)                     |

## Customization

- **Node type / scaling:** Karpenter `NodePool`/`EC2NodeClass` in
  `lib/manifests-stack.ts` (instance families/sizes, capacity types, limits,
  consolidation). Node AMIs resolve from the AWS SSM public parameter for
  `EKS_KUBERNETES_VERSION` in `lib/versions.ts`.
- **Cluster name:** `clusterName: 'eks'` in `lib/eks-stack.ts`. The Karpenter
  interruption queue is named `eks` to match (Karpenter derives the queue
  name from the cluster name).
- **Kubernetes version:** bump `KubernetesVersion` in `lib/eks-stack.ts`,
  `EKS_KUBERNETES_VERSION` in `lib/versions.ts`, the
  `@aws-cdk/lambda-layer-kubectl-vXX` package, and the Karpenter chart
  version together.
- **EKS add-ons:** versions are passed via CDK context
  (`eks-addon-vpc-cni-version`, `eks-addon-kube-proxy-version`,
  `eks-addon-coredns-version`, `eks-addon-metrics-server-version`);
  when unset, AWS defaults are used.

## Security considerations

- Cluster API endpoint is **private-only**; administration goes through the
  bastion host over SSM Session Manager (no inbound ports).
- EKS secrets encrypted with a customer-managed KMS key (rotation enabled);
  IMDSv2 enforced on instances and launch templates; DB and EBS volumes encrypted.
- Application ports are reachable only from the ALB / security-group peers defined in the stacks.
- **Secrets at synth time:** values from `.env` (DB password, integration tokens)
  are rendered into CloudFormation/CDK templates at deploy time. Treat the CDK
  context/templates as sensitive, rotate credentials regularly, and for
  production use consider injecting them via AWS Secrets Manager instead.
- The ALB listener defaults to redirecting HTTP to HTTPS. When
  `httpsCertificateArn` is set, **all** HTTP `:80` traffic redirects to the
  HTTPS `:443` listener (`SslPolicy.RECOMMENDED_TLS`); when unset, HTTP
  forwards directly as a demo-only default. Set `httpsCertificateArn` before
  exposing any hostname publicly.
- ALB drops invalid HTTP header fields (`dropInvalidHeaderFields: true`).
- Worker nodes run with a scoped role (EKS worker/CNI/ECR-readonly, S3 limited
  to the screenshots bucket); the Karpenter controller role policies are
  tag-scoped to this cluster/nodepools — see `lib/iam/policies.ts`.

## Known limitations

- ARC runs on runner scale sets (ephemeral runners, JIT-configured):
  controller chart 0.15.1 in `arc-systems`, one `AutoscalingRunnerSet`
  (`healenium`, labels `healenium/linux/arm64`) in `arc-runners`. Runner
  pods use DinD (`containerMode: dind`), so the Kyverno
  `restrict-workload-security` policy deliberately does not cover the
  `arc-runners` namespace for privileged containers.
- Karpenter is on-demand only in the shipped NodePool; add a spot
  NodePool (capacity-type `spot` + `karpenter.sh/capacity-type` requirement)
  if you want interruption-driven savings — the interruption queue and
  EventBridge rules are already wired.
- Helm chart versions are pinned in `lib/versions.ts`; upgrade them
  deliberately and re-run `npm run check:versions`, `scripts/helm-smoke.sh` and
  a staging deploy.
- Synthesizing requires AWS credentials: the VPC and the Route53 zone are
  resolved via CDK context lookups. `npm run verify` works offline, and
  `OFFLINE_SYNTH=true bash scripts/validate.sh` runs a CI-only offline synth
  smoke (never deploy a template synthesized that way).

## Troubleshooting

- **Helm release stuck:** `kubectl get pods -A`, then
  `kubectl describe pod <pod> -n <namespace>`; CDK `HelmDeployments` stack
  events show the underlying `helm` invocation.
- **No nodes / Karpenter not scaling:** `kubectl get nodepools,ec2nodeclasses -A`,
  then `kubectl describe nodepool default` — check subnet discovery tags
  (`karpenter.sh/discovery=<clusterName>`) and that workloads carry
  `node: main` (nodeSelector/labels in chart values and pool template).
- **Database unreachable:** connect from the bastion host with
  `DB_CLUSTER_ENDPOINT=<writer-endpoint> bash scripts/test_db.sh`.
- **Synth fails on lookups:** run `bash scripts/check-aws-identity.sh`, confirm
  `vpcId`/`awsRegion` in `.env`, and re-run `npx cdk synth EKS` to populate
  `cdk.context.json`.

## Estimated running cost (approximate)

Indicative on-demand prices (us-east-1 class, Dec 2026 list prices, rounded).
Your account/region discounts, NAT data processing and usage will differ —
reconcile with Kubecost/CUR (`docs/cost-management.md`):

| Component                                          | 24/7 idle      | Notes                                                                          |
| -------------------------------------------------- | -------------- | ------------------------------------------------------------------------------ |
| EKS control plane + ALB                            | ~$90/mo        | $0.10/h cluster + $0.0225/h ALB + LCU                                          |
| Worker nodes (Karpenter, 1x Graviton 2xlarge idle) | ~$380/mo       | Scales to 0-ish under consolidation when idle capacity allows; spot not priced |
| Aurora (2x db.t4g.medium + storage/IO)             | ~$110/mo       | Writer + reader, Performance Insights                                          |
| Bastion (t4g.small) + S3/KMS/logs                  | ~$15/mo        | Marginal at demo scale                                                         |
| NAT gateway(s) in your existing VPC                | ~$35/mo + data | Not created by this repo; counted here for total-cost honesty                  |

**≈ $550–650/mo** for a permanently-on idle setup. A one-evening demo
(deploy → smoke → destroy, ~6 h) lands around **$10–20**. Karpenter
consolidation and (future) spot NodePools are the main levers below idle.

## Cleanup

```bash
bash scripts/delete_healenium.sh
```

This destroys all stacks created by this project (including the database).
The pre-existing VPC and Route53 zone are not managed here and are left intact.

## Roadmap

Planned platform evolution — quality gates, testability refactor, security
hardening, then GitOps (Argo CD + Image Updater), Kyverno policies, Kubecost
cost visibility and an Istio mesh on the test data path — is tracked in
[docs/ROADMAP.md](docs/ROADMAP.md).

## Contributing

Issues and pull requests are welcome. Please run `npm run verify`,
`bash scripts/helm-smoke.sh` and `OFFLINE_SYNTH=true bash scripts/validate.sh`
before opening a PR.

## License

Licensed under the [Apache License 2.0](LICENSE).

See [CHANGELOG.md](CHANGELOG.md) for release history.
