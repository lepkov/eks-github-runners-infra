import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { EnvironmentConfig } from '../helpers';

export interface DatadogSecretProps {
  cluster: Cluster;
  config: EnvironmentConfig;
}

export function addDatadogSecret(scope: Construct, props: DatadogSecretProps) {
  const { cluster, config } = props;

  // Datadog is optional: skip the secret manifest when no API key is configured.
  // The pinned Datadog Helm chart expects the key name `api-key` in this secret.
  if (!config.datadogSecret) {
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
      'api-key': config.datadogSecret,
    },
  };

  new KubernetesManifest(scope, 'DatadogSecretProd', {
    cluster,
    manifest: [datadogSecretConfig],
  });
}
