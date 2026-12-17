import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { EnvironmentConfig } from '../helpers';

export interface DockerSecretProps {
  cluster: Cluster;
  config: EnvironmentConfig;
}

export function addDockerRegistrySecret(scope: Construct, props: DockerSecretProps) {
  const { cluster, config } = props;

  // Docker Hub credentials are optional: skip the pull secret when not configured.
  if (!config.dockerUsername || !config.dockerPassword) {
    return;
  }

  const dockerRegistrySecret = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: 'regcred',
      namespace: 'actions-runner-system',
    },
    type: 'kubernetes.io/dockerconfigjson',
    data: {
      '.dockerconfigjson': Buffer.from(
        JSON.stringify({
          auths: {
            'https://index.docker.io/v1/': {
              username: config.dockerUsername,
              password: config.dockerPassword,
              email: config.dockerEmail ?? '',
              auth: Buffer.from(`${config.dockerUsername}:${config.dockerPassword}`).toString('base64'),
            },
          },
        }),
      ).toString('base64'),
    },
  };

  new KubernetesManifest(scope, 'DockerRegistrySecret', {
    cluster,
    manifest: [dockerRegistrySecret],
  });
}
