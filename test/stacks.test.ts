import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { IVpc, SecurityGroup, Vpc } from 'aws-cdk-lib/aws-ec2';
import { HostedZone } from 'aws-cdk-lib/aws-route53';
import { BastionHostStack } from '../lib/bastion-host-stack';
import { DatabaseStack } from '../lib/database-stack';
import { EksStack } from '../lib/eks-stack';
import { EnvironmentConfig } from '../lib/helpers';
import { ManifestsStack } from '../lib/manifests-stack';
import { NetworkStack } from '../lib/network-stack';
import { S3BucketsStack } from '../lib/s3-stack';

function testConfig(overrides: Partial<EnvironmentConfig> = {}): EnvironmentConfig {
  return {
    awsAccount: '111111111111',
    awsRegion: 'eu-west-1',
    envName: 'staging',
    envType: 'development',
    vpcId: 'vpc-0123456789abcdef0',
    dbName: 'healenium',
    dbUsername: 'healenium_user',
    dbPassword: 'test-password',
    dbPort: '5432',
    pgAdminUsername: 'pgadmin@example.com',
    route53zoneUrl: 'example.com',
    gitopsEnabled: false,
    kyvernoEnabled: false,
    kubecostEnabled: false,
    istioEnabled: false,
    cdkNagEnabled: false,
    offlineSynth: false,
    ...overrides,
  };
}

function fakeVpc(scope: Stack): IVpc {
  return Vpc.fromVpcAttributes(scope, 'FakeVpc', {
    vpcId: 'vpc-0123456789abcdef0',
    availabilityZones: ['eu-west-1a', 'eu-west-1b'],
    publicSubnetIds: ['subnet-abc123', 'subnet-def456'],
    privateSubnetIds: ['subnet-ghi789', 'subnet-jkl012'],
  });
}

function testApp(): App {
  return new App({
    outdir: 'cdk.out/test',
  });
}

const testEnv = { account: '111111111111', region: 'eu-west-1' };

describe('S3BucketsStack', () => {
  it('blocks all public access, scopes bucket name, and enforces TLS', () => {
    const app = testApp();
    const stack = new S3BucketsStack(app, 'S3', undefined, { env: testEnv });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: `eks-runners-screenshots-${testEnv.account}-${testEnv.region}`,
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });
});

describe('DatabaseStack', () => {
  it('creates an encrypted, non-public Aurora PostgreSQL cluster', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder', { env: testEnv });
    const vpc = fakeVpc(holder);
    const eksSg = new SecurityGroup(holder, 'EksSg', { vpc });
    const bastionSg = new SecurityGroup(holder, 'BastionSg', { vpc });

    const stack = new DatabaseStack(app, 'DB', vpc, {
      env: testEnv,
      config: testConfig(),
      eksSecurityGroup: eksSg,
      bastionHostSecurityGroup: bastionSg,
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::RDS::DBCluster', {
      Engine: 'aurora-postgresql',
      StorageEncrypted: true,
      Port: 5432,
      DatabaseName: 'healenium',
    });
    template.resourceCountIs('AWS::RDS::DBInstance', 2);
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      PubliclyAccessible: false,
    });
  });

  it('skips creating a plaintext secret when dbCredentialsSecretArn is set', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder', { env: testEnv });
    const vpc = fakeVpc(holder);
    const eksSg = new SecurityGroup(holder, 'EksSg', { vpc });
    const bastionSg = new SecurityGroup(holder, 'BastionSg', { vpc });

    const stack = new DatabaseStack(app, 'DB', vpc, {
      env: testEnv,
      config: testConfig({
        dbCredentialsSecretArn: 'arn:aws:secretsmanager:eu-west-1:111111111111:secret:my-db-secret-AbCdEf',
      }),
      eksSecurityGroup: eksSg,
      bastionHostSecurityGroup: bastionSg,
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
  });
});

describe('EksStack', () => {
  it('uses a private endpoint, KMS encryption, and least-privilege LB Controller IAM', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder');
    const stack = new EksStack(app, 'EKS', {
      env: testEnv,
      config: testConfig(),
      vpc: fakeVpc(holder),
      screenshotsBucketArn: `arn:aws:s3:::eks-runners-screenshots-${testEnv.account}-${testEnv.region}`,
    });

    const template = Template.fromStack(stack);
    // The L2 Cluster construct renders as a custom resource whose Config
    // carries the EKS API payload (there is no AWS::EKS::Cluster resource).
    template.hasResourceProperties('Custom::AWSCDK-EKS-Cluster', {
      Config: Match.objectLike({
        name: 'eks',
        version: '1.37',
        resourcesVpcConfig: Match.objectLike({
          endpointPublicAccess: false,
          endpointPrivateAccess: true,
        }),
        encryptionConfig: Match.arrayWith([
          Match.objectLike({
            resources: ['secrets'],
          }),
        ]),
      }),
    });
    template.hasResourceProperties('AWS::KMS::Key', {
      EnableKeyRotation: true,
    });
    const roles = template.findResources('AWS::IAM::Role');
    const attachedPolicyArns = Object.values(roles).flatMap((role) => role.Properties?.ManagedPolicyArns ?? []);
    expect(JSON.stringify(attachedPolicyArns)).not.toContain('ElasticLoadBalancingFullAccess');
  });
});

