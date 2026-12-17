import { Stack, StackProps } from 'aws-cdk-lib';
import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';

interface ManifestsStackProps extends StackProps {
  readonly pgAdminTargetGroupArn: string;
  readonly hlmProxyTargetGroupArn: string;
  readonly hlmBackendTargetGroupArn: string;
}

export class ManifestsStack extends Stack {
  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: ManifestsStackProps) {
    super(scope, id, props);

    const pgAdminTargetGroupArn = props.pgAdminTargetGroupArn;
    const hlmProxyTargetGroupArn = props.hlmProxyTargetGroupArn;
    const hlmBackendTargetGroupArn = props.hlmBackendTargetGroupArn;

    // EKS pgAdmin Service to the ALB Target Group binding
    // kubectl get targetgroupbindings -A -o wide
    new KubernetesManifest(this, 'PgAdminTargetGroupBinding', {
      cluster,
      manifest: [
        {
          apiVersion: 'elbv2.k8s.aws/v1beta1',
          kind: 'TargetGroupBinding',
          metadata: {
            namespace: 'pgadmin',
            name: 'pgadmin-tg-binding',
          },
          spec: {
            serviceRef: {
              name: 'pgadmin-pgadmin4',
              port: 80,
            },
            targetGroupARN: pgAdminTargetGroupArn,
          },
        },
      ],
      overwrite: true,
    });

    // EKS Healenium Proxy Service to the ALB Target Group binding
    new KubernetesManifest(this, 'HlmProxyTargetGroupBinding', {
      cluster,
      manifest: [
        {
          apiVersion: 'elbv2.k8s.aws/v1beta1',
          kind: 'TargetGroupBinding',
          metadata: {
            namespace: 'healenium',
            name: 'hlm-proxy-tg-binding',
          },
          spec: {
            serviceRef: {
              name: 'hlm-proxy',
              port: 8085,
            },
            targetGroupARN: hlmProxyTargetGroupArn,
          },
        },
      ],
      overwrite: true,
    });

    // EKS Healenium Backend Service to the ALB Target Group binding
    new KubernetesManifest(this, 'HlmBackendTargetGroupBinding', {
      cluster,
      manifest: [
        {
          apiVersion: 'elbv2.k8s.aws/v1beta1',
          kind: 'TargetGroupBinding',
          metadata: {
            namespace: 'healenium',
            name: 'hlm-tg-binding',
          },
          spec: {
            serviceRef: {
              name: 'hlm-backend',
              port: 7878,
            },
            targetGroupARN: hlmBackendTargetGroupArn,
          },
        },
      ],
      overwrite: true,
    });

    // GitHub Actions runner deployments for your own repositories are not
    // created by default. See examples/arc-runner-deployment.yaml for a
    // ready-to-customize RunnerDeployment + HorizontalRunnerAutoscaler pair
    // and apply it with kubectl after the cluster is up.
  }
}
