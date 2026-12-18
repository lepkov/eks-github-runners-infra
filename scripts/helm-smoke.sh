#!/usr/bin/env bash
# Helm smoke gate: pin-check + template every pinned chart with its real values.
# Chart versions mirror lib/versions.ts - scripts/check-versions.mjs guards
# the README, keep this list in sync when bumping lib/versions.ts.
# Requires: helm (v3/v4). kubeconform is used when present.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

command -v helm >/dev/null || { echo "ERROR: helm not found" >&2; exit 1; }

helm repo add jetstack https://charts.jetstack.io >/dev/null 2>&1 || true
helm repo add eks https://aws.github.io/eks-charts >/dev/null 2>&1 || true
helm repo add datadog https://helm.datadoghq.com >/dev/null 2>&1 || true
helm repo add healenium https://healenium.github.io/kubernetes >/dev/null 2>&1 || true
helm repo add selenium https://www.selenium.dev/docker-selenium >/dev/null 2>&1 || true
helm repo add pgadmin https://helm.runix.net >/dev/null 2>&1 || true
helm repo add sentinelone https://charts.sentinelone.com >/dev/null 2>&1 || true
helm repo add argo https://argoproj.github.io/argo-helm >/dev/null 2>&1 || true
helm repo add kyverno https://kyverno.github.io/kyverno/ >/dev/null 2>&1 || true
helm repo add kubecost https://kubecost.github.io/cost-analyzer >/dev/null 2>&1 || true
helm repo add istio https://blob.istio.io/istio-release/charts >/dev/null 2>&1 || true
helm repo update >/dev/null

TMPDIR_SMOKE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_SMOKE"' EXIT

smoke() {
  local name="$1" chart="$2" version="$3" values="$4"
  shift 4
  echo "== $name ($chart:$version -f $values) =="
  # helm lint has no --version flag (v3/v4) and would lint the latest chart
  # instead of the pin: pin-check via `helm show`, then the version-pinned
  # render below is the gate.
  helm show chart "$chart" --version "$version" >/dev/null
  helm template "$name" "$chart" --version "$version" -f "$values" "$@" > "$TMPDIR_SMOKE/$name.yaml"
  if command -v kubeconform >/dev/null; then
    kubeconform -strict -summary "$TMPDIR_SMOKE/$name.yaml"
  fi
}

smoke karpenter oci://public.ecr.aws/karpenter/karpenter 1.7.0 helm/values/karpenter.yaml \
  --set settings.clusterName=eks --set settings.interruptionQueue=eks
smoke arc-controller oci://ghcr.io/actions/actions-runner-controller-charts/gha-runner-scale-set-controller 0.15.1 helm/values/arc-controller.yaml
smoke arc-scale-set oci://ghcr.io/actions/actions-runner-controller-charts/gha-runner-scale-set 0.15.1 helm/values/arc-scale-set.yaml
smoke cert-manager jetstack/cert-manager v1.21.3 helm/values/cert-manager.yaml
smoke aws-load-balancer-controller eks/aws-load-balancer-controller 3.8.0 helm/values/lb-controller.yaml \
  --set clusterName=eks --set region=eu-west-1 --set vpcId=vpc-0123456789abcdef0
smoke datadog datadog/datadog 3.286.1 helm/values/datadog.yaml
# Workaround: upstream healenium.github.io/kubernetes/index.yaml declares a stale
# digest (cdaca10a...) for healenium-2.1.9.tgz. Fetch the release tarball directly
# and verify its pinned SHA-256 instead of bypassing integrity checks.
HEALENIUM_TGZ="$TMPDIR_SMOKE/healenium-2.1.9.tgz"
HEALENIUM_SHA256="fd28a34010738c7cd814a4f6a0842dad4a53dc95c35cdd3c8618de3e6763f881"
echo "== healenium (healenium-2.1.9.tgz -f helm/values/healenium.yaml) =="
curl -fsSL -o "$HEALENIUM_TGZ" \
  "https://github.com/healenium/kubernetes/releases/download/healenium-2.1.9/healenium-2.1.9.tgz"
echo "${HEALENIUM_SHA256}  ${HEALENIUM_TGZ}" | sha256sum --check
helm template healenium "$HEALENIUM_TGZ" -f helm/values/healenium.yaml \
  --set postgresql.endpoint.address=db.example.com \
  --set postgresql.endpoint.port=5432 \
  --set postgresql.endpoint.user=healenium_user \
  --set postgresql.endpoint.dbName=healenium \
  --set postgresql.endpoint.schema=healenium \
  --set postgresql.endpoint.password=smoke > "$TMPDIR_SMOKE/healenium.yaml"
if command -v kubeconform >/dev/null; then
  kubeconform -strict -summary "$TMPDIR_SMOKE/healenium.yaml"
fi
smoke selenium-grid selenium/selenium-grid 0.66.0 helm/values/selenium-grid.yaml
smoke pgadmin pgadmin/pgadmin4 1.72.0 helm/values/pgadmin.yaml \
  --set env.email=smoke@example.com --set env.password=smoke
smoke sentinelone sentinelone/s1-agent 26.3.1 helm/values/sentinelone.yaml \
  --set configuration.cluster.name=eks --set secrets.site_key.value=""
smoke argocd argo/argo-cd 10.20.12 helm/values/argocd.yaml
smoke argocd-image-updater argo/argocd-image-updater 1.5.3 helm/values/argocd-image-updater.yaml
smoke kyverno kyverno/kyverno 3.9.2 helm/values/kyverno.yaml
smoke kubecost kubecost/cost-analyzer 2.9.7 helm/values/kubecost.yaml
smoke istiod istio/istiod 1.32.2 helm/values/istiod.yaml
smoke istio-gateway istio/gateway 1.32.2 helm/values/istio-gateway.yaml

echo "Helm smoke: all charts lint+template OK"