describe('BastionHostStack', () => {
  it('enforces IMDSv2 with hop limit 1 and encrypted gp3 root volume', () => {
    const app = testApp();
    const s3 = new S3BucketsStack(app, 'S3', undefined, { env: testEnv });
    const eks = new EksStack(app, 'EKS', {
      env: testEnv,
      config: testConfig(),
      vpc: fakeVpc(new Stack(app, 'Holder', { env: testEnv })),
      screenshotsBucketArn: s3.screenshotsBucket.bucketArn,
    });

    const bastion = new BastionHostStack(app, 'BastionHost', eks.cluster, eks.vpc, {
      env: testEnv,
      bastionHostRole: eks.bastionHostRole,
    });

    const template = Template.fromStack(bastion);
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({
        MetadataOptions: Match.objectLike({
          HttpTokens: 'required',
          HttpPutResponseHopLimit: 1,
        }),
        BlockDeviceMappings: Match.arrayWith([
          Match.objectLike({
            Ebs: Match.objectLike({
              VolumeType: 'gp3',
              Encrypted: true,
            }),
          }),
        ]),
      }),
    });
  });
});

describe('NetworkStack', () => {
  it('drops invalid headers and removes HTTP forward rules when httpsCertificateArn is set', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder', { env: testEnv });
    const vpc = fakeVpc(holder);
    const s3 = new S3BucketsStack(app, 'S3', undefined, { env: testEnv });
    const eks = new EksStack(app, 'EKS', {
      env: testEnv,
      config: testConfig(),
      vpc,
      screenshotsBucketArn: s3.screenshotsBucket.bucketArn,
    });
    const zone = HostedZone.fromHostedZoneAttributes(holder, 'Zone', {
      hostedZoneId: 'Z000000000000OFFLINE',
      zoneName: 'example.com',
    });

    const network = new NetworkStack(app, 'Network', eks.cluster, vpc, {
      env: testEnv,
      config: testConfig({
        httpsCertificateArn: 'arn:aws:acm:eu-west-1:111111111111:certificate/00000000-0000-0000-0000-000000000000',
      }),
      hostedZone: zone,
    });

    const template = Template.fromStack(network);
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      LoadBalancerAttributes: Match.arrayWith([{ Key: 'routing.http.drop_invalid_header_fields.enabled', Value: 'true' }]),
    });
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::Listener', 2);
    // Only the 3 HTTPS listener rules should exist (no HTTP forward rules).
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::ListenerRule', 3);
  });
});

describe('ManifestsStack', () => {
  it('renders valid Karpenter v1 EC2NodeClass and NodePool fields', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder', { env: testEnv });
    const vpc = fakeVpc(holder);
    const s3 = new S3BucketsStack(app, 'S3', undefined, { env: testEnv });
    const eks = new EksStack(app, 'EKS', {
      env: testEnv,
      config: testConfig(),
      vpc,
      screenshotsBucketArn: s3.screenshotsBucket.bucketArn,
    });

    const manifests = new ManifestsStack(app, 'Manifests', eks.cluster, vpc, {
      env: testEnv,
      pgAdminTargetGroupArn: 'arn:aws:elasticloadbalancing:eu-west-1:111111111111:targetgroup/pg/1',
      hlmProxyTargetGroupArn: 'arn:aws:elasticloadbalancing:eu-west-1:111111111111:targetgroup/proxy/2',
      hlmBackendTargetGroupArn: 'arn:aws:elasticloadbalancing:eu-west-1:111111111111:targetgroup/backend/3',
      nodeRoleName: eks.nodeGroupRole.roleName,
      clusterName: eks.cluster.clusterName,
    });

    const serialized = JSON.stringify(Template.fromStack(manifests).toJSON());
    expect(serialized).toContain('ssmParameter');
    expect(serialized).toContain('/amazon-linux-2023/arm64/standard/recommended/image_id');
    expect(serialized).toContain('WhenEmptyOrUnderutilized');
    expect(serialized).toContain('httpPutResponseHopLimit');
    expect(serialized).not.toContain('WhenUnderutilized');
  });
});
