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
