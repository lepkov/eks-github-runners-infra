import {
  InstanceType,
  Port,
  BlockDeviceVolume,
  EbsDeviceVolumeType,
  SecurityGroup,
  IVpc,
  LaunchTemplate,
  UserData,
  InstanceClass,
  InstanceSize,
  AmazonLinuxImage,
  AmazonLinuxGeneration,
  AmazonLinuxCpuType,
} from 'aws-cdk-lib/aws-ec2';
import { Role } from 'aws-cdk-lib/aws-iam';
import { StackProps, Stack, Tags, Duration } from 'aws-cdk-lib';
import { AutoScalingGroup, HealthChecks, UpdatePolicy } from 'aws-cdk-lib/aws-autoscaling';
import { Cluster } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { createBastionHostSecurityGroup } from './iam/securitygroups';

export interface BastionHostProps extends StackProps {
  bastionHostRole: Role;
}

export class BastionHostStack extends Stack {
  public readonly bastionHostSecurityGroup: SecurityGroup;

  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: BastionHostProps) {
    super(scope, id, props);

    // Create Bastion Host security group
    this.bastionHostSecurityGroup = createBastionHostSecurityGroup(this, vpc, 'bastion-sg');

    // Use public Amazon Linux 2023 AMI
    const amazonLinuxImage = new AmazonLinuxImage({
      generation: AmazonLinuxGeneration.AMAZON_LINUX_2023,
      cpuType: AmazonLinuxCpuType.ARM_64,
    });

    // Create user data script for Bastion Host configuration
    const userData = UserData.forLinux();
    userData.addCommands(
      'sudo dnf install unzip git htop -y',
      'sudo dnf remove awscli -y',
      'curl "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip" -o "awscliv2.zip"',
      'unzip awscliv2.zip',
      'sudo ./aws/install',
      `echo 'export PATH=/usr/local/bin:$PATH' >> ~/.bashrc && source ~/.bashrc`,
      'curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/arm64/kubectl"',
      'install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl',
      'sudo dnf install postgresql16 -y',
      'curl https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash',
    );

    // Create Launch Template for Bastion Host
    const launchTemplate = new LaunchTemplate(this, 'BastionHostLaunchTemplate', {
      launchTemplateName: 'bastion-host-lt',
      instanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.SMALL),
      machineImage: amazonLinuxImage,
      securityGroup: this.bastionHostSecurityGroup,
      role: props.bastionHostRole,
      userData: userData,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: BlockDeviceVolume.ebs(30, {
            volumeType: EbsDeviceVolumeType.GP3,
            encrypted: true,
            deleteOnTermination: true,
            iops: 3000,
            throughput: 125,
          }),
        },
      ],
    });

    // Create Auto Scaling Group for Bastion Host
    const bastionHostAutoScalingGroup = new AutoScalingGroup(this, 'BastionHostASG', {
      vpc: vpc,
      launchTemplate: launchTemplate,
      minCapacity: 1,
      maxCapacity: 1,
      desiredCapacity: 1,
      vpcSubnets: {
        subnets: vpc.privateSubnets,
      },
      healthChecks: HealthChecks.ec2({ gracePeriod: Duration.seconds(300) }),
      updatePolicy: UpdatePolicy.rollingUpdate({
        maxBatchSize: 1,
        minInstancesInService: 0,
        pauseTime: Duration.seconds(300),
      }),
    });

    // Add Name tag to instances launched by the ASG
    Tags.of(bastionHostAutoScalingGroup).add('Name', 'EKS-GitHub-Runners-BastionHost');

    // Allow Bastion Host ASG to communicate with EKS control plane
    bastionHostAutoScalingGroup.connections.allowTo(cluster, Port.tcp(80), 'Allow HTTP between BastionHost and EKS Cluster');
    bastionHostAutoScalingGroup.connections.allowTo(cluster, Port.tcp(443), 'Allow HTTPS between BastionHost and EKS Cluster');
  }
}
