import { Stack, StackProps, CfnOutput } from 'aws-cdk-lib';
import {
  Cluster,
  KubernetesVersion,
  EndpointAccess,
  AuthenticationMode,
  AwsAuth,
  AccessPolicy,
  AccessScopeType,
  AccessEntry,
} from 'aws-cdk-lib/aws-eks';
import { Role } from 'aws-cdk-lib/aws-iam';
import { KubectlV37Layer } from '@aws-cdk/lambda-layer-kubectl-v37';
import { Key } from 'aws-cdk-lib/aws-kms';
import { SubnetType, IVpc, Vpc } from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';
import { createVpcCniAddon, createKubeProxyAddon, createCoreDnsAddon, createMetricsServerAddon } from './cluster/addons';
import { addSentinelOneSecret } from './secrets/sentinel-one';
import { addArcSecret } from './secrets/arc';
import { addDatadogSecret } from './secrets/datadog';
import { addDockerRegistrySecret } from './secrets/docker-hub';
import { createNodegroupRole, createBastionHostRole } from './iam/roles';
import { swapKubeCtlReadyBarrier } from './helpers';
import { createBastionHostPolicy, createAlbServiceAccountPolicy } from './iam/policies';
import { loadEnvironmentConfig } from './helpers';

const envConfig = loadEnvironmentConfig();

export interface EksStackProps extends StackProps {}

export class EksStack extends Stack {
  public readonly cluster: Cluster;
  public readonly awsAuth: AwsAuth;
  public readonly clusterNameOutput: CfnOutput;
  public readonly bastionHostRole: Role;
  public readonly nodeGroupRole: Role;
  public readonly vpc: IVpc;

  constructor(scope: Construct, id: string, props: EksStackProps) {
    super(scope, id, props);

    // Import the pre-existing VPC (lookups must run in Stack scope).
    // Other stacks reuse it via eksStack.vpc.
    this.vpc = Vpc.fromLookup(this, 'ExistingVpc', {
      vpcId: envConfig.vpcId,
      isDefault: false,
    });

    // KMS Key for EKS Envelope Encryption with automatic key rotation enabled
    const clusterKmsKey = new Key(this, 'EksKmsKey', {
      enableKeyRotation: true,
      alias: 'alias/eks/healenium-eks',
      description: 'KMS key for EKS envelope encryption',
    });

    // Bastion Host IAM Policy and Role
    const bastionHostPolicy = createBastionHostPolicy(this, 'bastion-mp');
    this.bastionHostRole = createBastionHostRole(this, bastionHostPolicy, 'bastion-role');

    // EKS Cluster with private endpoint access and envelope encryption
    this.cluster = new Cluster(this, 'HealeniumCluster', {
      // Mandatory
      vpc: this.vpc,
      version: KubernetesVersion.V1_37,
      defaultCapacity: 0, // Number of EC2 instances in the cluster
      kubectlLayer: new KubectlV37Layer(this, 'KubectlLayer'),
      // Optional
      clusterName: 'eks',
      endpointAccess: EndpointAccess.PRIVATE, // access to cluster from outside
      vpcSubnets: [{ subnetType: SubnetType.PRIVATE_WITH_EGRESS }], // where control node lives
      placeClusterHandlerInVpc: true, // the cluster handler functions will be placed in the private
      secretsEncryptionKey: clusterKmsKey, // KMS secret for envelope encryption for Kubernetes secrets.
      mastersRole: this.bastionHostRole, // IAM role that will be added to the system:masters Kubernetes RBAC group
      bootstrapClusterCreatorAdminPermissions: true, // granting the cluster admin permissions to the cluster creator role on bootstrapping
      authenticationMode: AuthenticationMode.API_AND_CONFIG_MAP, // the cluster will source authenticated AWS IAM principals from both Amazon EKS access entry APIs and the aws-auth configMap
    });

    swapKubeCtlReadyBarrier(this.cluster);

    // AWS Auth ConfigMap for IAM to Kubernetes RBAC mapping
    this.awsAuth = new AwsAuth(this, 'HealeniumAwsAuth', { cluster: this.cluster });

    this.clusterNameOutput = new CfnOutput(this, 'ClusterNameOutput', {
      value: this.cluster.clusterName,
      exportName: 'ClusterName',
    });

    // EKS Addons with dependency chain
    const vpcCniAddon = createVpcCniAddon(this, this.cluster.clusterName, this.node.tryGetContext('eks-addon-vpc-cni-version'));

    const kubeProxyAddon = createKubeProxyAddon(
      this,
      this.cluster.clusterName,
      this.node.tryGetContext('eks-addon-kube-proxy-version'),
      vpcCniAddon
    );

    const coreDnsAddon = createCoreDnsAddon(
      this,
      this.cluster.clusterName,
      this.node.tryGetContext('eks-addon-coredns-version'),
      kubeProxyAddon
    );

    const metricsServerAddon = createMetricsServerAddon(
      this,
      this.cluster.clusterName,
      this.node.tryGetContext('eks-addon-metrics-server-version'),
      coreDnsAddon
    );

    // Kubernetes secrets for monitoring and security tools
    addSentinelOneSecret(this, { cluster: this.cluster });
    addArcSecret(this, { cluster: this.cluster });
    addDatadogSecret(this, { cluster: this.cluster });
    addDockerRegistrySecret(this, { cluster: this.cluster });

    // BastionHost role to administer EKS
    this.awsAuth.addMastersRole(this.bastionHostRole, `${this.bastionHostRole.roleArn}/{{SessionName}}`);

    // Node Group IAM Role
    this.nodeGroupRole = createNodegroupRole({
      scope: this,
      id: 'eks-node-role',
      awsAuth: this.awsAuth,
    });

    // AWS Load Balancer Controller Service Account with IAM policy
    const albServiceAccount = this.cluster.addServiceAccount('AwsLoadBalancerControllerServiceAccount', {
      name: 'aws-load-balancer-controller',
      namespace: 'kube-system',
    });

    // Attach the required IAM policy
    createAlbServiceAccountPolicy(albServiceAccount.role);
  }
}
