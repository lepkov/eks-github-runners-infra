# Roadmap: from deployable infra to a verifiable QA platform

Goal: turn this repository from a deployable AWS CDK snapshot into a product
that can be reviewed, verified and operated like a production platform:
**PR → lint/policy gates → CDK synth → GitOps sync → policy-enforced mesh →
cost-visible test infrastructure**.

## Operating principles (apply to every component below)

1. **No checkbox components.** Every installed chart must name: the workload it
   serves, the signal it produces, the gate that consumes the signal, and the
   rollback/kill switch. If none of those exist, the component is not added.
2. **CDK owns AWS and bootstrap; GitOps owns cluster applications.**
   CDK keeps creating the EKS cluster, IAM, ALB/Route53 wiring and the
   bootstrap set (Load Balancer Controller, Karpenter, ARC controller, Argo CD root).
   Everything else progressively moves to Argo CD Applications in git.
3. **Audit before enforce** for every new policy/mesh feature: report first,
   flip to enforce only after a clean audit on a real deploy.
4. **Pinned everything.** Chart versions, image tags and the Kubernetes
   version live in one place (`lib/versions.ts`, Phase 1) and are rendered
   in CI before merge.
5. **No secrets in git.** Tokens and registry/CUR credentials stay in
   git-ignored `.env`, AWS Secrets Manager, or out-of-band Kubernetes secrets.
6. **Labels are the contract.** `app.kubernetes.io/name`, `component`,
   `environment`, `owner`, `cost-center` labels are required by Kyverno,
   consumed by Kubecost allocations and referenced by Istio policies.

Baseline today (post-v1.0.0, code-only): EKS 1.37, Aurora PostgreSQL 18.6,
Karpenter-provisioned Graviton nodes, ARC runner scale sets, CDK-deployed Helm
releases (Healenium 2.1.9, Selenium Grid 0.66.0, pgAdmin 1.72.0,
optional Datadog/SentinelOne), bastion via SSM. (v1.0.0 shipped legacy ARC
0.23.7 + Cluster Autoscaler — see CHANGELOG.)

---

## Phase 0 — Quality and security gates (90–120 min)

1. ESLint (flat config, typescript-eslint) + Prettier + EditorConfig +
   `.nvmrc`; scripts `lint`, `format:check`, `typecheck`, `verify`.
2. GitHub Actions CI: Node 22, `npm ci`, lint → format:check → typecheck →
   test; `actionlint`, `yamllint`, `shellcheck` for `scripts/*.sh`.
3. Supply-chain gates: gitleaks (`.gitleaks.toml`), `npm audit --omit=dev`
   as a failing gate, Dependabot (`npm` + `github-actions`); chart pins live
   in `lib/versions.ts` and are checked by `scripts/check-versions.mjs`.
4. Helm smoke in CI (`scripts/helm-smoke.sh`): `helm lint` +
   `helm template` + kubeconform for every chart with its real values file.
5. `AGENTS.md`: verify commands, architecture invariants, hard bans
   (no `.env` in git, never push `pre-sanitization-backup`).

Done when: a broken YAML, a leaked-looking secret or a lint error fails CI
before it can reach a deploy.

## Phase 1 — Testability refactor (3–4 h)

1. Config DI: `loadEnvironmentConfig()` once in `bin/deploy.ts`, pass an
   `AppConfig` object into every stack; remove module-level env reads.
2. Optional `IVpc` / `IHostedZone` stack props: production uses context
   lookups in `bin`, tests pass `fromVpcAttributes` /
   `fromHostedZoneAttributes` doubles → offline `cdk synth` in CI.
3. `lib/versions.ts`: single source for Kubernetes, chart and image versions;
   a check script fails when the README version table drifts from code.
4. `tsconfig.json`: `noEmit` (or `outDir: dist`) so `tsc` stops emitting
   `lib/*.js` / `test/*.js` next to sources.
