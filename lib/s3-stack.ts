import { RemovalPolicy, Stack, StackProps, Tags } from 'aws-cdk-lib';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

type S3BucketsStackProps = StackProps;

export class S3BucketsStack extends Stack {
  public readonly screenshotsBucket: Bucket;

  constructor(scope: Construct, id: string, _vpc?: IVpc, props?: S3BucketsStackProps) {
    super(scope, id, props);

    // Scope the bucket name to account/region because S3 names are globally unique.
    const bucketName = `eks-runners-screenshots-${this.account}-${this.region}`;

    this.screenshotsBucket = new Bucket(this, 'ScreenshotsBucket', {
      bucketName,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      versioned: false,
      encryption: BucketEncryption.S3_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY, // change to RETAIN for PROD
      autoDeleteObjects: true, // Required when removalPolicy is DESTROY
      enforceSSL: true,
    });

    Tags.of(this.screenshotsBucket).add('Name', bucketName);
  }
}
