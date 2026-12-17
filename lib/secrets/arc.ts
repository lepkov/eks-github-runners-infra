import { readFileSync } from 'fs';
import { loadAll } from 'js-yaml';
import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { loadEnvironmentConfig } from '../helpers';

const envConfig = loadEnvironmentConfig();

export interface ArcSecretProps {
  cluster: Cluster;
}

export function addArcSecret(scope: Construct, props: ArcSecretProps) {
  const { cluster } = props;

  // ARC is optional: skip the prerequisites and the token secret
  // when no GitHub token is configured.
  if (!envConfig.arcSecret) {
    return;
  }

  // Load ARC secret prerequisites from YAML file
  const arcSecretPrerequisites = loadAll(readFileSync('./manifests/arc.yml', 'utf8')) as Record<string, any>[];

  const arcSecretPrerequisitesManifest = new KubernetesManifest(scope, 'ArcSecretPrerequisites', {
    cluster,
    manifest: arcSecretPrerequisites,
  });

  // ARC secret configuration
  const arcSecretConfig = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: 'controller-manager',
      namespace: 'actions-runner-system',
    },
    type: 'Opaque',
    stringData: {
      github_token: envConfig.arcSecret,
    },
  };

  const arcSecretManifest = new KubernetesManifest(scope, 'ArcSecret', {
    cluster,
    manifest: [arcSecretConfig],
  });

  arcSecretManifest.node.addDependency(arcSecretPrerequisitesManifest);
}
