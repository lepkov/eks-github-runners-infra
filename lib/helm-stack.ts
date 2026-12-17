import { Stack, StackProps, Duration } from 'aws-cdk-lib';
//import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import { Cluster, HelmChart } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { readFileSync } from 'fs';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { load } from 'js-yaml';
import { loadEnvironmentConfig } from './helpers';

const envConfig = loadEnvironmentConfig();

interface HelmStackProps extends StackProps {
  readonly dbClusterEndpoint: string;
}

export class HelmsStack extends Stack {
  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: HelmStackProps) {
    super(scope, id, props);

    // Helper function to load Helm values from YAML files
    const loadValues = (file: string): object => load(readFileSync(`helm/values/${file}`, 'utf8')) as object;

    // Deploy Cluster Autoscaler for automatic node scaling
    const clusterAutoscalerChart = new HelmChart(this, 'ClusterAutoscalerChart', {
      cluster,
      chart: 'cluster-autoscaler',
      repository: 'https://kubernetes.github.io/autoscaler',
      version: '9.61.0',
      release: 'cluster-autoscaler',
      namespace: 'kube-system',
      createNamespace: false,
      values: {
        ...loadValues('cluster-autoscaler.yaml'),
        awsRegion: this.region,
        autoDiscovery: {
          clusterName: cluster.clusterName,
          tags: ['k8s.io/cluster-autoscaler/enabled', `k8s.io/cluster-autoscaler/${cluster.clusterName}`],
        },
      },
    });

    // Deploy Cert Manager for certificate management
    const certManagerChart = new HelmChart(this, 'CertManagerChart', {
      cluster,
      chart: 'cert-manager',
      repository: 'https://charts.jetstack.io',
      version: 'v1.21.3',
      release: 'cert-manager',
      namespace: 'cert-manager',
      createNamespace: true,
      wait: true,
      timeout: Duration.minutes(5),
      values: loadValues('cert-manager.yaml'),
    });

    // Deploy AWS Load Balancer Controller
    const loadBalancerControllerChart = new HelmChart(this, 'LoadBalancerControllerChart', {
      cluster,
      chart: 'aws-load-balancer-controller',
      repository: 'https://aws.github.io/eks-charts',
      version: '3.8.0',
      release: 'aws-load-balancer-controller',
      namespace: 'kube-system',
      createNamespace: false,
      wait: true, // No more webhook endpoint errors
      timeout: Duration.minutes(5), // 5 minutes timeout for webhook to be ready
      values: {
        ...loadValues('lb-controller.yaml'),
        clusterName: cluster.clusterName,
        region: this.region,
        vpcId: vpc.vpcId,
      },
    });
    loadBalancerControllerChart.node.addDependency(certManagerChart);

    // Deploy SentinelOne security agent
    const sentinelOneChart = new HelmChart(this, 'SentinelOneChart', {
      cluster,
      chart: 's1-agent',
      repository: 'https://charts.sentinelone.com',
      version: '26.3.1',
      release: 'sentinelone',
      namespace: 'sentinelone',
      createNamespace: false,
      wait: true,
      timeout: Duration.minutes(5),
      values: {
        ...loadValues('sentinelone.yaml'),
        configuration: {
          ...((loadValues('sentinelone.yaml') as any).configuration ?? {}),
          cluster: {
            name: cluster.clusterName,
          },
        },
        secrets: {
          imagePullSecret: 's1-pullsecret',
          site_key: {
            value: envConfig.sentinelOneSecret ?? '',
          },
        },
      },
    });
    sentinelOneChart.node.addDependency(loadBalancerControllerChart);

    // Deploy Datadog monitoring agent
    const datadogChart = new HelmChart(this, 'DatadogChart', {
      cluster,
      chart: 'datadog',
      repository: 'https://helm.datadoghq.com',
      version: '3.286.1',
      release: 'datadog',
      namespace: 'datadog',
      wait: true,
      timeout: Duration.minutes(5),
      values: loadValues('datadog.yaml'),
    });
    datadogChart.node.addDependency(loadBalancerControllerChart);

    // Deploy GitHub Actions Self-Hosted Runner controller
    const actionsRunnerChart = new HelmChart(this, 'ActionsRunnerChart', {
      cluster,
      chart: 'actions-runner-controller',
      repository: 'https://actions-runner-controller.github.io/actions-runner-controller',
      version: '0.23.7',
      release: 'actions-runner',
      namespace: 'actions-runner-system',
      wait: true,
      timeout: Duration.minutes(5),
      values: loadValues('arc.yaml'),
    });
    actionsRunnerChart.node.addDependency(loadBalancerControllerChart);

    // Deploy Healenium
    const healeniumChart = new HelmChart(this, 'HealeniumChart', {
      cluster,
      // chartAsset: new Asset(this, 'HealeniumChartAsset', { path: path.resolve(__dirname, '..', 'helm', 'charts', 'healenium') });, // Previous option to use local repo
      chart: 'healenium',
      repository: 'https://healenium.github.io/kubernetes',
      version: '2.1.9',
      release: 'healenium',
      namespace: 'healenium',
      wait: true,
      timeout: Duration.minutes(10),
      values: {
        ...loadValues('healenium.yaml'),
        postgresql: {
          endpoint: {
            address: props.dbClusterEndpoint,
            port: envConfig.dbPort,
            user: envConfig.dbUsername,
            dbName: envConfig.dbName,
            schema: 'healenium',
            password: envConfig.dbPassword,
          },
        },
      },
    });
    healeniumChart.node.addDependency(loadBalancerControllerChart);

    // Deploy Selenium Grid for browser automation
    const seleniumGridChart = new HelmChart(this, 'SeleniumGridChart', {
      cluster,
      chart: 'selenium-grid',
      repository: 'https://www.selenium.dev/docker-selenium',
      version: '0.66.0',
      release: 'selenium-grid',
      namespace: 'selenium',
      wait: true,
      timeout: Duration.minutes(5),
      values: loadValues('selenium-grid.yaml'),
    });
    seleniumGridChart.node.addDependency(loadBalancerControllerChart);

    // Deploy pgAdmin for database management
    const pgAdminChart = new HelmChart(this, 'PgAdminChart', {
      cluster,
      chart: 'pgadmin4',
      repository: 'https://helm.runix.net',
      version: '1.72.0',
      release: 'pgadmin',
      namespace: 'pgadmin',
      wait: true,
      timeout: Duration.minutes(5),
      values: {
        ...loadValues('pgadmin.yaml'),
        env: {
          email: envConfig.pgAdminUsername,
          password: envConfig.dbPassword,
        },
        serverDefinitions: {
          enabled: true,
          servers: JSON.stringify({
            Servers: {
              healeniumServer: {
                Name: envConfig.dbName,
                Group: 'Servers',
                Username: envConfig.dbUsername,
                Host: props.dbClusterEndpoint,
                Port: envConfig.dbPort,
                SSLMode: 'prefer',
                MaintenanceDB: 'postgres',
              },
            },
          }),
        },
      },
    });
    pgAdminChart.node.addDependency(loadBalancerControllerChart);
  }
}
