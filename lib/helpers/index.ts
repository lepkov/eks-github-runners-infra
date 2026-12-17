import { Cluster } from 'aws-cdk-lib/aws-eks';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { CfnResource } from 'aws-cdk-lib';
import { config } from 'dotenv';

config(); // Load environment variables

/** Kubernetes minor version deployed by this project. Keep the EKS cluster
 *  version, the kubectl lambda layer package and the EKS-optimized AMI
 *  SSM path in sync with this value. */
export const EKS_KUBERNETES_VERSION = '1.37';

/* Environment configuration interface */
export interface EnvironmentConfig {
  readonly awsAccount: string;
  readonly awsRegion: string;
  readonly envName: string;
  readonly envType: string;
  readonly vpcId: string;
  readonly datadogSecret?: string;
  readonly sentinelOneSecret?: string;
  readonly arcSecret?: string;
  readonly dbName: string;
  readonly dbUsername: string;
  readonly dbPassword: string;
  readonly dbPort: string;
  readonly pgAdminUsername: string;
  readonly route53zoneUrl: string;
  readonly dockerUsername?: string;
  readonly dockerPassword?: string;
  readonly dockerEmail?: string;
  /** Optional private registry used to mirror vendor agents (e.g. SentinelOne). */
  readonly containerRegistryHost?: string;
  readonly containerRegistryUsername?: string;
  readonly containerRegistryPassword?: string;
}

/* Gets an environment variable, with optional default value */
function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key];
  if (!value) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/* Loads environment configuration */
export function loadEnvironmentConfig(): EnvironmentConfig {
  return {
    awsAccount: getEnv('awsAccount'),
    awsRegion: getEnv('awsRegion'),
    envName: getEnv('envName'),
    envType: getEnv('envType', 'development'),
    vpcId: getEnv('vpcId'),
    datadogSecret: process.env['datadogSecret'],
    sentinelOneSecret: process.env['sentinelOneSecret'],
    arcSecret: process.env['arcSecret'],
    dbName: getEnv('dbName'),
    dbUsername: getEnv('dbUsername'),
    dbPassword: getEnv('dbPassword'),
    dbPort: getEnv('dbPort', '5432'),
    pgAdminUsername: getEnv('pgAdminUsername'),
    route53zoneUrl: getEnv('route53zoneUrl'),
    dockerUsername: process.env['dockerUsername'],
    dockerPassword: process.env['dockerPassword'],
    dockerEmail: process.env['dockerEmail'],
    containerRegistryHost: process.env['containerRegistryHost'],
    containerRegistryUsername: process.env['containerRegistryUsername'],
    containerRegistryPassword: process.env['containerRegistryPassword'],
  };
}

/**
 * Swaps the default KubectlReadyBarrier with a StringParameter to avoid circular dependencies
 * This is a workaround for CDK circular dependency issues when using kubectl
 * @param cluster - The EKS cluster to modify
 */
export function swapKubeCtlReadyBarrier(cluster: Cluster): void {
  const kubeCtlReadyBarrierId = 'KubectlReadyBarrier';

  const originalBarrier = cluster.node.findChild(kubeCtlReadyBarrierId) as CfnResource;
  cluster.node.tryRemoveChild(kubeCtlReadyBarrierId);

  const newStringParameter = new StringParameter(cluster, kubeCtlReadyBarrierId, {
    stringValue: originalBarrier['_cfnProperties']['Value'],
  });

  originalBarrier.overrideLogicalId((newStringParameter.node.defaultChild! as CfnResource).logicalId);
}
