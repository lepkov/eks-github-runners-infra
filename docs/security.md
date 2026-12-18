# Security model

## Baseline controls (in code today)

- EKS API endpoint private-only; cluster administration via SSM Session
  Manager bastion (no inbound ports anywhere).
- KMS envelope encryption (rotation on) for EKS secrets; RDS storage
  encrypted; EBS gp3 encrypted; IMDSv2 hop-limit 1 on launch templates.
- No public RDS instances or S3 buckets (`BlockPublicAccess.BLOCK_ALL`,
  `enforceSSL`); ALB is the only public entry point.
- Worker-node IAM is action-scoped (ECR read-only, S3 limited to the
  screenshots bucket ARN from the `S3` stack) — see `lib/iam/roles.ts`.
  Karpenter controller policies are tag-scoped to this cluster/nodepools,
  and the AWS Load Balancer Controller role uses only the scoped upstream
  policy (no `ElasticLoadBalancingFullAccess`).
- Optional integration secrets render Kubernetes Secrets only when set;
  with `dbCredentialsSecretArn` the DB password never enters the DB stack
  template (note: CDK-mode Helm values still read `dbPassword` from `.env`).
- CI gates: ESLint/Prettier, ShellCheck, Jest assertion tests on templates,
  Helm smoke, Kyverno policy tests, gitleaks + `npm audit` (PR + weekly
  security workflow), offline `cdk synth`.
- Kyverno audit policies + default-deny NetworkPolicies (`policies/`),
  Istio PERMISSIVE-first mTLS rollout (`manifests/istio/`).

## cdk-nag

Run locally (offline synth, no AWS credentials needed):

```bash
cdkNagEnabled=true offlineSynth=true npx cdk synth
```

or via the weekly `security.yml` workflow (report uploaded as artifact;
the job is intentionally report-only until every finding below is either
fixed or suppressed with a reason in code via `NagSuppressions`).

Accepted-risk candidates to suppress explicitly (verify against current
synth output before adding suppressions — do not bulk-suppress):

| Area                                                       | Expected finding class              | Position                                                                  |
| ---------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------- |
| Custom-resource Lambdas (EKS/KubernetesManifest providers) | DLQ / log-retention / runtime rules | CDK-generated; suppress per construct with reason, or accept report noise |
| S3 screenshots bucket                                      | server-access-logs                  | Demo bucket; enable access logs when promoting to production              |
| Existing VPC resources                                     | flow logs etc.                      | VPC is imported, owned outside this repo                                  |
| IAM `resources: ["*"]` on autoscaler/ELB describe actions  | wildcard resource                   | Required by AWS APIs (discovery calls); actions remain scoped             |

## Threat model (summary, STRIDE per boundary)

| Boundary               | Threat                          | Control                                                                                                              |
| ---------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Internet → ALB         | plaintext/rogue vhost           | `dropInvalidHeaderFields: true`; when `httpsCertificateArn` is set, HTTP redirects all hosts to HTTPS `:443`         |
| ALB → pods             | workload impersonation          | Security groups + NetworkPolicy default-deny (add ALB VPC-CIDR allows before enforce); Istio AuthorizationPolicy     |
| Bastion → cluster API  | credential theft                | SSM Session Manager (no SSH ports), IMDSv2 hop-limit 1, IAM role scoped to EKS describe/list + `AccessKubernetesApi` |
| Pod → Aurora           | lateral movement to DB          | SG allow only from EKS/bastion SGs; NetworkPolicy egress :5432 (tighten cidr post-deploy, see below)                 |
| CI/agent → git         | secret leakage                  | `.env` + `*.local.yaml` git-ignored, gitleaks gate (PR + weekly in `security.yml`)                                   |
| Supply chain → cluster | typosquatted/compromised images | pinned tags everywhere, Kyverno deny `:latest`, SHA-verified CLI downloads, Dependabot, `npm audit` gate             |

## Known accepted risks (demo posture)

1. pgAdmin/Healenium egress NetworkPolicy allows `0.0.0.0/0:5432` because
   the Aurora endpoint IPs are not known in git. Tighten to the resolved
   endpoint IPs after first deploy (documented in the policy file).
2. Without `httpsCertificateArn`, HTTP `:80` forwards host-header rules
   directly without TLS. Set the variable before exposing hostnames publicly.
3. SentinelOne/Datadog/ARC token secrets are rendered from `.env` into
   Kubernetes Secrets via CDK custom resources; values appear in
   synthesized templates. Prefer `dbCredentialsSecretArn`-style imports
   (Phase 2 roadmap) for any long-lived deployment.
4. Argo CD/Kubecost UIs have no built-in authN exposure — bastion
   port-forward only, by design.
5. ARC runner pods (`arc-runners`) run DinD (privileged sidecar by upstream
   design); Kyverno `restrict-workload-security` deliberately excludes
   `arc-runners`. Revisit with `containerMode: kubernetes` runners.
6. Karpenter controller policies are tag-scoped to this cluster/nodepools
   (upstream distillation in `lib/iam/policies.ts`); the two unscoped reads
   (`pricing:GetProducts`, `iam:ListInstanceProfiles`) are upstream-required.

## Reporting

Use GitHub private vulnerability reporting on the repository
(Settings → Security → Private vulnerability reporting). Never post
security findings with live values in public issues.
