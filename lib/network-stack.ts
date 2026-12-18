import { ARecord, RecordTarget, HostedZone, IHostedZone } from 'aws-cdk-lib/aws-route53';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { LoadBalancerTarget } from 'aws-cdk-lib/aws-route53-targets';
import {
  ApplicationLoadBalancer,
  ApplicationTargetGroup,
  ApplicationProtocol,
  TargetType,
  ListenerCondition,
  ListenerAction,
  SslPolicy,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { SubnetType, Port, IVpc } from 'aws-cdk-lib/aws-ec2';
import { Cluster } from 'aws-cdk-lib/aws-eks';
import { CfnOutput, Stack, StackProps, Duration, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { createALBSecurityGroup } from './iam/securitygroups';
import { EnvironmentConfig } from './helpers';

export interface NetworkStackProps extends StackProps {
  readonly config: EnvironmentConfig;
  /** Pre-imported zone (tests/CI). When omitted, resolved via context lookup,
   *  or via dummy attributes when config.offlineSynth is set. */
  readonly hostedZone?: IHostedZone;
}

export class NetworkStack extends Stack {
  public readonly pgAdminTargetGroupArn: string;
  public readonly hlmProxyTargetGroupArn: string;
  public readonly hlmBackendTargetGroupArn: string;

  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: NetworkStackProps) {
    super(scope, id, props);

    const config = props.config;
    const route53ZoneUrl = config.route53zoneUrl;

    const albSecurityGroup = createALBSecurityGroup(this, vpc, 'alb-sg');

    // Create Application Load Balancer
    const applicationLoadBalancer = new ApplicationLoadBalancer(this, 'ALB', {
      vpc,
      internetFacing: true,
      securityGroup: albSecurityGroup,
      loadBalancerName: 'alb',
      vpcSubnets: { subnetType: SubnetType.PUBLIC },
      dropInvalidHeaderFields: true,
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

    // Optional HTTPS listener: set httpsCertificateArn in .env to terminate
    // TLS at the ALB. When set, the HTTP :80 listener redirects all hostnames
    // to HTTPS :443. Without it, HTTP forwards directly as a documented demo
    // limitation (do not expose hostnames publicly without a certificate).
    if (config.httpsCertificateArn) {
      const httpsListener = applicationLoadBalancer.addListener('HttpsListener', {
        port: 443,
        protocol: ApplicationProtocol.HTTPS,
        sslPolicy: SslPolicy.RECOMMENDED_TLS,
        certificates: [Certificate.fromCertificateArn(this, 'AlbCertificate', config.httpsCertificateArn)],
        defaultAction: ListenerAction.fixedResponse(404, {
          contentType: 'text/plain',
          messageBody: 'Not Found',
        }),
      });
      httpsListener.addAction('PgAdminHttpsRule', {
        priority: 100,
        conditions: [ListenerCondition.hostHeaders([`pgadmin.${route53ZoneUrl}`])],
        action: ListenerAction.forward([pgAdminTargetGroup]),
      });
      httpsListener.addAction('HealeniumProxyHttpsRule', {
        priority: 200,
        conditions: [ListenerCondition.hostHeaders([`hlm-proxy.${route53ZoneUrl}`])],
        action: ListenerAction.forward([hlmProxyTargetGroup]),
      });
      httpsListener.addAction('HealeniumBackendHttpsRule', {
        priority: 300,
        conditions: [ListenerCondition.hostHeaders([`hlm.${route53ZoneUrl}`])],
        action: ListenerAction.forward([hlmBackendTargetGroup]),
      });
    } else {
      httpListener.addAction('PgAdminRule', {
        priority: 100,
        conditions: [ListenerCondition.hostHeaders([`pgadmin.${route53ZoneUrl}`])],
        action: ListenerAction.forward([pgAdminTargetGroup]),
      });
      httpListener.addAction('HealeniumProxyRule', {
        priority: 200,
        conditions: [ListenerCondition.hostHeaders([`hlm-proxy.${route53ZoneUrl}`])],
        action: ListenerAction.forward([hlmProxyTargetGroup]),
      });
      httpListener.addAction('HealeniumBackendRule', {
        priority: 300,
        conditions: [ListenerCondition.hostHeaders([`hlm.${route53ZoneUrl}`])],
        action: ListenerAction.forward([hlmBackendTargetGroup]),
      });
    }

    Tags.of(albSecurityGroup).add('Name', 'alb-sg');
    Tags.of(applicationLoadBalancer).add('Name', 'alb');

    // Configure ALB to EKS security group rules
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(80), 'Allow HTTP between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(443), 'Allow HTTPS between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(8085), 'Allow 8085 between ALB and EKS');
    applicationLoadBalancer.connections.allowTo(cluster, Port.tcp(7878), 'Allow 7878 between ALB and EKS');

    // Resolve the private hosted zone in Route53 (or the injected/offline double)
    const privateHostedZone =
      props.hostedZone ??
      (config.offlineSynth
        ? HostedZone.fromHostedZoneAttributes(this, 'PrivateHostedZone', {
            hostedZoneId: 'Z000000000000OFFLINE',
            zoneName: route53ZoneUrl,
          })
        : HostedZone.fromLookup(this, 'PrivateHostedZone', {
            domainName: route53ZoneUrl,
            privateZone: true,
          }));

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
