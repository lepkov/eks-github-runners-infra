# AGENTS.md — working in this repository

AWS CDK (TypeScript) infrastructure for EKS GitHub Actions runners.
Node >= 22. All versions are pinned in `lib/versions.ts`.

## Hard rules

- **Never commit `.env` or `helm/values/*.local.yaml`** — both are
  git-ignored and carry live credentials. `cp .env.example .env` to start.
- **Never push branch `pre-sanitization-backup`** or any pre-`main` history:
  it contains the former employer's internal names and account IDs.
  `main` holds a single sanitized history; keep it that way.
- **Never print secret values** from `.env` into logs, commits or PR text.
- Every new Helm chart must be pinned in `lib/versions.ts`, added to
  `scripts/helm-smoke.sh`, and mentioned in the README version table
  (`node scripts/check-versions.mjs` enforces the last part).
- No component without a workload, a signal, a gate and a rollback
  (see `docs/ROADMAP.md` operating principles).

## Verify before done

```bash
npm run verify          # format:check + lint + typecheck + unit tests
node scripts/check-versions.mjs
bash scripts/helm-smoke.sh
OFFLINE_SYNTH=true bash scripts/validate.sh   # offline CDK synth smoke
```

`validate.sh` without `OFFLINE_SYNTH=true` needs real AWS credentials
(VPC/Route53 context lookups). `offlineSynth=true` in `.env` is CI-only —
never deploy a template synthesized that way.

## Layout

- `bin/deploy.ts` — app assembly; loads config once, passes `AppConfig` down.
- `lib/` — stacks; `lib/versions.ts` — all pinned versions;
  `lib/helpers/index.ts` — `.env` schema (`EnvironmentConfig`).
- `helm/values/` — chart values; `*.local.yaml` are generated credential
  overlays (see `scripts/bootstrap-argocd.sh`).
- `gitops/` — Argo CD Applications (active when `gitopsEnabled=true`).
- `policies/` — Kyverno ClusterPolicies + curated NetworkPolicies.
- `manifests/istio/` — Istio config CRs (active when `istioEnabled=true`).
- Feature flags (`.env`): `gitopsEnabled`, `kyvernoEnabled`,
  `kubecostEnabled`, `istioEnabled` — all default `false`.

## Architecture invariants

- EKS API endpoint private; admin access only via SSM bastion.
- KMS envelope encryption on the cluster; IMDSv2 on instances.
- No public RDS/S3; ALB is the only public entry point.
- CDK owns AWS + bootstrap (Argo CD root); GitOps owns workloads
  (exceptions with reasons in `docs/gitops.md`).
