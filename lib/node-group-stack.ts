import { Stack, StackProps, Fn } from 'aws-cdk-lib';
import { NodegroupAsgTags } from 'eks-nodegroup-asg-tags-cdk';
import {
  CfnLaunchTemplate,
  MultipartBody,
  MultipartUserData,
  UserData,
  InstanceType,
  InstanceClass,
  InstanceSize,
  IVpc,
} from 'aws-cdk-lib/aws-ec2';
import { Cluster, Nodegroup } from 'aws-cdk-lib/aws-eks';
import { Role, ManagedPolicy } from 'aws-cdk-lib/aws-iam';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { EKS_KUBERNETES_VERSION, loadEnvironmentConfig } from './helpers';

const envConfig = loadEnvironmentConfig();

interface NodeGroupProps extends StackProps {
  readonly nodeGroupRole: Role;
}

export class NodeGroupStack extends Stack {
  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: NodeGroupProps) {
    super(scope, id, props);

    // Create userdata with Linux commands installed at the start of each node
    const userData = UserData.forLinux();
    userData.addCommands(
      'set -o xtrace',
      "sed -e 's/net.ipv4.ip_forward *= *0/net.ipv4.ip_forward = 1/g' -i /etc/sysctl.conf", // Enable IP forwarding for CoreDNS
      '/sbin/sysctl -p',
      `/etc/eks/bootstrap.sh ${cluster.clusterName}`,
      'sudo dnf install -y htop'
    );
    const multipartUserData = new MultipartUserData();
    multipartUserData.addPart(MultipartBody.fromUserData(userData));

    // Use the public EKS-optimized Amazon Linux 2023 ARM64 AMI published by AWS.
    // The SSM public parameter is resolved at deploy time, so synth works offline.
    const eksAmiId = StringParameter.valueForStringParameter(
      this,
      `/aws/service/eks/optimized-ami/${EKS_KUBERNETES_VERSION}/amazon-linux-2023/arm64/recommended/image_id`,
    );

    // Create launch template with public EKS-optimized AMI and security configurations
    const launchTemplate = new CfnLaunchTemplate(this, 'LaunchTemplate', {
      launchTemplateName: `${cluster.clusterName}-ng-lt`,
      launchTemplateData: {
        imageId: eksAmiId,
        userData: Fn.base64(multipartUserData.render()),
        blockDeviceMappings: [
          {
            deviceName: '/dev/xvda',
            ebs: {
              encrypted: true,
              volumeType: 'gp3',
              volumeSize: 100,
              iops: 3000,
              throughput: 125,
              deleteOnTermination: true,
            },
          },
        ],
        metadataOptions: {
          httpTokens: 'required',
          httpPutResponseHopLimit: 2,
          httpEndpoint: 'enabled',
        },
        monitoring: {
          enabled: true,
        },
        tagSpecifications: [
          {
            resourceType: 'instance',
            tags: [
              { key: 'Name', value: `${cluster.clusterName}-worker-node` },
            ],
          },
          {
            resourceType: 'volume',
            tags: [
              { key: 'Name', value: `${cluster.clusterName}-worker-node` },
            ],
          },
        ],
      },
    });

    // Add SSM managed policy for Systems Manager access
    props.nodeGroupRole.addManagedPolicy(ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'));

    // Create Healenium nodegroup
    const hlmNodegroup = new Nodegroup(this, 'HlmNodegroup', {
      cluster: cluster,
      nodegroupName: 'nodegroup',
      nodeRole: props.nodeGroupRole,
      minSize: 1,
      maxSize: 4,
      desiredSize: 1,
      launchTemplateSpec: {
        id: launchTemplate.ref,
        version: launchTemplate.attrLatestVersionNumber,
      },
      instanceTypes: [InstanceType.of(InstanceClass.R8G, InstanceSize.XLARGE2)],
      tags: {
        'Name': `${cluster.clusterName}-worker-node`,
        'k8s.io/cluster-autoscaler/enabled': 'true',
        // Must match clusterName in lib/eks-stack.ts ('eks'). ASG tag keys
        // cannot contain cross-stack tokens, so this stays a literal.
        'k8s.io/cluster-autoscaler/eks': 'owned',
        'k8s.io/cluster-autoscaler/node-template/label/node': 'main',
      },
      labels: {
        node: 'main',
      },
    });

    // Apply ASG tags for cluster autoscaler and resource tracking
    new NodegroupAsgTags(this, 'HlmNodegroupTags', {
      cluster: cluster,
      nodegroup: hlmNodegroup,
    });
  }
}
