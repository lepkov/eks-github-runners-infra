import { IVpc, SecurityGroup, Peer, Port } from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';

export function createBastionHostSecurityGroup(scope: Construct, vpc: IVpc, title: string): SecurityGroup {
  // Locked down bastion host security group to only allow outbound access to port 443
  const bastionSecurityGroup = new SecurityGroup(scope, title, {
    vpc: vpc,
    allowAllOutbound: false,
    securityGroupName: title,
    description: 'Security Group for Healenium Bastion Host',
  });

  // Allow outbound HTTPS traffic only
  bastionSecurityGroup.connections.allowTo(Peer.anyIpv4(), Port.tcp(443), 'Outbound to 443 only');

  return bastionSecurityGroup;
}

export function createALBSecurityGroup(scope: Construct, vpc: IVpc, title: string): SecurityGroup {
  // ALB security group to allow inbound HTTP traffic
  const albSecurityGroup = new SecurityGroup(scope, title, {
    vpc: vpc,
    allowAllOutbound: true,
    securityGroupName: title,
    description: 'ALB security group for public HTTP/HTTPS ingress',
  });

  // Allow inbound HTTP traffic from IPv4 and IPv6
  albSecurityGroup.connections.allowFrom(Peer.anyIpv4(), Port.tcp(80), 'Allow HTTP inbound from IPv4');
  albSecurityGroup.connections.allowFrom(Peer.anyIpv6(), Port.tcp(80), 'Allow HTTP inbound from IPv6');

  return albSecurityGroup;
}
