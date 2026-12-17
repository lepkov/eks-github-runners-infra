# EKS GitHub Runners Infrastructure

![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)
![Kubernetes](https://img.shields.io/badge/kubernetes-1.37-326ce5.svg)
![AWS CDK](https://img.shields.io/badge/aws--cdk-2.279-ff9900.svg)
![Node](https://img.shields.io/badge/node-%3E%3D22-83cd29.svg)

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
    gh[GitHub workflow<br/>triggers runner job] --> arc[ARC controller<br/>actions-runner-system]
    arc --> nodes[EKS worker nodes<br/>AL2023 ARM64 / Graviton<br/>Cluster Autoscaler 1-4]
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
| `NodeGroup`                                                                                                             | Self-managed node group via launch template (EKS-optimized AL2023 ARM64 AMI from the AWS SSM public parameter), 1-4 nodes, Cluster Autoscaler ASG tags                                                                                                      |
| `Network`                                                                                                               | Internet-facing ALB, target groups for pgAdmin / Healenium proxy / backend, host-header listener rules (`pgadmin.`, `hlm-proxy.`, `hlm.` subdomains of your zone), Route53 records                                                                          |
| `HelmDeployments`                                                                                                       | Pinned Helm releases: Cluster Autoscaler 9.61.0, cert-manager v1.21.3, AWS Load Balancer Controller 3.8.0, Datadog 3.286.1, ARC 0.23.7, Healenium 2.1.9, Selenium Grid 0.66.0, pgAdmin 1.72.0, SentinelOne agent 26.3.1                                     |
| Optional platform components (`gitopsEnabled` / `kyvernoEnabled` / `kubecostEnabled` / `istioEnabled`, all default off) | Argo CD 10.20.12 + Image Updater 1.5.3 (GitOps delivery, see `docs/gitops.md`), Kyverno 3.9.2 policies in `policies/`, Kubecost 2.9.7 (see `docs/cost-management.md`), Istio istiod/gateway 1.32.2 with mesh config in `manifests/istio/`                   |
| `S3`                                                                                                                    | Private, SSL-enforced bucket for screenshots                                                                                                                                                                                                                |
| `Manifests`                                                                                                             | `TargetGroupBinding` manifests wiring EKS Services to the ALB target groups                                                                                                                                                                                 |

Healenium images are pinned to the upstream chart defaults
(`hlm-backend 3.4.10`, `hlm-proxy 2.1.9`, `hlm-selector-imitator 1.6`).
Newer Docker Hub images exist (backend 4.0.0 / proxy 2.3.0, Nov 2026) but are
not yet referenced by the upstream chart — bump the tags in
`helm/values/healenium.yaml` together with a chart update.

## Prerequisites

1. **AWS account** with permissions for EKS, RDS/Aurora, EC2, ELB, Route53, IAM, KMS, S3.
2. **Pre-existing VPC** with public and private subnets (NAT egress for private nodes)
   and a **private Route53 hosted zone** for your domain.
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
3. `kubectl get nodes` — nodes are ARM64 and scale from 1 to 4 via Cluster Autoscaler.

To attach runners for your own repositories, customize and apply
`examples/arc-runner-deployment.yaml`:

```bash
kubectl apply -f examples/arc-runner-deployment.yaml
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

- **Node type / scaling:** `lib/node-group-stack.ts` (`InstanceClass.R8G`,
  `InstanceSize.XLARGE2`, `minSize`/`maxSize`/`desiredSize`).
- **Cluster name:** `clusterName: 'eks'` in `lib/eks-stack.ts`. The ASG
  autoscaler tag in `lib/node-group-stack.ts` uses the same literal because
  ASG tag keys cannot contain cross-stack tokens.
- **Kubernetes version:** bump `KubernetesVersion` in `lib/eks-stack.ts`,
  `EKS_KUBERNETES_VERSION` in `lib/helpers/index.ts`, the
  `@aws-cdk/lambda-layer-kubectl-vXX` package, and the Cluster Autoscaler
  chart/app version together.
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
- The ALB listener redirects HTTP to HTTPS, but **no 443 listener/certificate is
  created by default** — add an ACM certificate and HTTPS listener in
  `lib/network-stack.ts` (and point the target groups at it) to terminate TLS.
- The worker node role uses broad AWS managed policies inherited from the
  original deployment — review and scope them down before production use.

## Known limitations

- ARC uses the legacy `actions-runner-controller` chart (0.23.7 /
  `actions.summerwind.dev/v1alpha1` CRDs). The newer
  `gha-runner-scale-set` based ARC is a separate controller and would require
  a migration of the runner deployments.
- Helm chart versions are pinned in `lib/helm-stack.ts`; upgrade them
  deliberately and re-run `scripts/validate.sh` plus a staging deploy.
- Synthesizing requires AWS credentials: the VPC and the Route53 zone are
  resolved via CDK context lookups. `npm run build` and `npm test` work offline;
  full `cdk synth` needs an authenticated AWS account/region/VPC.

## Troubleshooting

- **Helm release stuck:** `kubectl get pods -A`, then
  `kubectl describe pod <pod> -n <namespace>`; CDK `HelmDeployments` stack
  events show the underlying `helm` invocation.
- **No nodes / autoscaler not scaling:** check ASG tags contain
  `k8s.io/cluster-autoscaler/enabled` and `k8s.io/cluster-autoscaler/eks`,
  and that node labels include `node: main`.
- **Database unreachable:** connect from the bastion host with
  `DB_CLUSTER_ENDPOINT=<writer-endpoint> bash scripts/test_db.sh`.
- **Synth fails on lookups:** run `bash scripts/check-aws-identity.sh`, confirm
  `vpcId`/`awsRegion` in `.env`, and re-run `npx cdk synth EKS` to populate
  `cdk.context.json`.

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

Issues and pull requests are welcome. Please run `npm run build`, `npm test`
and `bash scripts/validate.sh` before opening a PR.

## License

Licensed under the [Apache License 2.0](LICENSE).

See [CHANGELOG.md](CHANGELOG.md) for release history.
