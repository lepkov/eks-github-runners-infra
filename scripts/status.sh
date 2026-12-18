#!/usr/bin/env bash
# Read-only platform status summary (run where kubectl reaches the cluster).
# Sections for disabled optional components are skipped, not faked.

set -uo pipefail

is_true() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    true|1|yes) return 0 ;;
    *) return 1 ;;
  esac
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SCRIPT_DIR/../.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/../.env"
  set +a
fi

echo "== Argo CD applications (gitopsEnabled=${gitopsEnabled:-false}) =="
if is_true "${gitopsEnabled:-false}"; then
  kubectl get applications -n argocd 2>/dev/null || echo "argocd namespace not reachable"
else
  echo "skipped (CDK-managed releases)"
fi

echo ""
echo "== Kyverno PolicyReports summary (kyvernoEnabled=${kyvernoEnabled:-false}) =="
if is_true "${kyvernoEnabled:-false}"; then
  kubectl get policyreport -A 2>/dev/null || echo "no PolicyReports yet"
else
  echo "skipped"
fi

echo ""
echo "== Istio proxies (istioEnabled=${istioEnabled:-false}) =="
if is_true "${istioEnabled:-false}" && command -v istioctl >/dev/null; then
  istioctl proxy-status 2>/dev/null || echo "istioctl failed"
else
  echo "skipped"
fi

echo ""
echo "== Namespace costs via Kubecost (kubecostEnabled=${kubecostEnabled:-false}) =="
if is_true "${kubecostEnabled:-false}"; then
  echo "Port-forward then query allocations, e.g.:"
  echo "  kubectl -n kubecost port-forward svc/<kubecost-service> 9099:80 &"
  echo "  curl -s 'http://localhost:9099/model/allocations?window=7d&aggregate=namespace' | head -c 2000"
else
  echo "skipped"
fi
