import { readFileSync } from 'fs';
import { loadAll } from 'js-yaml';
import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { loadEnvironmentConfig } from '../helpers';

const envConfig = loadEnvironmentConfig();

export interface SentinelOneProps {
  cluster: Cluster;
}

// Secret for SentinelOne agent image pulls from a private registry mirror
// (containerRegistryHost/Username/Password in .env). Public SentinelOne
// installations usually mirror the agent images into their own registry.
export function addSentinelOneSecret(scope: Construct, props: SentinelOneProps) {
  const { cluster } = props;

  // SentinelOne is optional: skip the pull secret when no registry is configured.
  if (!envConfig.containerRegistryHost) {
    return;
  }

  // Load SentinelOne prerequisites from YAML file
  const sentinelOnePrerequisites = loadAll(readFileSync('./manifests/sentinel-one.yml', 'utf8')) as Record<string, any>[];

  const sentinelOnePrerequisitesManifest = new KubernetesManifest(scope, 'SentinelOnePrerequisites', {
    cluster,
    manifest: sentinelOnePrerequisites,
  });

  // Docker config for the private registry mirror
  const dockerConfigJson = {
    auths: {
      [`https://${envConfig.containerRegistryHost}`]: {
        username: envConfig.containerRegistryUsername ?? '',
        password: envConfig.containerRegistryPassword ?? '',
        auth: Buffer.from(
          `${envConfig.containerRegistryUsername ?? ''}:${envConfig.containerRegistryPassword ?? ''}`
        ).toString('base64'),
      },
    },
  };

  const base64EncodedDockerConfigJson = Buffer.from(JSON.stringify(dockerConfigJson)).toString('base64');

  const sentinelOneSecretConfig = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: 's1-pullsecret',
      namespace: 'sentinelone',
    },
    type: 'kubernetes.io/dockerconfigjson',
    data: {
      '.dockerconfigjson': base64EncodedDockerConfigJson,
    },
  };

  const sentinelOneSecretManifest = new KubernetesManifest(scope, 'SentinelOneSecret', {
    cluster,
    manifest: [sentinelOneSecretConfig],
  });

  sentinelOneSecretManifest.node.addDependency(sentinelOnePrerequisitesManifest);
}
