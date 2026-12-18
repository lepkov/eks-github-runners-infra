#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { BastionHostStack } from '../lib/bastion-host-stack';
import { DatabaseStack } from '../lib/database-stack';
import { EksStack } from '../lib/eks-stack';
import { HelmDeploymentsStack } from '../lib/helm-stack';
import { ManifestsStack } from '../lib/manifests-stack';
import { NetworkStack } from '../lib/network-stack';
import { S3BucketsStack } from '../lib/s3-stack';
import { Tags, RemovalPolicy, Aspects, IAspect, Validations } from 'aws-cdk-lib';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { IConstruct } from 'constructs';
import { AwsSolutionsChecks } from 'cdk-nag';
import { loadEnvironmentConfig } from '../lib/helpers';

// Load and validate environment configuration
const envConfig = loadEnvironmentConfig();

// Environment object for stack props
const env = { account: envConfig.awsAccount, region: envConfig.awsRegion };

// Initialize CDK App
const app = new App();

// Deploy S3 Buckets Stack before EKS so the worker-node role references the bucket ARN directly.
const s3Stack = new S3BucketsStack(app, 'S3', undefined, {
  env,
});

// Deploy EKS Cluster Stack (imports the existing VPC via context lookup)
const eksStack = new EksStack(app, 'EKS', {
  env,
  config: envConfig,
  screenshotsBucketArn: s3Stack.screenshotsBucket.bucketArn,
});

// Deploy Bastion Host Stack
const bastionHostStack = new BastionHostStack(app, 'BastionHost', eksStack.cluster, eksStack.vpc, {
  env,
  bastionHostRole: eksStack.bastionHostRole,
});

// Deploy Aurora PostgreSQL Database Stack
const databaseStack = new DatabaseStack(app, 'DB', eksStack.vpc, {
  env,
  config: envConfig,
  eksSecurityGroup: eksStack.cluster.clusterSecurityGroup,
  bastionHostSecurityGroup: bastionHostStack.bastionHostSecurityGroup,
});

// Karpenter (deployed by the HelmDeployments stack) provisions nodes from
// the NodePool/EC2NodeClass manifests in ManifestsStack - there is no
// separate node-group stack anymore.

// Deploy Network Stack (ALB, Route53)
const networkStack = new NetworkStack(app, 'Network', eksStack.cluster, eksStack.vpc, {
  env,
  config: envConfig,
});

// Deploy Helm Charts Stack
const helmsStack = new HelmDeploymentsStack(app, 'HelmDeployments', eksStack.cluster, eksStack.vpc, {
  env,
  config: envConfig,
  dbClusterEndpoint: databaseStack.dbClusterEndpoint,
  interruptionQueueName: eksStack.karpenterInterruptionQueue.queueName,
});

// Deploy Kubernetes Manifests Stack (TargetGroupBindings + Karpenter
// NodePool/EC2NodeClass). Depends on HelmDeployments so the Karpenter and
// elbv2 CRDs exist before these manifests apply.
const manifestsStack = new ManifestsStack(app, 'Manifests', eksStack.cluster, eksStack.vpc, {
  env,
  pgAdminTargetGroupArn: networkStack.pgAdminTargetGroupArn,
  hlmProxyTargetGroupArn: networkStack.hlmProxyTargetGroupArn,
  hlmBackendTargetGroupArn: networkStack.hlmBackendTargetGroupArn,
  nodeRoleName: eksStack.nodeGroupRole.roleName,
  clusterName: eksStack.cluster.clusterName,
});
manifestsStack.node.addDependency(helmsStack);

// Aspect to apply RemovalPolicy.DESTROY to all LogGroups across the application
class LogGroupRemovalPolicyAspect implements IAspect {
  public visit(node: IConstruct): void {
    if (node instanceof LogGroup) {
      node.applyRemovalPolicy(RemovalPolicy.DESTROY);
    }
  }
}

// Apply the LogGroup removal policy aspect to the entire application
Aspects.of(app).add(new LogGroupRemovalPolicyAspect());

// Optional cdk-nag security checks (CI security job sets cdkNagEnabled=true).
// cdk-nag v3 registers packs as policy validation plugins, not aspects.
if (envConfig.cdkNagEnabled) {
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
}

// Apply standard tags to all resources
Tags.of(app).add('Environment', envConfig.envName);
Tags.of(app).add('EnvironmentType', envConfig.envType);
