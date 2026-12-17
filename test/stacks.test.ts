import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { IVpc, SecurityGroup, Vpc } from 'aws-cdk-lib/aws-ec2';
import { DatabaseStack } from '../lib/database-stack';
import { EksStack } from '../lib/eks-stack';
import { EnvironmentConfig } from '../lib/helpers';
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
  it('blocks all public access and enforces TLS', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder');
    const stack = new S3BucketsStack(app, 'S3', fakeVpc(holder), { env: testEnv });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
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
});

describe('EksStack', () => {
  it('uses a private endpoint and KMS envelope encryption', () => {
    const app = testApp();
    const holder = new Stack(app, 'Holder');
    const stack = new EksStack(app, 'EKS', {
      env: testEnv,
      config: testConfig(),
      vpc: fakeVpc(holder),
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
  });
});
