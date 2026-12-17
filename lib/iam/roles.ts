import { AwsAuth } from 'aws-cdk-lib/aws-eks';
import { Role, CompositePrincipal, ServicePrincipal, ManagedPolicy, PolicyStatement, CfnRole } from 'aws-cdk-lib/aws-iam';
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

  // Attach AWS managed policies required for EKS worker nodes
  const managedPolicyNames = [
    'AmazonEKSWorkerNodePolicy',
    'AmazonEKS_CNI_Policy',
    'AmazonEC2ContainerRegistryFullAccess',
    'AutoScalingFullAccess',
    'CloudWatchAgentServerPolicy',
    'SecretsManagerReadWrite',
    'AmazonS3FullAccess',
    'AmazonSSMFullAccess',
  ];

  managedPolicyNames.forEach((policyName) => {
    nodegroupRole.addManagedPolicy(ManagedPolicy.fromAwsManagedPolicyName(policyName));
  });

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
