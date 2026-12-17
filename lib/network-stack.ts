import { ARecord, RecordTarget, HostedZone } from 'aws-cdk-lib/aws-route53';
import { LoadBalancerTarget } from 'aws-cdk-lib/aws-route53-targets';
import {
  ApplicationLoadBalancer,
  ApplicationTargetGroup,
  ApplicationProtocol,
  TargetType,
  ListenerCondition,
  ListenerAction,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { SubnetType, Port, IVpc } from 'aws-cdk-lib/aws-ec2';
import { Cluster } from 'aws-cdk-lib/aws-eks';
import { CfnOutput, Stack, StackProps, Duration, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { createALBSecurityGroup } from './iam/securitygroups';
import { loadEnvironmentConfig } from './helpers';

const envConfig = loadEnvironmentConfig();

export interface NetworkStackProps extends StackProps {}

export class NetworkStack extends Stack {
  public readonly pgAdminTargetGroupArn: string;
  public readonly hlmProxyTargetGroupArn: string;
  public readonly hlmBackendTargetGroupArn: string;

  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props?: NetworkStackProps) {
    super(scope, id, props);

    const route53ZoneUrl = envConfig.route53zoneUrl;

    const albSecurityGroup = createALBSecurityGroup(this, vpc, 'alb-sg');

    // Create Application Load Balancer
    const applicationLoadBalancer = new ApplicationLoadBalancer(this, 'ALB', {
      vpc,
      internetFacing: true,
      securityGroup: albSecurityGroup,
      loadBalancerName: 'alb',
      vpcSubnets: { subnetType: SubnetType.PUBLIC },
    });

    // Create pgAdmin Target Group
    const pgAdminTargetGroup = new ApplicationTargetGroup(this, 'PgAdminTargetGroup', {
      vpc,
      targetType: TargetType.IP,
      port: 80,
      protocol: ApplicationProtocol.HTTP,
      healthCheck: {
        path: '/misc/ping',
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        healthyHttpCodes: '200-299,300-399',
      },
      targetGroupName: 'pgadmin-tg',
    });

    this.pgAdminTargetGroupArn = pgAdminTargetGroup.targetGroupArn;

    new CfnOutput(this, 'PgAdminTargetGroupArn', {
      value: pgAdminTargetGroup.targetGroupArn,
    });

    // Create Healenium Proxy Target Group
    const hlmProxyTargetGroup = new ApplicationTargetGroup(this, 'HealeniumProxyTargetGroup', {
      vpc,
      targetType: TargetType.IP,
      port: 8085,
      protocol: ApplicationProtocol.HTTP,
      healthCheck: {
        path: '/',
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        healthyHttpCodes: '200-299,300-399',
      },
      targetGroupName: 'proxy-tg',
    });

    this.hlmProxyTargetGroupArn = hlmProxyTargetGroup.targetGroupArn;

    new CfnOutput(this, 'HlmProxyTargetGroupArn', {
      value: hlmProxyTargetGroup.targetGroupArn,
    });

    // Create Healenium Backend Target Group
    const hlmBackendTargetGroup = new ApplicationTargetGroup(this, 'HealeniumBackendTargetGroup', {
      vpc,
      targetType: TargetType.IP,
      port: 7878,
      protocol: ApplicationProtocol.HTTP,
      healthCheck: {
        path: '/',
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        healthyHttpCodes: '200-299,300-399',
      },
      targetGroupName: 'backend-tg',
    });

    this.hlmBackendTargetGroupArn = hlmBackendTargetGroup.targetGroupArn;

    new CfnOutput(this, 'HlmBackendTargetGroupArn', {
      value: hlmBackendTargetGroup.targetGroupArn,
    });

    // Create HTTP Listener with redirect to HTTPS
    const httpListener = applicationLoadBalancer.addListener('HttpListener', {
      port: 80,
      open: true,
      protocol: ApplicationProtocol.HTTP,
      defaultAction: ListenerAction.redirect({
        protocol: 'HTTPS',
        port: '443',
        permanent: true,
      }),
    });

    // Add pgAdmin routing rule
    httpListener.addAction('PgAdminRule', {
      priority: 100,
      conditions: [ListenerCondition.hostHeaders([`pgadmin.${route53ZoneUrl}`])],
      action: ListenerAction.forward([pgAdminTargetGroup]),
    });

    // Add Healenium Proxy routing rule
    httpListener.addAction('HealeniumProxyRule', {
      priority: 200,
      conditions: [ListenerCondition.hostHeaders([`hlm-proxy.${route53ZoneUrl}`])],
      action: ListenerAction.forward([hlmProxyTargetGroup]),
    });

    // Add Healenium Backend routing rule
    httpListener.addAction('HealeniumBackendRule', {
      priority: 300,
      conditions: [ListenerCondition.hostHeaders([`hlm.${route53ZoneUrl}`])],
      action: ListenerAction.forward([hlmBackendTargetGroup]),
    });

    Tags.of(albSecurityGroup).add('Name', 'alb-sg');
    Tags.of(applicationLoadBalancer).add('Name', 'alb');

    // Configure ALB to EKS security group rules
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(80), 'Allow HTTP between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(443), 'Allow HTTPS between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(8085), 'Allow 8085 between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(7878), 'Allow 7878 between ALB and EKS');

    // Lookup private hosted zone in Route53
    const privateHostedZone = HostedZone.fromLookup(this, 'PrivateHostedZone', {
      domainName: route53ZoneUrl,
      privateZone: true,
    });

    // Create DNS A Record for pgAdmin
    new ARecord(this, 'PgAdminARecord', {
      zone: privateHostedZone,
      recordName: 'pgadmin',
      target: RecordTarget.fromAlias(new LoadBalancerTarget(applicationLoadBalancer)),
    });

    // Create DNS A Record for Healenium Proxy
    new ARecord(this, 'HealeniumProxyARecord', {
      zone: privateHostedZone,
      recordName: 'hlm-proxy',
      target: RecordTarget.fromAlias(new LoadBalancerTarget(applicationLoadBalancer)),
    });

    // Create DNS A Record for Healenium Backend
    new ARecord(this, 'HealeniumBackendARecord', {
      zone: privateHostedZone,
      recordName: 'hlm',
      target: RecordTarget.fromAlias(new LoadBalancerTarget(applicationLoadBalancer)),
    });
  }
}