5. Assertion tests with `aws-cdk-lib/assertions`: private API endpoint, KMS
   encryption, IMDSv2, no public DB/S3, security-group shape, mandatory tags.
   Optional: Zod schema for `.env` validation with actionable error messages.

Done when: CI synthesizes all stacks with no AWS credentials and asserts the
security-critical properties of every template.

## Phase 2 — Security hardening (~1 day)

1. cdk-nag `AwsSolutionsChecks` during synth; suppressions only as a reviewed
   table in `docs/security.md`.
2. Least-privilege IAM: scope the worker-node role (remove
   `AmazonS3FullAccess` / `SecretsManagerReadWrite` broad grants in favour of
   the screenshots bucket and ECR pull ARNs); take the Load Balancer
   Controller policy from upstream instead of the hand-copied subset.
3. Optional HTTPS edge: ACM certificate + 443 listener, optional WAF
   association, ALB access logs — all behind config flags, default off.
4. Secrets out of CloudFormation templates: AWS Secrets Manager references /
   External Secrets Operator instead of plaintext `stringData` from `.env`.
5. `docs/security.md`: STRIDE threat model mapped to Well-Architected.

Done when: `cdk synth` is nag-clean (or every suppression is justified in
writing) and no credential value appears in a synthesized template.

## Phase 3 — GitOps foundation: Argo CD + Image Updater (1.5–2 days)

Snapshot to pin at implementation: `argo-cd` chart 10.20.12 (app v3.6.6),
`argocd-image-updater` chart 1.5.3 (app v1.5.1).

### How it is actually used

- **Argo CD becomes the delivery mechanism for cluster applications.**
  CDK bootstraps Argo CD and an `app-of-apps` root `Application` pointing at
  `gitops/`. An `ApplicationSet` generates one `Application` per platform app
  (ARC, Healenium, Selenium Grid, pgAdmin, optional Datadog/SentinelOne) with
  sync waves: cert-manager/Kyverno first, workloads after, pgAdmin last.
  Merging to `main` is the deployment; `git revert` is the rollback.
- **Image Updater closes the image loop for the test workloads only.**
  Healenium images (`hlm-backend`, `hlm-proxy`, `hlm-selector-imitator`) and
  the ARC runner image are tracked with semver constraints and written back
  to a dedicated branch, so an upstream release lands as a reviewable PR that
  must pass the Phase 0/1 gates (helm render, assertions) before it can sync.
  Platform controllers (Argo CD, Kyverno, Istio) are **excluded** from
  auto-update — those move by deliberate chart-version PRs.
- **Drift is a feature, not a nuisance:** after `selfHeal` is enabled for
  platform apps, a manual `kubectl edit` is reverted by Argo CD — this drill
  is documented and used in the post-deploy smoke test.

### Deliverables

- `helm/values/argocd.yaml`, `helm/values/argocd-image-updater.yaml`
  (pinned, rendered in CI by the Phase 0 helm smoke).
- `gitops/` ApplicationSet + per-app Applications reusing the existing
  `helm/values/*.yaml`; TargetGroupBinding manifests move under GitOps in the
  same change (single owner per Service).
- Image Updater git write-back credential as an out-of-band secret
  (SealedSecrets/ESO); only placeholders and setup runbook in git.
- `scripts/smoke-test.sh` gains `argocd app wait` / sync-status checks.

### Rollback / kill switch

Disable `selfHeal` per Application, or revert the GitOps commit. CDK-managed
releases are removed only after the corresponding Argo Application is healthy.

### Done when

Changing a values file in git is the only way workloads roll out; Image
Updater produces a PR for a new Healenium image tag that passes CI; the
drift drill self-heals.

## Phase 4 — Kyverno policies that run the cluster rules (1 day)

Snapshot to pin: `kyverno` chart 3.9.2 (app v1.19.2) — deliberately below
3.10/v1.20, which removed execution of legacy `kyverno.io/v1` policies.
Migrating these policies to CEL (`policies.kyverno.io` ValidatingPolicy /
MutatingPolicy) is the prerequisite for bumping past 3.9.x; do not bump
the pin without that migration and a green `kyverno test`.

