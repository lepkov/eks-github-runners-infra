import { Stack } from 'aws-cdk-lib';
import { PolicyStatement, Effect, ManagedPolicy, IRole } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

// Create custom IAM role and policies for bastion host
export function createBastionHostPolicy(scope: Construct, title: string): ManagedPolicy {
  const bastionHostPolicy = new ManagedPolicy(scope, title);

  bastionHostPolicy.addStatements(
    new PolicyStatement({
      resources: ['*'],
      actions: [
        'eks:DescribeNodegroup',
        'eks:ListNodegroups',
        'eks:DescribeCluster',
        'eks:ListClusters',
        'eks:AccessKubernetesApi',
        'eks:ListUpdates',
        'eks:ListFargateProfiles',
      ],
      effect: Effect.ALLOW,
      sid: 'EKSReadonly',
    }),
  );

  return bastionHostPolicy;
}

export function createAlbServiceAccountPolicy(serviceAccountRole: IRole): void {
  // Attach the required IAM policy
  serviceAccountRole.addManagedPolicy(ManagedPolicy.fromAwsManagedPolicyName('ElasticLoadBalancingFullAccess'));

  // Official AWS Load Balancer Controller IAM policy: https://github.com/kubernetes-sigs/aws-load-balancer-controller/blob/main/docs/install/iam_policy.json

  // EC2 permissions for describing resources
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'ec2:DescribeAccountAttributes',
        'ec2:DescribeAddresses',
        'ec2:DescribeAvailabilityZones',
        'ec2:DescribeInternetGateways',
        'ec2:DescribeVpcs',
        'ec2:DescribeSubnets',
        'ec2:DescribeSecurityGroups',
        'ec2:DescribeInstances',
        'ec2:DescribeNetworkInterfaces',
        'ec2:DescribeTags',
        'ec2:GetCoipPoolUsage',
        'ec2:DescribeCoipPools',
      ],
      resources: ['*'],
    }),
  );

  // EC2 permissions for security group management
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'ec2:AuthorizeSecurityGroupIngress',
        'ec2:RevokeSecurityGroupIngress',
        'ec2:CreateSecurityGroup',
        'ec2:DeleteSecurityGroup',
      ],
      resources: ['*'],
    }),
  );

  // EC2 permissions for tagging security groups
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['ec2:CreateTags', 'ec2:DeleteTags'],
      resources: ['arn:aws:ec2:*:*:security-group/*'],
      conditions: {
        StringEquals: {
          'ec2:CreateAction': 'CreateSecurityGroup',
          'ec2:DeleteAction': 'DeleteSecurityGroup',
        },
      },
    }),
  );

  // ELB permissions for describing resources
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'elasticloadbalancing:DescribeLoadBalancers',
        'elasticloadbalancing:DescribeLoadBalancerAttributes',
        'elasticloadbalancing:DescribeListeners',
        'elasticloadbalancing:DescribeListenerCertificates',
        'elasticloadbalancing:DescribeSSLPolicies',
        'elasticloadbalancing:DescribeRules',
        'elasticloadbalancing:DescribeTargetGroups',
        'elasticloadbalancing:DescribeTargetGroupAttributes',
        'elasticloadbalancing:DescribeTargetHealth',
        'elasticloadbalancing:DescribeTags',
      ],
      resources: ['*'],
    }),
  );

  // ELB permissions for creating load balancers and target groups
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['elasticloadbalancing:CreateLoadBalancer', 'elasticloadbalancing:CreateTargetGroup'],
      resources: ['*'],
    }),
  );

  // ELB permissions for listener and rule management
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'elasticloadbalancing:CreateListener',
        'elasticloadbalancing:DeleteListener',
        'elasticloadbalancing:CreateRule',
        'elasticloadbalancing:DeleteRule',
      ],
      resources: ['*'],
    }),
  );

  // ELB permissions for tagging
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['elasticloadbalancing:AddTags', 'elasticloadbalancing:RemoveTags'],
      resources: ['arn:aws:elasticloadbalancing:*:*:loadbalancer/app/*', 'arn:aws:elasticloadbalancing:*:*:targetgroup/*'],
    }),
  );

  // ELB permissions for modifying and deleting resources
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'elasticloadbalancing:ModifyLoadBalancerAttributes',
        'elasticloadbalancing:SetIpAddressType',
        'elasticloadbalancing:SetSecurityGroups',
        'elasticloadbalancing:SetSubnets',
        'elasticloadbalancing:DeleteLoadBalancer',
        'elasticloadbalancing:ModifyTargetGroup',
        'elasticloadbalancing:ModifyTargetGroupAttributes',
        'elasticloadbalancing:DeleteTargetGroup',
      ],
      resources: ['*'],
    }),
  );

  // ELB permissions for target registration
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['elasticloadbalancing:RegisterTargets', 'elasticloadbalancing:DeregisterTargets'],
      resources: ['arn:aws:elasticloadbalancing:*:*:targetgroup/*'],
    }),
  );

  // ELB permissions for rule and listener modifications
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['elasticloadbalancing:SetRulePriorities', 'elasticloadbalancing:ModifyListener', 'elasticloadbalancing:ModifyRule'],
      resources: ['*'],
    }),
  );

  // ACM permissions for certificate management
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['acm:ListCertificates', 'acm:DescribeCertificate'],
      resources: ['*'],
    }),
  );

  // IAM permissions for server certificates
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['iam:ListServerCertificates', 'iam:GetServerCertificate'],
      resources: ['*'],
    }),
  );

  // Cognito permissions for user pool client
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['cognito-idp:DescribeUserPoolClient'],
      resources: ['*'],
    }),
  );

  // WAF Regional permissions
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'waf-regional:GetWebACLForResource',
        'waf-regional:GetWebACL',
        'waf-regional:AssociateWebACL',
        'waf-regional:DisassociateWebACL',
      ],
      resources: ['*'],
    }),
  );

  // WAFv2 permissions
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['wafv2:GetWebACLForResource', 'wafv2:GetWebACL', 'wafv2:AssociateWebACL', 'wafv2:DisassociateWebACL'],
      resources: ['*'],
    }),
  );

  // Shield permissions for DDoS protection
  serviceAccountRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['shield:GetSubscriptionState', 'shield:DescribeProtection', 'shield:CreateProtection', 'shield:DeleteProtection'],
      resources: ['*'],
    }),
  );
}

