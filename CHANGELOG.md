# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Quality gates: ESLint (flat) + Prettier + EditorConfig, GitHub Actions CI
  (lint/format/typecheck/tests, Helm smoke for all pinned charts, Kyverno
  policy tests, offline CDK synth) and a weekly security workflow
  (gitleaks, `npm audit`, report-only cdk-nag/Checkov). `AGENTS.md` encodes
  the repo rules for coding agents.
- Optional platform components behind `.env` flags (default off):
  Argo CD 10.20.12 + Image Updater 1.5.3 GitOps delivery (`gitops/`,
  `scripts/bootstrap-argocd.sh`), Kyverno 3.9.2 policies with
  default-deny NetworkPolicies (`policies/`, CEL migration tracked before
  any bump past 3.9.x), Kubecost 2.9.7 cost visibility
  (`docs/cost-management.md`), Istio 1.32.2 control plane with mesh config
  for the Healenium/Selenium data path (`manifests/istio/`).
- Post-deploy `scripts/smoke-test.sh` and read-only `scripts/status.sh`.
- Karpenter 1.7.0 (OCI) + ARC scale-set controller/runner 0.15.1 replacing
  Cluster Autoscaler and legacy ARC 0.23.7 (including tag-scoped Karpenter
  IAM, SQS interruption queue with EventBridge rules, and `healenium-smoke`
  self-hosted workflow).

### Changed

- Config is loaded once in `bin/deploy.ts` and injected into stacks;
  VPC/Route53 resolution is injectable for tests and offline synth
  (`offlineSynth=true`, CI-only). All chart/Kubernetes versions centralized
  in `lib/versions.ts` (guarded by `scripts/check-versions.mjs`).
- Hardened AWS/CDK/Karpenter baseline: removed redundant
  `ElasticLoadBalancingFullAccess` from LB Controller role, enforced IMDSv2
  (hop limit 1) on Bastion LaunchTemplate and Karpenter `EC2NodeClass`,
  scoped screenshots S3 bucket name to account/region and wired its ARN into
  the node role, validated `awsAccount`/`dbPort`/`dbUsername` (SQL identifier
  guard), fixed Karpenter v1 `EC2NodeClass`/`NodePool` schema and
  `settings.interruptionQueue`, stopped HTTP forwarding when
  `httpsCertificateArn` is set, enabled ALB `dropInvalidHeaderFields` and
  `SslPolicy.RECOMMENDED_TLS`, fixed Datadog secret namespace and
  `createNamespace: true` on workload Helm releases.
- Hardened scripts, NetworkPolicies, GitOps ApplicationSet (`goTemplate: true`,
  sync wave 25 for policies), and CI (pinned security scanner images,
  SHA-256 verification for Kyverno CLI, ShellCheck, concurrency/timeouts,
  PR trigger for secret/dependency scans).

## [1.0.0] - 2026-12-17

Initial public release: a sanitized, modernized version of an internal
production deployment, prepared for publication as a reference implementation.

### Infrastructure

- Amazon EKS **1.37** (private API endpoint, KMS envelope encryption) in an
  existing VPC with public/private subnets.
- Aurora PostgreSQL **18.6** (Graviton writer + reader, encrypted, 7-day backups).
- Self-managed node group on **Amazon Linux 2023 EKS-optimized ARM64** AMI with
  a custom launch template (gp3, IMDSv2 enforced) and Cluster Autoscaler ASG discovery.
- Bastion host (AL2023 ARM64, ASG of one) reachable only via AWS Systems Manager
  Session Manager.
- Internet-facing ALB with host-based routing to pgAdmin and Healenium services
  via Route53 private hosted zone records.
- GitHub Actions self-hosted runners via Actions Runner Controller (ARC),
  Healenium self-healing proxy/backend, Selenium Grid, pgAdmin.
- Optional integrations: Datadog agent and SentinelOne agent (both disabled
  gracefully when their secrets are not configured).

### Components (pinned)

- aws-cdk-lib 2.279.0, CDK CLI 2.1151.0, kubectl layer v37, TypeScript 5.9.3, Node >= 22.
- Helm charts: cluster-autoscaler 9.61.0, cert-manager v1.21.3,
  aws-load-balancer-controller 3.8.0, datadog 3.286.1, actions-runner-controller 0.23.7,
  healenium 2.1.9, selenium-grid 0.66.0, pgadmin4 1.72.0, s1-agent 26.3.1.

### Security / hygiene

- No account IDs, endpoints, internal repository names or credentials in the tree;
  all environment-specific values come from a git-ignored `.env` file.
- Optional integration secrets are only rendered into Kubernetes Secrets when set.
- EKS add-on versions and the node AMI are resolved from AWS at deploy time.
