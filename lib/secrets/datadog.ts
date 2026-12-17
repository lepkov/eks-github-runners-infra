import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { loadEnvironmentConfig } from '../helpers';

const envConfig = loadEnvironmentConfig();

export interface DatadogSecretProps {
  cluster: Cluster;
}

export function addDatadogSecret(scope: Construct, props: DatadogSecretProps) {
  const { cluster } = props;

  // Datadog is optional: skip the secret manifest when no API key is configured.
  // The pinned Datadog Helm chart expects the key name `api-key` in this secret.
  if (!envConfig.datadogSecret) {
    return;
  }

  const datadogSecretConfig = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: 'datadog-secret',
      namespace: 'default',
    },
    type: 'Opaque',
    stringData: {
      'api-key': envConfig.datadogSecret,
    },
  };

  new KubernetesManifest(scope, 'DatadogSecretProd', {
    cluster,
    manifest: [datadogSecretConfig],
  });
}
