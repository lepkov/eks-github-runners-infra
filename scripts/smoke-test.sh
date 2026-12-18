#!/usr/bin/env bash
# Post-deploy smoke test (run where kubectl reaches the cluster, e.g. bastion).
# Best-effort by section: missing optional components are reported, not fatal,
# unless they are enabled in .env.

set -uo pipefail

FAILURES=0

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAILURES=$((FAILURES + 1)); }
skip() { echo "SKIP: $1"; }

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

echo "== Pods =="
if ! PODS_OUTPUT="$(kubectl get pods -A --no-headers 2>&1)"; then
  echo "$PODS_OUTPUT" >&2
  fail "kubectl get pods failed (cluster unreachable or unauthorized)"
elif printf '%s\n' "$PODS_OUTPUT" | grep -E "Error|CrashLoopBackOff|ImagePullBackOff"; then
  fail "pods in Error/CrashLoop/ImagePullBackOff state"
else
  pass "no pods in error state"
fi

echo "== Argo CD (gitopsEnabled=${gitopsEnabled:-false}) =="
if is_true "${gitopsEnabled:-false}"; then
  if command -v argocd >/dev/null; then
    for app in platform healenium selenium-grid arc-scale-set pgadmin; do
      if argocd app wait "$app" --sync --health --timeout 300 >/dev/null 2>&1; then
        pass "argocd app $app synced+healthy"
      else
        fail "argocd app $app not synced/healthy"
      fi
    done
  else
    skip "argocd CLI not found; check: kubectl get applications -n argocd"
    kubectl get applications -n argocd 2>/dev/null || true
  fi
else
  skip "gitops disabled; CDK-managed releases checked via pods above"
fi

echo "== Kyverno policy reports (kyvernoEnabled=${kyvernoEnabled:-false}) =="
if is_true "${kyvernoEnabled:-false}"; then
  if REPORTS_OUTPUT="$(kubectl get policyreport -A --no-headers 2>&1)"; then
    VIOLATIONS="$(printf '%s\n' "$REPORTS_OUTPUT" | awk '{f += $3} END {print f + 0}')"
    echo "PolicyReport fail count: ${VIOLATIONS} (audit phase: review before Enforce)"
    pass "policy reports collected"
  else
    echo "$REPORTS_OUTPUT" >&2
    fail "could not query Kyverno PolicyReports"
  fi
else
  skip "kyverno disabled"
fi

echo "== Istio (istioEnabled=${istioEnabled:-false}) =="
if is_true "${istioEnabled:-false}"; then
  if command -v istioctl >/dev/null; then
    if istioctl analyze --failure-threshold ERROR >/dev/null 2>&1; then
      pass "istioctl analyze clean"
    else
      fail "istioctl analyze reported errors"
    fi
    istioctl proxy-status 2>/dev/null | head -20 || true
  else
    skip "istioctl not found on this host"
  fi
else
  skip "istio disabled"
fi

echo "== Kubecost (kubecostEnabled=${kubecostEnabled:-false}) =="
if is_true "${kubecostEnabled:-false}"; then
  SVC="$(kubectl get svc -n kubecost --no-headers -o name 2>/dev/null | head -1 || true)"
  if [ -n "$SVC" ]; then
    pass "kubecost service present: $SVC (open via port-forward, see docs/cost-management.md)"
  else
    fail "kubecost namespace has no Service"
  fi
else
  skip "kubecost disabled"
fi

echo ""
if [ "$FAILURES" -gt 0 ]; then
  echo "Smoke test FAILED with $FAILURES failure(s)."
  exit 1
fi
echo "Smoke test passed (with any SKIPs noted above)."
