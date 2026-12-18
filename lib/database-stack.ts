import { CfnOutput, RemovalPolicy, SecretValue, Duration, Stack, StackProps } from 'aws-cdk-lib';
import { InstanceClass, InstanceSize, InstanceType, SubnetType, ISecurityGroup, Port, IVpc } from 'aws-cdk-lib/aws-ec2';
import {
  AuroraPostgresEngineVersion,
  ClusterInstance,
  Credentials,
  DatabaseCluster,
  DatabaseClusterEngine,
  SubnetGroup,
} from 'aws-cdk-lib/aws-rds';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Provider, Sql } from 'cdk-rds-sql';
import { Construct } from 'constructs';
import { EnvironmentConfig } from './helpers';

export interface DatabaseProps extends StackProps {
  readonly config: EnvironmentConfig;
  readonly eksSecurityGroup: ISecurityGroup;
  readonly bastionHostSecurityGroup: ISecurityGroup;
}

export class DatabaseStack extends Stack {
  public readonly dbCluster: DatabaseCluster;
  public readonly dbClusterEndpoint: string;

  constructor(scope: Construct, id: string, vpc: IVpc, props: DatabaseProps) {
    super(scope, id, props);
    const config = props.config;

    // Create DB subnet group for Aurora PostgreSQL
    const dbSubnetGroup = new SubnetGroup(this, 'DbSubnetGroup', {
      description: 'Subnet group for EKS GitHub Runners Aurora Database',
      vpc,
      vpcSubnets: {
        subnetType: SubnetType.PRIVATE_WITH_EGRESS,
      },
    });

    // Database credentials: import a pre-existing Secrets Manager secret when
    // dbCredentialsSecretArn is configured (value never enters the template);
    // otherwise create one from .env (demo path - the value lands in the
    // synthesized CloudFormation template, treat it as sensitive).
    // Accept either a partial ARN or a complete ARN (6-char suffix) in
    // dbCredentialsSecretArn; SecretAttributes wants the partial form here.
    const partialDbSecretArn = config.dbCredentialsSecretArn?.replace(/-[A-Za-z0-9]{6}$/, '');
    const dbClusterCredentialsSecret = partialDbSecretArn
      ? Secret.fromSecretPartialArn(this, 'ImportedDbCredentials', partialDbSecretArn)
      : new Secret(this, 'HlmDbCredentials', {
          secretName: 'db-credentials',
          description: 'Username and Password for the Healenium Database cluster',
          secretStringValue: SecretValue.unsafePlainText(
            JSON.stringify({
              username: config.dbUsername,
              password: config.dbPassword,
            }),
          ),
        });

    const dbClusterCredentials = Credentials.fromSecret(dbClusterCredentialsSecret);

    // Create Aurora PostgreSQL Database cluster
    this.dbCluster = new DatabaseCluster(this, 'DB', {
      engine: DatabaseClusterEngine.auroraPostgres({
        version: AuroraPostgresEngineVersion.VER_18_6,
      }),
      vpc: vpc,
      subnetGroup: dbSubnetGroup,
      credentials: dbClusterCredentials,
      defaultDatabaseName: config.dbName,
      writer: ClusterInstance.provisioned('HlmDbWriter', {
        publiclyAccessible: false,
        instanceType: InstanceType.of(InstanceClass.BURSTABLE4_GRAVITON, InstanceSize.MEDIUM),
        enablePerformanceInsights: true,
      }),
      readers: [
        ClusterInstance.provisioned('HlmDbReader', {
          publiclyAccessible: false,
          instanceType: InstanceType.of(InstanceClass.BURSTABLE4_GRAVITON, InstanceSize.MEDIUM),
          enablePerformanceInsights: true,
        }),
      ],
      cloudwatchLogsRetention: 7,
      removalPolicy: RemovalPolicy.DESTROY, // Change to RETAIN for production
      backup: {
        retention: Duration.days(7),
      },
      storageEncrypted: true,
    });

    // Allow EKS security group to access database on port 5432
    this.dbCluster.connections.allowFrom(props.eksSecurityGroup, Port.tcp(5432), 'Allow Healenium DB access from EKS');

    // Allow Bastion Host security group to access database on port 5432
    this.dbCluster.connections.allowFrom(props.bastionHostSecurityGroup, Port.tcp(5432), 'Allow Healenium DB access from Bastion Host');

    // Create SQL provider for executing custom SQL commands
    const sqlProvider = new Provider(this, 'SqlProvider', {
      vpc: vpc,
      vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
      cluster: this.dbCluster,
      secret: this.dbCluster.secret ?? dbClusterCredentialsSecret,
    });

    // Validate dbUsername even when callers construct DatabaseStack directly (defense in depth).
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(config.dbUsername)) {
      throw new Error(`Invalid dbUsername: expected a valid PostgreSQL identifier`);
    }

    // Create Healenium database schema and set permissions
    new Sql(this, 'DBSchema', {
      provider: sqlProvider,
      statement: `
        CREATE SCHEMA IF NOT EXISTS healenium AUTHORIZATION "${config.dbUsername}";
        GRANT USAGE ON SCHEMA healenium TO "${config.dbUsername}";
        GRANT CREATE ON SCHEMA healenium TO "${config.dbUsername}";
        ALTER DEFAULT PRIVILEGES IN SCHEMA healenium GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${config.dbUsername}";
        ALTER DEFAULT PRIVILEGES IN SCHEMA healenium GRANT USAGE ON SEQUENCES TO "${config.dbUsername}";
      `,
    });

    // Store database endpoint as public property for use by other stacks
    this.dbClusterEndpoint = this.dbCluster.clusterEndpoint.hostname;

    // Output database cluster endpoint (non-exported, for reference only)
    new CfnOutput(this, 'DbClusterEndpoint', {
      value: this.dbClusterEndpoint,
      description: 'Database cluster endpoint hostname',
    });
  }
}