### How it is actually used

Policies live in git (`policies/`), are synced by Argo CD, and start in
**audit mode** (`validationFailureAction: Audit`) for one full deploy cycle:

1. `require-image-tags` — deny empty/`latest` tags in platform namespaces.
   Forces the ARC runner image off `:latest` to the Image-Updater-managed pin.
2. `require-resources` — CPU/memory requests+limits for Healenium, Selenium,
   pgAdmin and runner workloads (the charts already set most; gaps fail audit).
3. `mutate-default-labels` — inject `environment`, `owner=platform`,
   `cost-center=qa-automation`, `managed-by=argocd` where missing. These
   labels are the input contract for Kubecost (Phase 5) and Istio (Phase 6).
4. `restrict-workload-security` — deny privileged pods, `hostPath`,
   `hostNetwork`/`hostPID` outside an explicit `kube-system`/operator
   allowlist; warn on missing `readOnlyRootFilesystem` in audit phase.
5. Shipped default-deny NetworkPolicies (`policies/default-deny-networkpolicies.yaml`,
   DNS egress only) plus curated allows (proxy→backend:7878,
   runners→Selenium hub:4444, pgAdmin→Aurora:5432) in `policies/allow-*.yaml`.
   (Kyverno v1.20 removed legacy generating policies, so defaults ship as
   manifests; validate/mutate policies above still use legacy `kyverno.io/v1`
   and must be migrated to CEL before bumping past chart 3.9.x.)

### Gates and signals

- `kyverno test` with good/bad fixtures in `tests/kyverno/` runs in CI.
- PolicyReports (`kubectl get policyreport -A`) are the audit signal reviewed
  before flipping each policy to `Enforce`; the review outcome is recorded in
  `docs/security.md`.

### Done when

Audit is clean on a real deploy, policies flip to Enforce one by one, and a
fixture pod with `:latest` + no resources is rejected by the webhook.

## Phase 5 — Kubecost cost visibility that drives decisions (0.5–1 day)

Snapshot to pin: `kubecost/cost-analyzer` chart 2.9.7.

### How it is actually used

- Kubecost (with its bundled Prometheus, 7-day retention, sized requests)
  computes allocations from the Phase 4 labels: cost split by namespace
  (`healenium`, `selenium`, `arc-runners`, `pgadmin`) and by
  `app`/`cost-center`.
- **AWS CUR integration is configuration, not a repo secret:** a runbook in
  `docs/cost-management.md` covers enabling CUR to S3 and a least-privilege
  IAM policy (`ce:GetCostAndUsage`, CUR report access) created outside git;
  only placeholder keys go into `helm/values/kubecost.yaml` + a secret
  template. Without CUR, in-cluster allocation still works; the UI then
  shows cluster-scope costs only (stated honestly in the UI runbook).
