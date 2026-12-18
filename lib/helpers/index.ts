import { Cluster } from 'aws-cdk-lib/aws-eks';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { CfnResource } from 'aws-cdk-lib';
import { config } from 'dotenv';
import { EKS_KUBERNETES_VERSION } from '../versions';

config(); // Load environment variables

export { EKS_KUBERNETES_VERSION };

/** Environment configuration, loaded once in bin/deploy.ts and passed to stacks. */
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
  /** GitHub org/user/repo URL for the ARC scale set (githubConfigUrl).
   *  Defaults to the values-file placeholder when unset. */
  readonly arcGithubConfigUrl?: string;
  readonly dockerUsername?: string;
  readonly dockerPassword?: string;
  readonly dockerEmail?: string;
  /** Optional private registry used to mirror vendor agents (e.g. SentinelOne). */
  readonly containerRegistryHost?: string;
  readonly containerRegistryUsername?: string;
  readonly containerRegistryPassword?: string;
  /** Optional pre-existing Secrets Manager ARN with username/password JSON fields.
   *  When set, the database stack imports it instead of rendering dbPassword
   *  into the synthesized template. */
  readonly dbCredentialsSecretArn?: string;
  /** Optional ACM certificate ARN. When set, Network creates an HTTPS :443 listener. */
  readonly httpsCertificateArn?: string;
  /** Deploy Argo CD + Image Updater and let GitOps own workload releases.
   *  When false (default), CDK deploys the workload Helm charts directly. */
  readonly gitopsEnabled: boolean;
  /** Deploy the Kyverno policy engine control plane. */
  readonly kyvernoEnabled: boolean;
  /** Deploy Kubecost cost visibility. */
  readonly kubecostEnabled: boolean;
  /** Deploy the Istio control plane (istiod + gateway charts). */
  readonly istioEnabled: boolean;
  /** Attach cdk-nag AwsSolutionsChecks during synth (CI security job). */
  readonly cdkNagEnabled: boolean;
  /** CI-only: replace VPC/Route53 context lookups with dummy attributes so
   *  `cdk synth` runs offline without AWS credentials. Never enable against
   *  a real account expecting a deployable template. */
  readonly offlineSynth: boolean;
}

/** Alias kept short for stack props. */
export type AppConfig = EnvironmentConfig;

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

function getValidatedEnv(key: string, pattern: RegExp, description: string, defaultValue?: string): string {
  const value = getEnv(key, defaultValue);
  if (!pattern.test(value)) {
    throw new Error(`Invalid environment variable ${key}: expected ${description}`);
  }
  return value;
}

function getBoolFlag(key: string): boolean {
  const value = process.env[key];
  return value !== undefined && ['true', '1', 'yes'].includes(value.trim().toLowerCase());
}

/* Loads and validates environment configuration */
export function loadEnvironmentConfig(): EnvironmentConfig {
  const dbPort = getValidatedEnv('dbPort', /^\d{1,5}$/, 'a TCP port number (1-65535)', '5432');
  const parsedPort = Number(dbPort);
  if (parsedPort < 1 || parsedPort > 65535) {
    throw new Error(`Invalid environment variable dbPort: expected a TCP port number (1-65535)`);
  }

  return {
    awsAccount: getValidatedEnv('awsAccount', /^\d{12}$/, 'a 12-digit AWS account ID'),
    awsRegion: getEnv('awsRegion'),
    envName: getEnv('envName'),
    envType: getEnv('envType', 'development'),
    vpcId: getEnv('vpcId'),
    datadogSecret: process.env['datadogSecret'],
    sentinelOneSecret: process.env['sentinelOneSecret'],
    arcSecret: process.env['arcSecret'],
    dbName: getEnv('dbName'),
    // Validated as an unquoted PostgreSQL identifier to prevent SQL injection in DB schema bootstrap.
    dbUsername: getValidatedEnv('dbUsername', /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/, 'a valid PostgreSQL identifier'),
    dbPassword: getEnv('dbPassword'),
    dbPort,
    pgAdminUsername: getEnv('pgAdminUsername'),
    route53zoneUrl: getEnv('route53zoneUrl'),
    arcGithubConfigUrl: process.env['arcGithubConfigUrl'] || undefined,
    dockerUsername: process.env['dockerUsername'],
    dockerPassword: process.env['dockerPassword'],
    dockerEmail: process.env['dockerEmail'],
    containerRegistryHost: process.env['containerRegistryHost'],
    containerRegistryUsername: process.env['containerRegistryUsername'],
    containerRegistryPassword: process.env['containerRegistryPassword'],
    dbCredentialsSecretArn: process.env['dbCredentialsSecretArn'] || undefined,
    httpsCertificateArn: process.env['httpsCertificateArn'] || undefined,
    gitopsEnabled: getBoolFlag('gitopsEnabled'),
    kyvernoEnabled: getBoolFlag('kyvernoEnabled'),
    kubecostEnabled: getBoolFlag('kubecostEnabled'),
    istioEnabled: getBoolFlag('istioEnabled'),
    cdkNagEnabled: getBoolFlag('cdkNagEnabled'),
    offlineSynth: getBoolFlag('offlineSynth'),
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
