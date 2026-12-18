import { Stack, StackProps, CfnOutput, Duration } from 'aws-cdk-lib';
import { Cluster, KubernetesVersion, EndpointAccess, AuthenticationMode, AwsAuth, ClusterLoggingTypes } from 'aws-cdk-lib/aws-eks';
import { Role, PolicyStatement, Effect, AnyPrincipal, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Rule } from 'aws-cdk-lib/aws-events';
import { SqsQueue } from 'aws-cdk-lib/aws-events-targets';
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
import { EnvironmentConfig, swapKubeCtlReadyBarrier } from './helpers';
import { createBastionHostPolicy, createAlbServiceAccountPolicy, createKarpenterPolicies } from './iam/policies';

export interface EksStackProps extends StackProps {
  readonly config: EnvironmentConfig;
  /** Pre-imported VPC (tests/CI). When omitted, resolved via context lookup,
   *  or via dummy attributes when config.offlineSynth is set. */
  readonly vpc?: IVpc;
}

export class EksStack extends Stack {
  public readonly cluster: Cluster;
  public readonly awsAuth: AwsAuth;
  public readonly clusterNameOutput: CfnOutput;
  public readonly bastionHostRole: Role;
  public readonly nodeGroupRole: Role;
  public readonly vpc: IVpc;
  public readonly karpenterInterruptionQueue: Queue;

  constructor(scope: Construct, id: string, props: EksStackProps) {
    super(scope, id, props);

    const config = props.config;

    // Import the pre-existing VPC (lookups must run in Stack scope).
    // Other stacks reuse it via eksStack.vpc.
    this.vpc =
      props.vpc ??
      (config.offlineSynth
        ? Vpc.fromVpcAttributes(this, 'ExistingVpc', {
            vpcId: config.vpcId,
            availabilityZones: ['eu-west-1a', 'eu-west-1b'],
            publicSubnetIds: ['subnet-offlinepuba', 'subnet-offlinepubb'],
            privateSubnetIds: ['subnet-offlinepriva', 'subnet-offlineprivb'],
          })
        : Vpc.fromLookup(this, 'ExistingVpc', {
            vpcId: config.vpcId,
            isDefault: false,
          }));

    // KMS Key for EKS Envelope Encryption with automatic key rotation enabled
    const clusterKmsKey = new Key(this, 'EksKmsKey', {
      enableKeyRotation: true,
      alias: 'alias/eks/healenium-eks',
      description: 'KMS key for EKS envelope encryption',
    });

    // Karpenter interruption queue (name must equal the cluster name -
    // Karpenter derives the queue name from settings.clusterName).
    const interruptionQueue = (this.karpenterInterruptionQueue = new Queue(this, 'KarpenterInterruptionQueue', {
      queueName: 'eks',
      retentionPeriod: Duration.seconds(300),
      enforceSSL: true,
    }));
    interruptionQueue.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal('events.amazonaws.com'), new ServicePrincipal('sqs.amazonaws.com')],
        actions: ['sqs:SendMessage'],
        resources: [interruptionQueue.queueArn],
      }),
    );
    interruptionQueue.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ['sqs:*'],
        resources: [interruptionQueue.queueArn],
        conditions: { Bool: { 'aws:SecureTransport': 'false' } },
      }),
    );
    const interruptionRules: Array<[string, string, string]> = [
      ['ScheduledChangeRule', 'aws.health', 'AWS Health Event'],
      ['SpotInterruptionRule', 'aws.ec2', 'EC2 Spot Instance Interruption Warning'],
      ['RebalanceRule', 'aws.ec2', 'EC2 Instance Rebalance Recommendation'],
      ['InstanceStateChangeRule', 'aws.ec2', 'EC2 Instance State-change Notification'],
      ['CapacityReservationInterruptionRule', 'aws.ec2', 'EC2 Capacity Reservation Instance Interruption Warning'],
    ];
    for (const [ruleId, source, detailType] of interruptionRules) {
      new Rule(this, ruleId, {
        eventPattern: { source: [source], detailType: [detailType] },
      }).addTarget(new SqsQueue(interruptionQueue));
    }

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
      // Control-plane logs to CloudWatch (log groups are DESTROY-on-delete via
      // the aspect in bin/deploy.ts). Closes cdk-nag AwsSolutions-EKS2.
      clusterLogging: [
        ClusterLoggingTypes.API,
        ClusterLoggingTypes.AUDIT,
        ClusterLoggingTypes.AUTHENTICATOR,
        ClusterLoggingTypes.CONTROLLER_MANAGER,
        ClusterLoggingTypes.SCHEDULER,
      ],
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
      vpcCniAddon,
    );

    const coreDnsAddon = createCoreDnsAddon(
      this,
      this.cluster.clusterName,
      this.node.tryGetContext('eks-addon-coredns-version'),
      kubeProxyAddon,
    );

    createMetricsServerAddon(this, this.cluster.clusterName, this.node.tryGetContext('eks-addon-metrics-server-version'), coreDnsAddon);

    // Kubernetes secrets for monitoring and security tools
    addSentinelOneSecret(this, { cluster: this.cluster, config });
    addArcSecret(this, { cluster: this.cluster, config });
    addDatadogSecret(this, { cluster: this.cluster, config });
    addDockerRegistrySecret(this, { cluster: this.cluster, config });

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

    // Karpenter controller service account (IRSA). The chart runs with
    // serviceAccount.create=false and this pre-created account; node
    // instances use nodeGroupRole via the EC2NodeClass role field.
    const karpenterServiceAccount = this.cluster.addServiceAccount('KarpenterControllerServiceAccount', {
      name: 'karpenter',
      namespace: 'kube-system',
    });
    createKarpenterPolicies(karpenterServiceAccount.role, this.nodeGroupRole, 'eks', interruptionQueue.queueArn);
  }
}
