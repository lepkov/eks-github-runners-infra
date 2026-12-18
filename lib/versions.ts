/**
 * Single source of truth for deployed component versions.
 *
 * Keep these three in sync when bumping the Kubernetes minor:
 *  - EKS_KUBERNETES_VERSION (cluster version + EKS-optimized AMI SSM path)
 *  - @aws-cdk/lambda-layer-kubectl-vXX package (lib/eks-stack.ts)
 *  - karpenter chart version (check its K8s compatibility for the minor)
 *
 * `scripts/check-versions.mjs` fails CI when the README version table
 * drifts from this file.
 */
export const EKS_KUBERNETES_VERSION = '1.37';

export const CHART_VERSIONS = {
  karpenter: '1.7.0',
  certManager: 'v1.21.3',
  awsLoadBalancerController: '3.8.0',
  datadog: '3.286.1',
  arcScaleSetController: '0.15.1',
  arcScaleSet: '0.15.1',
  healenium: '2.1.9',
  seleniumGrid: '0.66.0',
  pgadmin: '1.72.0',
  sentinelOne: '26.3.1',
  argoCd: '10.20.12',
  argoCdImageUpdater: '1.5.3',
  // Pinned below 3.10: Kyverno app v1.20 removed execution of legacy
  // kyverno.io/v1 policies (CEL policies.kyverno.io migration required).
  kyverno: '3.9.2',
  kubecost: '2.9.7',
  istiod: '1.32.2',
  istioGateway: '1.32.2',
} as const;
