import { CfnAddon } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';

// Creates VPC CNI addon for EKS cluster
export function createVpcCniAddon(scope: Construct, clusterName: string, addonVersion: string): CfnAddon {
  return new CfnAddon(scope, 'VpcCni', {
    addonName: 'vpc-cni',
    resolveConflicts: 'OVERWRITE',
    clusterName: clusterName,
    addonVersion: addonVersion,
  });
}

// Creates Kube Proxy addon for EKS cluster with dependency on VPC CNI
export function createKubeProxyAddon(scope: Construct, clusterName: string, addonVersion: string, dependency: CfnAddon): CfnAddon {
  const kubeProxyAddon = new CfnAddon(scope, 'KubeProxy', {
    addonName: 'kube-proxy',
    resolveConflicts: 'OVERWRITE',
    clusterName: clusterName,
    addonVersion: addonVersion,
  });
  kubeProxyAddon.node.addDependency(dependency);
  return kubeProxyAddon;
}

// Creates CoreDNS addon for EKS cluster with dependency on Kube Proxy
export function createCoreDnsAddon(scope: Construct, clusterName: string, addonVersion: string, dependency: CfnAddon): CfnAddon {
  const coreDnsAddon = new CfnAddon(scope, 'CoreDns', {
    addonName: 'coredns',
    resolveConflicts: 'OVERWRITE',
    clusterName: clusterName,
    addonVersion: addonVersion,
  });
  coreDnsAddon.node.addDependency(dependency);
  return coreDnsAddon;
}

// Creates Metrics Server addon for EKS cluster with dependency on CoreDNS
export function createMetricsServerAddon(scope: Construct, clusterName: string, addonVersion: string, dependency: CfnAddon): CfnAddon {
  const metricsServerAddon = new CfnAddon(scope, 'MetricsServer', {
    addonName: 'metrics-server',
    resolveConflicts: 'OVERWRITE',
    clusterName: clusterName,
    addonVersion: addonVersion,
  });
  metricsServerAddon.node.addDependency(dependency);
  return metricsServerAddon;
}
