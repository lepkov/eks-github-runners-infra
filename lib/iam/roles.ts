import { AwsAuth } from 'aws-cdk-lib/aws-eks';
import { Role, CompositePrincipal, ServicePrincipal, ManagedPolicy, PolicyStatement, Effect, CfnRole } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface NodegroupRoleProps {
  scope: Construct;
  id: string;
  awsAuth: AwsAuth;
}

export function createNodegroupRole(props: NodegroupRoleProps): Role {
  const { scope, id, awsAuth } = props;

  const nodegroupRole = new Role(scope, id, {
    assumedBy: new CompositePrincipal(new ServicePrincipal('ec2.amazonaws.com')),
    roleName: 'eks-ng-role',
  });

  // AWS managed policies required for EKS worker nodes (least-privilege set:
  // ECR is read-only, SSM session access is the managed core policy only -
  // the previous S3/SecretsManager/SSM full-access grants were removed).
  const managedPolicyNames = [
    'AmazonEKSWorkerNodePolicy',
    'AmazonEKS_CNI_Policy',
    'AmazonEC2ContainerRegistryReadOnly',
    'CloudWatchAgentServerPolicy',
  ];

  managedPolicyNames.forEach((policyName) => {
    nodegroupRole.addManagedPolicy(ManagedPolicy.fromAwsManagedPolicyName(policyName));
  });

  // Cluster Autoscaler (kube-system service account has no IRSA role in this
  // design, so it acts through the node role): action-scoped ASG policy.
  // Reference: https://github.com/kubernetes-sigs/cluster-autoscaler
  nodegroupRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'autoscaling:DescribeAutoScalingGroups',
        'autoscaling:DescribeAutoScalingInstances',
        'autoscaling:DescribeLaunchConfigurations',
        'autoscaling:DescribeTags',
        'autoscaling:SetDesiredCapacity',
        'autoscaling:TerminateInstanceInAutoScalingGroup',
        'autoscaling:UpdateAutoScalingGroup',
        'ec2:DescribeLaunchTemplateVersions',
        'ec2:DescribeInstanceTypes',
      ],
      resources: ['*'],
    }),
  );

  // Screenshots/reports exchange with the workload bucket only.
  nodegroupRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'],
      resources: ['arn:aws:s3:::screenshots/*'],
    }),
  );
  nodegroupRole.addToPrincipalPolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['s3:ListBucket'],
      resources: ['arn:aws:s3:::screenshots'],
    }),
  );

  // Map IAM role to Kubernetes RBAC for node authentication
  awsAuth.addRoleMapping(nodegroupRole, {
    username: 'system:node:{{EC2PrivateDNSName}}',
    groups: ['system:bootstrappers', 'system:nodes'],
  });

  // Set IAM role path to root
  const cfnRole = nodegroupRole.node.defaultChild as CfnRole;
  cfnRole.addPropertyOverride('Path', '/');

  return nodegroupRole;
}

export function createBastionHostRole(scope: Construct, bastionHostPolicy: ManagedPolicy, roleId: string): Role {
  const bastionHostRole = new Role(scope, roleId, {
    roleName: roleId,
    assumedBy: new ServicePrincipal('ec2.amazonaws.com'),
    managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'), bastionHostPolicy],
  });

  return bastionHostRole;
}
