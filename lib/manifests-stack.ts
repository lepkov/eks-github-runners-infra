import { Stack, StackProps } from 'aws-cdk-lib';
import { Cluster, KubernetesManifest } from 'aws-cdk-lib/aws-eks';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';
import { EKS_KUBERNETES_VERSION } from './versions';

interface ManifestsStackProps extends StackProps {
  readonly pgAdminTargetGroupArn: string;
  readonly hlmProxyTargetGroupArn: string;
  readonly hlmBackendTargetGroupArn: string;
  /** IAM role name assumed by Karpenter-provisioned nodes (EC2NodeClass role). */
  readonly nodeRoleName: string;
  readonly clusterName: string;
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

    // Karpenter provisioning: one EC2NodeClass (EKS-optimized AL2023 ARM64
    // AMI via SSM path, discovery-tagged subnets/SGs, gp3 encrypted root)
    // and one NodePool (Graviton families, on-demand, consolidation on).
    // Prerequisite in the imported VPC: private subnets tagged
    // karpenter.sh/discovery=<clusterName> (see README prerequisites).
    // The stack depends on HelmDeployments (bin/deploy.ts) so the
    // Karpenter CRDs exist before these manifests apply.
    new KubernetesManifest(this, 'KarpenterNodePool', {
      cluster,
      manifest: [
        {
          apiVersion: 'karpenter.k8s.aws/v1',
          kind: 'EC2NodeClass',
          metadata: {
            name: 'default',
          },
          spec: {
            amiFamily: 'AL2023',
            amiSelectorTerms: [
              {
                ssmParameter: `/aws/service/eks/optimized-ami/${EKS_KUBERNETES_VERSION}/amazon-linux-2023/arm64/standard/recommended/image_id`,
              },
            ],
            metadataOptions: {
              httpEndpoint: 'enabled',
              httpProtocolIPv6: 'disabled',
              httpTokens: 'required',
              httpPutResponseHopLimit: 1,
            },
            subnetSelectorTerms: [
              {
                tags: {
                  [`kubernetes.io/cluster/${props.clusterName}`]: 'owned',
                  'karpenter.sh/discovery': props.clusterName,
                },
              },
            ],
            securityGroupSelectorTerms: [
              {
                tags: {
                  [`kubernetes.io/cluster/${props.clusterName}`]: 'owned',
                },
              },
            ],
            role: props.nodeRoleName,
            blockDeviceMappings: [
              {
                deviceName: '/dev/xvda',
                ebs: {
                  volumeSize: '100Gi',
                  volumeType: 'gp3',
                  iops: 3000,
                  throughput: 125,
                  deleteOnTermination: true,
                  encrypted: true,
                },
              },
            ],
            tags: {
              Name: 'karpenter-worker-node',
            },
          },
        },
        {
          apiVersion: 'karpenter.sh/v1',
          kind: 'NodePool',
          metadata: {
            name: 'default',
          },
          spec: {
            template: {
              metadata: {
                labels: {
                  node: 'main',
                },
              },
              spec: {
                nodeClassRef: {
                  group: 'karpenter.k8s.aws',
                  kind: 'EC2NodeClass',
                  name: 'default',
                },
                requirements: [
                  { key: 'karpenter.sh/capacity-type', operator: 'In', values: ['on-demand'] },
                  { key: 'kubernetes.io/arch', operator: 'In', values: ['arm64'] },
                  {
                    key: 'karpenter.k8s.aws/instance-family',
                    operator: 'In',
                    values: ['r8g', 'c8g', 'm8g', 'r7g', 'c7g', 'm7g'],
                  },
                  { key: 'karpenter.k8s.aws/instance-category', operator: 'In', values: ['r', 'c', 'm'] },
                  { key: 'karpenter.k8s.aws/instance-size', operator: 'In', values: ['large', 'xlarge', '2xlarge', '4xlarge'] },
                ],
                expireAfter: '720h',
              },
            },
            limits: {
              cpu: '32',
              memory: '128Gi',
            },
            disruption: {
              consolidationPolicy: 'WhenEmptyOrUnderutilized',
              consolidateAfter: '5m',
              budgets: [{ nodes: '10%' }],
            },
          },
        },
      ],
      overwrite: true,
    });

    // Additional AutoscalingRunnerSets for your own repositories are not
    // created by default. See examples/arc-scale-set.yaml for a
    // ready-to-customize AutoscalingRunnerSet and apply it with kubectl
    // after the cluster is up.
  }
}
