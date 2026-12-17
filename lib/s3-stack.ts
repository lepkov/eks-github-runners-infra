import { RemovalPolicy, Stack, StackProps, Tags } from 'aws-cdk-lib';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

interface S3BucketsStackProps extends StackProps {}

export class S3BucketsStack extends Stack {
  public readonly screenshotsBucket: Bucket;
  public readonly reportsBucket: Bucket;

  constructor(scope: Construct, id: string, vpc: IVpc, props?: S3BucketsStackProps) {
    super(scope, id, props);

    this.screenshotsBucket = new Bucket(this, 'ScreenshotsBucket', {
      bucketName: `screenshots`,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: false,
      encryption: BucketEncryption.S3_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY, // change to RETAIN for PROD
      autoDeleteObjects: true, // Required when removalPolicy is DESTROY
      enforceSSL: true,
    });

    Tags.of(this.screenshotsBucket).add('Name', `screenshots`);
  }
}
