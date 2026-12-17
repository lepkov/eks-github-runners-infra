import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { loadEnvironmentConfig } from '../helpers';

const envConfig = loadEnvironmentConfig();

export interface DockerSecretProps {
  cluster: Cluster;
}

export function addDockerRegistrySecret(scope: Construct, props: DockerSecretProps) {
  const { cluster } = props;

  // Docker Hub credentials are optional: skip the pull secret when not configured.
  if (!envConfig.dockerUsername || !envConfig.dockerPassword) {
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
              username: envConfig.dockerUsername,
              password: envConfig.dockerPassword,
              email: envConfig.dockerEmail ?? '',
              auth: Buffer.from(`${envConfig.dockerUsername}:${envConfig.dockerPassword}`).toString('base64'),
            },
          },
        })
      ).toString('base64'),
    },
  };

  new KubernetesManifest(scope, 'DockerRegistrySecret', {
    cluster,
    manifest: [dockerRegistrySecret],
  });
}