- **Decisions it feeds:** monthly cost review ritual (template in the same
  runbook), Graviton-vs-x86 node cost comparison after the Phase 1 AMI move,
  and a per-test-run cost estimate: `arc-runners` allocation ÷
  workflow runs in the period (documented heuristic, numbers from the
  owner's account only — no real account data in git).

### Access and safety

UI is `ClusterIP` only by default (`kubectl port-forward` via the bastion,
consistent with the private-endpoint posture). Exposing it via ALB requires
an auth ADR first — Kubecost UI has no built-in authN.

### Done when

Allocation queries return non-zero costs for `healenium` and `selenium`
namespaces, the CUR runbook is executed in the owner's account, and the
monthly review template exists.

## Phase 6 — Istio mesh around the test data path (1–2 days)

Pin the current Istio release line at implementation time (docs show the
v1.32 line; verify the chart distribution — Helm repo vs OCI — then pin
`istiod` + `gateway` chart versions in `lib/versions.ts`).

### How it is actually used

Scope is deliberately the **test data path**, not the whole cluster:

- Sidecar injection (`istio-injection=enabled`) on `healenium`, `selenium`
  and `pgadmin` namespaces only. Runner pods are excluded initially: the
  DinD sidecar model conflicts with strict pod-security policies; revisited
  together with the ARC scale-set migration (Phase 7).
- `PeerAuthentication` **STRICT** mTLS in `healenium`/`selenium`: plain HTTP
  between proxy, backend, imitator and Selenium hub is rejected.
- `AuthorizationPolicy` least-privilege calls: only `hlm-proxy` may reach
  `hlm-backend:7878` and `hlm-selector-imitator:8000`; only runner-namespace
  workloads may reach the Selenium hub `:4444`; default deny.
- `DestinationRule` for `hlm-backend`: ISTIO_MUTUAL, connection-pool limits
  and outlier detection tuned from proxy metrics.
- `VirtualService` for `hlm-backend`: generous timeouts for healing calls
  (sized from observed p95, not guessed); retries only on routes proven
  idempotent (GET locator/metadata calls) — no blanket retries.
- Telemetry: Istio metrics/logs forwarded to the existing optional Datadog
  path or Prometheus; `istioctl analyze` runs in the smoke test.
- ALB stays the edge: TargetGroupBindings keep pointing at the Services.
  Routing ALB → `istio-ingressgateway` is a separate, later change with its
  own drill, so the mesh cannot silently break the public entry path.

### Rollout and kill switch

PERMISSIVE → STRICT per namespace, one namespace at a time, each step
followed by the smoke test. Kill switch: remove the injection label +
rollout restart, or revert the PeerAuthentication to PERMISSIVE in git.

### Done when

`istioctl proxy-config` shows mTLS between proxy and backend, an
unauthorized call (pgAdmin pod → backend) is denied, an authorized
Healenium healing flow succeeds end-to-end, and `istioctl analyze` is clean.

## Phase 7 — Platform differentiators (1–2 days, after GitOps)

1. ARC scale-set migration — **implemented (code-only, Dec 2026)**: legacy
   `actions-runner-controller` chart and `RunnerDeployment` CRDs removed;
   scale-set controller (CDK bootstrap) + `AutoscalingRunnerSet` with
   ephemeral DinD runners (CDK path or Argo Application). Live canary on a
   real cluster still pending first deploy.
2. Karpenter — **implemented (code-only, Dec 2026)**: Cluster Autoscaler and
   the ASG node-group stack replaced by Karpenter (OCI chart 1.7.0,
   tag-scoped IAM policies, interruption queue/EventBridge rules,
   `NodePool`/`EC2NodeClass` in `lib/manifests-stack.ts`). Spot NodePool and
   live cost comparison remain follow-ups.
3. Post-deploy smoke script + cost/policy/mesh status summarized in one
   `make`-free `scripts/status.sh` (Argo sync, PolicyReports, Kubecost
   allocation query, istioctl analyze).
4. Release engineering: tag → changelog entry, SBOM (syft), CI/audit badges.

## Definition of done (every phase)

- `npm run verify` (lint, format, typecheck, test, helm smoke, kyverno test,
  offline synth) is green locally and in CI.
- New chart versions pinned in `lib/versions.ts`; README table updated.
- A documented drill proves the component works (drift self-heal, policy
  rejection, allocation query, mTLS denial) — not just that pods are Running.
- Rollback is a git revert or a named kill switch, written in the phase doc.

## Explicitly not doing

- A Terraform/OpenTofu mirror of the same stack (dilutes the CDK story).
- Cluster-wide Istio ambient mode or ingress replacement before the
  data-path mesh is proven.
- Image Updater auto-updates for platform controllers.
- Public exposure of Argo CD/Kubecost UIs without an auth decision.
- 100% test coverage as a goal; assertions target security invariants.