/**
 * Karpenter controller policies, distilled from the upstream Karpenter
 * provider-aws CloudFormation template (NodeLifecycle, IAMIntegration,
 * EKSIntegration, Interruption, ZonalShift and ResourceDiscovery managed
 * policies). All statements stay tag-scoped to this cluster/nodepools.
 */
export function createKarpenterPolicies(role: IRole, nodeRole: IRole, clusterName: string, interruptionQueueArn: string): void {
  const stack = Stack.of(role);
  const partition = stack.partition;
  const region = stack.region;
  const account = stack.account;
  const ec2Regional = (resource: string) => `arn:${partition}:ec2:${region}:*:${resource}/*`;
  const ec2Global = (resource: string) => `arn:${partition}:ec2:::${resource}/*`;
  const instanceProfile = `arn:${partition}:iam::${account}:instance-profile/*`;
  const clusterArn = `arn:${partition}:eks:${region}:${account}:cluster/${clusterName}`;
  const clusterTag = `aws:ResourceTag/kubernetes.io/cluster/${clusterName}`;
  const clusterRequestTag = `aws:RequestTag/kubernetes.io/cluster/${clusterName}`;
  const nodepoolTagLike = { StringLike: { 'aws:ResourceTag/karpenter.sh/nodepool': '*' } };
  const requestTags = {
    StringEquals: {
      [clusterRequestTag]: 'owned',
      'aws:RequestTag/eks:eks-cluster-name': clusterName,
    },
    StringLike: { 'aws:RequestTag/karpenter.sh/nodepool': '*' },
  };
  const instanceResources = [
    ec2Regional('fleet'),
    ec2Regional('instance'),
    ec2Regional('volume'),
    ec2Regional('network-interface'),
    ec2Regional('launch-template'),
    ec2Regional('spot-instances-request'),
  ];

  const statements: PolicyStatement[] = [
    new PolicyStatement({
      sid: 'AllowScopedEC2InstanceAccessActions',
      effect: Effect.ALLOW,
      actions: ['ec2:RunInstances', 'ec2:CreateFleet'],
      resources: [
        ec2Global('image'),
        ec2Global('snapshot'),
        ec2Regional('security-group'),
        ec2Regional('subnet'),
        ec2Regional('capacity-reservation'),
        ec2Regional('placement-group'),
      ],
    }),
    new PolicyStatement({
      sid: 'AllowScopedEC2LaunchTemplateAccessActions',
      effect: Effect.ALLOW,
      actions: ['ec2:RunInstances', 'ec2:CreateFleet'],
      resources: [ec2Regional('launch-template')],
      conditions: { StringEquals: { [clusterTag]: 'owned' }, ...nodepoolTagLike },
    }),
    new PolicyStatement({
      sid: 'AllowScopedEC2InstanceActionsWithTags',
      effect: Effect.ALLOW,
      actions: ['ec2:RunInstances', 'ec2:CreateFleet', 'ec2:CreateLaunchTemplate'],
      resources: instanceResources,
      conditions: requestTags,
    }),
    new PolicyStatement({
      sid: 'AllowScopedResourceCreationTagging',
      effect: Effect.ALLOW,
      actions: ['ec2:CreateTags'],
      resources: instanceResources,
      conditions: {
        StringEquals: {
          [clusterRequestTag]: 'owned',
          'aws:RequestTag/eks:eks-cluster-name': clusterName,
          'ec2:CreateAction': ['RunInstances', 'CreateFleet', 'CreateLaunchTemplate'],
        },
        StringLike: { 'aws:RequestTag/karpenter.sh/nodepool': '*' },
      },
    }),
    new PolicyStatement({
      sid: 'AllowScopedResourceTagging',
      effect: Effect.ALLOW,
      actions: ['ec2:CreateTags'],
      resources: [ec2Regional('instance')],
      conditions: {
        StringEquals: { [clusterTag]: 'owned' },
        StringEqualsIfExists: { 'aws:RequestTag/eks:eks-cluster-name': clusterName },
        'ForAllValues:StringEquals': {
          'aws:TagKeys': ['eks:eks-cluster-name', 'karpenter.sh/nodeclaim', 'Name'],
        },
        ...nodepoolTagLike,
      },
    }),
    new PolicyStatement({
      sid: 'AllowScopedDeletion',
      effect: Effect.ALLOW,
      actions: ['ec2:TerminateInstances', 'ec2:RebootInstances', 'ec2:DeleteLaunchTemplate'],
      resources: [ec2Regional('instance'), ec2Regional('launch-template')],
      conditions: { StringEquals: { [clusterTag]: 'owned' }, ...nodepoolTagLike },
    }),
    new PolicyStatement({
      sid: 'AllowPassingInstanceRole',
      effect: Effect.ALLOW,
      actions: ['iam:PassRole'],
      resources: [nodeRole.roleArn],
      conditions: { StringEquals: { 'iam:PassedToService': ['ec2.amazonaws.com', 'ec2.amazonaws.com.cn'] } },
    }),
    new PolicyStatement({
      sid: 'AllowScopedInstanceProfileCreationActions',
      effect: Effect.ALLOW,
      actions: ['iam:CreateInstanceProfile'],
      resources: [instanceProfile],
      conditions: {
        StringEquals: {
          [clusterRequestTag]: 'owned',
          'aws:RequestTag/eks:eks-cluster-name': clusterName,
          'aws:RequestTag/topology.kubernetes.io/region': region,
        },
        StringLike: { 'aws:RequestTag/karpenter.k8s.aws/ec2nodeclass': '*' },
      },
    }),
    new PolicyStatement({
      sid: 'AllowScopedInstanceProfileTagActions',
      effect: Effect.ALLOW,
      actions: ['iam:TagInstanceProfile'],
      resources: [instanceProfile],
      conditions: {
        StringEquals: {
          [clusterTag]: 'owned',
          'aws:ResourceTag/topology.kubernetes.io/region': region,
          [clusterRequestTag]: 'owned',
          'aws:RequestTag/eks:eks-cluster-name': clusterName,
          'aws:RequestTag/topology.kubernetes.io/region': region,
        },
        StringLike: {
          'aws:ResourceTag/karpenter.k8s.aws/ec2nodeclass': '*',
          'aws:RequestTag/karpenter.k8s.aws/ec2nodeclass': '*',
        },
      },
    }),
    new PolicyStatement({
      sid: 'AllowScopedInstanceProfileActions',
      effect: Effect.ALLOW,
      actions: ['iam:AddRoleToInstanceProfile', 'iam:RemoveRoleFromInstanceProfile', 'iam:DeleteInstanceProfile'],
      resources: [instanceProfile],
      conditions: {
        StringEquals: {
          [clusterTag]: 'owned',
          'aws:ResourceTag/topology.kubernetes.io/region': region,
        },
        StringLike: { 'aws:ResourceTag/karpenter.k8s.aws/ec2nodeclass': '*' },
      },
    }),
    new PolicyStatement({
      sid: 'AllowAPIServerEndpointDiscovery',
      effect: Effect.ALLOW,
      actions: ['eks:DescribeCluster'],
      resources: [clusterArn],
    }),
    new PolicyStatement({
      sid: 'AllowInterruptionQueueActions',
      effect: Effect.ALLOW,
      actions: ['sqs:DeleteMessage', 'sqs:GetQueueUrl', 'sqs:ReceiveMessage'],
      resources: [interruptionQueueArn],
    }),
    new PolicyStatement({
      sid: 'AllowZonalShiftStatusReadOnly',
      effect: Effect.ALLOW,
      actions: ['arc-zonal-shift:GetManagedResource'],
      resources: ['*'],
      conditions: { StringEquals: { 'arc-zonal-shift:ResourceIdentifier': clusterArn } },
    }),
    new PolicyStatement({
      sid: 'AllowRegionalReadActions',
      effect: Effect.ALLOW,
      actions: [
        'ec2:DescribeCapacityReservations',
        'ec2:DescribeImages',
        'ec2:DescribeInstances',
        'ec2:DescribeInstanceStatus',
        'ec2:DescribeInstanceTypeOfferings',
        'ec2:DescribeInstanceTypes',
        'ec2:DescribeLaunchTemplates',
        'ec2:DescribePlacementGroups',
        'ec2:DescribeSecurityGroups',
        'ec2:DescribeSpotPriceHistory',
        'ec2:DescribeSubnets',
      ],
      resources: ['*'],
      conditions: { StringEquals: { 'aws:RequestedRegion': region } },
    }),
    new PolicyStatement({
      sid: 'AllowSSMReadActions',
      effect: Effect.ALLOW,
      actions: ['ssm:GetParameter'],
      resources: [`arn:${partition}:ssm:${region}::parameter/aws/service/*`],
    }),
    new PolicyStatement({
      sid: 'AllowPricingReadActions',
      effect: Effect.ALLOW,
      actions: ['pricing:GetProducts'],
      resources: ['*'],
    }),
    new PolicyStatement({
      sid: 'AllowUnscopedInstanceProfileListAction',
      effect: Effect.ALLOW,
      actions: ['iam:ListInstanceProfiles'],
      resources: ['*'],
    }),
    new PolicyStatement({
      sid: 'AllowInstanceProfileReadActions',
      effect: Effect.ALLOW,
      actions: ['iam:GetInstanceProfile'],
      resources: [instanceProfile],
    }),
  ];

  for (const statement of statements) {
    role.addToPrincipalPolicy(statement);
  }
}
