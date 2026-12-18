#!/usr/bin/env bash
# One-time GitOps bootstrap (run from the bastion host or a workstation with
# kubectl access to the cluster, after deploying with gitopsEnabled=true):
#
#   1. Resolves the Aurora endpoint from the DB CloudFormation stack output
#      (or $DB_CLUSTER_ENDPOINT when set).
#   2. Generates git-ignored credential overlays helm/values/*.local.yaml
#      (mode 0600) from .env for reference / pushing to a private config repo.
#      NOTE: Argo CD reads $values from Git, so local git-ignored files are
#      not visible to Argo CD directly - use a private config repo or External
#      Secrets Operator / SealedSecrets (see docs/gitops.md).
#   3. Labels Istio-injection namespaces when istioEnabled=true in .env.
#   4. Applies the app-of-apps root Application (gitops/root-application.yaml).
#
# Image Updater write-back credential (one-time, out-of-band):
#   kubectl -n argocd create secret generic argocd-image-updater-git \
#     --from-literal=username=<git-user> \
#     --from-file=sshPrivateKey=./id_ed25519
# (create only the key type your forge requires; never commit the secret)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
else
  echo "ERROR: .env not found in $ROOT_DIR (cp .env.example .env first)" >&2
  exit 1
fi

command -v kubectl >/dev/null || { echo "ERROR: kubectl not found" >&2; exit 1; }
command -v python3 >/dev/null || { echo "ERROR: python3 is required to render overlays" >&2; exit 1; }

DB_ENDPOINT="${DB_CLUSTER_ENDPOINT:-}"
if [ -z "$DB_ENDPOINT" ]; then
  DB_ENDPOINT=$(aws cloudformation describe-stacks \
    --stack-name DB \
    --region "${awsRegion:-us-east-1}" \
    --query "Stacks[0].Outputs[?OutputKey=='DbClusterEndpoint'].OutputValue" \
    --output text 2>/dev/null || true)
fi
if [ -z "$DB_ENDPOINT" ] || [ "$DB_ENDPOINT" = "None" ]; then
  echo "ERROR: cannot resolve Aurora endpoint. Set DB_CLUSTER_ENDPOINT or deploy the DB stack first." >&2
  exit 1
fi

echo "Rendering credential overlays for DB endpoint $DB_ENDPOINT ..."
python3 - "$ROOT_DIR" "$DB_ENDPOINT" <<'PY'
import json
import os
import sys

root, endpoint = sys.argv[1], sys.argv[2]
values_dir = os.path.join(root, "helm", "values")
os.makedirs(values_dir, exist_ok=True)

def write(name, text):
    path = os.path.join(values_dir, name)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(f"  wrote helm/values/{name} (mode 0600, git-ignored)")

write("healenium.local.yaml", f"""postgresql:
  endpoint:
    address: {json.dumps(endpoint)}
    port: {int(os.environ.get("dbPort", "5432"))}
    user: {json.dumps(os.environ["dbUsername"])}
    dbName: {json.dumps(os.environ["dbName"])}
    schema: "healenium"
    password: {json.dumps(os.environ["dbPassword"])}
""")

servers = json.dumps({"Servers": {"1": {
    "Name": os.environ["dbName"],
    "Group": "Servers",
    "Username": os.environ["dbUsername"],
    "Host": endpoint,
    "Port": int(os.environ.get("dbPort", "5432")),
    "SSLMode": "require",
    "MaintenanceDB": "postgres",
}}})
write("pgadmin.local.yaml", f"""env:
  email: {json.dumps(os.environ["pgAdminUsername"])}
  password: {json.dumps(os.environ["dbPassword"])}
serverDefinitions:
  enabled: true
  servers: {json.dumps(servers)}
""")

write("sentinelone.local.yaml", f"""secrets:
  site_key:
    value: {json.dumps(os.environ.get("sentinelOneSecret", ""))}
""")
PY

is_true() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    true|1|yes) return 0 ;;
    *) return 1 ;;
  esac
}

if is_true "${istioEnabled:-false}"; then
  echo "Enabling Istio sidecar injection on healenium/selenium/pgadmin namespaces..."
  for ns in healenium selenium pgadmin; do
    kubectl label namespace "$ns" istio-injection=enabled --overwrite || true
  done
fi

echo "Applying Argo CD root Application..."
kubectl apply -f gitops/root-application.yaml

echo "Bootstrap complete. Ensure credential overlays are delivered via a private config repo or ESO/SealedSecrets (see docs/gitops.md)."
echo "Watch sync with:"
echo "  argocd app list   (or: kubectl get applications -n argocd -w)"
