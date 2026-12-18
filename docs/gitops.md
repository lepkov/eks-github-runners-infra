# GitOps delivery (Argo CD + Image Updater)

Active when `gitopsEnabled=true` in `.env`. Default `false` = CDK deploys
workload Helm charts directly (legacy path, identical templates to v1.0.0).

## Ownership matrix

| Component                               | CDK mode (default)       | GitOps mode                                           |
| --------------------------------------- | ------------------------ | ----------------------------------------------------- |
| EKS cluster, IAM, add-ons               | CDK (`EKS` stack)        | CDK (unchanged)                                       |
| ALB / Route53 / target groups           | CDK (`Network`)          | CDK (unchanged)                                       |
| Karpenter, cert-manager, LB Controller  | CDK (`HelmDeployments`)  | CDK bootstrap (unchanged)                             |
| Argo CD + Image Updater                 | —                        | CDK bootstrap charts                                  |
| ARC scale-set controller (CRDs/RBAC)    | CDK bootstrap            | CDK bootstrap (unchanged, owns CRDs)                  |
| ARC AutoscalingRunnerSet, Selenium Grid | CDK                      | Argo CD (`arc-scale-set.yaml`, `workloads.yaml`)      |
| Healenium, pgAdmin, SentinelOne         | CDK                      | Argo CD with generated `*.local.yaml` overlays        |
| Datadog                                 | CDK                      | Argo CD (secret pre-created by CDK)                   |
| Kyverno control plane                   | CDK if `kyvernoEnabled`  | CDK if `kyvernoEnabled`; policies via Argo            |
| Kyverno policies + NetworkPolicies      | —                        | Argo CD (`policies/`)                                 |
| Kubecost                                | CDK if `kubecostEnabled` | CDK if `kubecostEnabled` (cost plane stays CDK-owned) |
| Istio control plane                     | CDK if `istioEnabled`    | CDK if `istioEnabled`; mesh CRs via Argo              |

Why Healenium/pgAdmin/SentinelOne need overlays: their Helm values embed the
Aurora endpoint and credentials, which CDK used to inject from `.env`.
`scripts/bootstrap-argocd.sh` renders those values locally into git-ignored
`helm/values/*.local.yaml` files (mode `0600`) so no secret enters this public
repo. **Important:** Argo CD clones `$values` from Git, so local git-ignored
files are **not** visible to Argo CD directly. Before syncing those three
Applications in production, either push the overlays to a separate private
config repository or replace them with External Secrets Operator /
SealedSecrets / SOPS.

## Bootstrap (one time, after `cdk deploy` with gitopsEnabled=true)

```bash
bash scripts/bootstrap-argocd.sh
```

The script resolves the DB endpoint (CFN output `DbClusterEndpoint` of the
`DB` stack, or `$DB_CLUSTER_ENDPOINT`), renders overlays (needs `python3`),
labels Istio namespaces when enabled, and applies
`gitops/root-application.yaml`. It also prints the Image Updater credential
command — create the `argocd-image-updater-git` secret out-of-band
(SSH deploy key recommended) before expecting image write-backs.

Sync behaviour: `automated.prune=false`, `selfHeal=true` for platform apps.
Merging to `main` deploys; `git revert` rolls back.

## Image Updater contract

Only the Healenium Application carries Image Updater annotations
(`gitops/applications/healenium.yaml`): three images tracked by semver
regex within their current major lines, written back via the custom
`helm.image-name`/`helm.image-tag` paths (`hlmbackend.*`, `hlmproxy.*`,
`imitator.*`). Platform controllers are excluded on purpose — they move by
deliberate chart-version PRs (`lib/versions.ts` + `npm run check:versions`).

A new Healenium tag therefore arrives as a git change that must pass CI
(helm smoke, Kyverno tests) before Argo CD syncs it. Bumping across a major
backend version (e.g. 3.x → 4.x) requires widening `allow-tags` and a manual
values review — the regex is the guard rail, not a suggestion.

## Drills

- **Drift:** `kubectl -n healenium edit deploy hlm-backend` → Argo CD
  self-heals within the reconciliation interval; recorded in
  `scripts/smoke-test.sh` expectations.
- **Rollback:** `git revert <commit>` + Argo sync; verify with
  `argocd app wait healenium --sync --health` from the bastion.
- **UI access:** Argo CD server is ClusterIP-only. From the bastion:
  `kubectl -n argocd port-forward svc/argocd-server 8080:80`.
  Exposing it via ALB requires an auth decision (SSO) — not done by default.
