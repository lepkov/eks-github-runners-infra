import { readFileSync } from 'fs';
import { join } from 'path';
import { loadAll } from 'js-yaml';
import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { EnvironmentConfig } from '../helpers';

export interface ArcSecretProps {
  cluster: Cluster;
  config: EnvironmentConfig;
}

export function addArcSecret(scope: Construct, props: ArcSecretProps) {
  const { cluster, config } = props;

  // ARC is optional: skip the prerequisites and the token secret
  // when no GitHub token is configured.
  if (!config.arcSecret) {
    return;
  }

  // Load ARC secret prerequisites from YAML file (independent of CWD).
  const arcSecretPrerequisites = loadAll(readFileSync(join(__dirname, '..', '..', 'manifests', 'arc.yml'), 'utf8')) as Record<
    string,
    unknown
  >[];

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
      namespace: 'arc-runners',
    },
    type: 'Opaque',
    stringData: {
      github_token: config.arcSecret,
    },
  };

  const arcSecretManifest = new KubernetesManifest(scope, 'ArcSecret', {
    cluster,
    manifest: [arcSecretConfig],
  });

  arcSecretManifest.node.addDependency(arcSecretPrerequisitesManifest);
}
