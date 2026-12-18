import { Stack, StackProps, Duration } from 'aws-cdk-lib';
import { Cluster, HelmChart } from 'aws-cdk-lib/aws-eks';
import { Construct } from 'constructs';
import { readFileSync } from 'fs';
import { IVpc } from 'aws-cdk-lib/aws-ec2';
import { load } from 'js-yaml';
import { EnvironmentConfig } from './helpers';
import { CHART_VERSIONS } from './versions';

interface HelmStackProps extends StackProps {
  readonly config: EnvironmentConfig;
  readonly dbClusterEndpoint: string;
  readonly interruptionQueueName: string;
}

/**
 * Deploys Helm releases to the cluster.
 *
 * Two delivery modes, selected by config.gitopsEnabled:
 *  - false (default): CDK deploys workload charts directly (legacy path).
 *  - true: CDK installs only the bootstrap set (Argo CD + Image Updater and
 *    any enabled platform control planes); workload releases are owned by
 *    Argo CD Applications in gitops/ - see docs/ROADMAP.md Phase 3.
 */
export class HelmDeploymentsStack extends Stack {
  constructor(scope: Construct, id: string, cluster: Cluster, vpc: IVpc, props: HelmStackProps) {
    super(scope, id, props);

    const config = props.config;

    // Helper function to load Helm values from YAML files
    const loadValues = (file: string): Record<string, unknown> =>
      (load(readFileSync(`helm/values/${file}`, 'utf8')) ?? {}) as Record<string, unknown>;

    // Deploy Cert Manager for certificate management
    const certManagerChart = new HelmChart(this, 'CertManagerChart', {
      cluster,
      chart: 'cert-manager',
      repository: 'https://charts.jetstack.io',
      version: CHART_VERSIONS.certManager,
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
      version: CHART_VERSIONS.awsLoadBalancerController,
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

    // Deploy Karpenter for node autoscaling (replaces Cluster Autoscaler;
    // NodePool/EC2NodeClass manifests live in ManifestsStack). The IAM role
    // is pre-created in the EKS stack and bound via the karpenter SA.
    const karpenterChart = new HelmChart(this, 'KarpenterChart', {
      cluster,
      chart: 'karpenter',
      repository: 'oci://public.ecr.aws/karpenter',
      version: CHART_VERSIONS.karpenter,
      release: 'karpenter',
      namespace: 'kube-system',
      createNamespace: false,
      wait: true,
      timeout: Duration.minutes(10),
      values: {
        ...loadValues('karpenter.yaml'),
        settings: {
          clusterName: cluster.clusterName,
          interruptionQueueName: props.interruptionQueueName,
        },
      },
    });
    karpenterChart.node.addDependency(certManagerChart);

    // Deploy the ARC scale-set controller (bootstrap in both delivery modes;
    // the AutoscalingRunnerSet itself is a workload release below / GitOps).
    const arcControllerChart = new HelmChart(this, 'ArcControllerChart', {
      cluster,
      chart: 'gha-runner-scale-set-controller',
      repository: 'oci://ghcr.io/actions/actions-runner-controller-charts',
      version: CHART_VERSIONS.arcScaleSetController,
      release: 'arc',
      namespace: 'arc-systems',
      createNamespace: true,
      wait: true,
      timeout: Duration.minutes(10),
      values: loadValues('arc-controller.yaml'),
    });
    arcControllerChart.node.addDependency(loadBalancerControllerChart);

    if (config.gitopsEnabled) {
      // GitOps bootstrap: Argo CD owns workload releases from here on.
      const argoCdChart = new HelmChart(this, 'ArgoCdChart', {
        cluster,
        chart: 'argo-cd',
        repository: 'https://argoproj.github.io/argo-helm',
        version: CHART_VERSIONS.argoCd,
        release: 'argocd',
        namespace: 'argocd',
        createNamespace: true,
        wait: true,
        timeout: Duration.minutes(10),
        values: loadValues('argocd.yaml'),
      });
      argoCdChart.node.addDependency(loadBalancerControllerChart);

      const imageUpdaterChart = new HelmChart(this, 'ArgoCdImageUpdaterChart', {
        cluster,
        chart: 'argocd-image-updater',
        repository: 'https://argoproj.github.io/argo-helm',
        version: CHART_VERSIONS.argoCdImageUpdater,
        release: 'argocd-image-updater',
        namespace: 'argocd',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(5),
        values: loadValues('argocd-image-updater.yaml'),
      });
      imageUpdaterChart.node.addDependency(argoCdChart);
    }

    if (config.kyvernoEnabled) {
      const kyvernoChart = new HelmChart(this, 'KyvernoChart', {
        cluster,
        chart: 'kyverno',
        repository: 'https://kyverno.github.io/kyverno/',
        version: CHART_VERSIONS.kyverno,
        release: 'kyverno',
        namespace: 'kyverno',
        createNamespace: true,
        wait: true,
        timeout: Duration.minutes(10),
        values: loadValues('kyverno.yaml'),
      });
      kyvernoChart.node.addDependency(loadBalancerControllerChart);
    }

    if (config.kubecostEnabled) {
      const kubecostChart = new HelmChart(this, 'KubecostChart', {
        cluster,
        chart: 'cost-analyzer',
        repository: 'https://kubecost.github.io/cost-analyzer',
        version: CHART_VERSIONS.kubecost,
        release: 'kubecost',
        namespace: 'kubecost',
        createNamespace: true,
        wait: true,
        timeout: Duration.minutes(10),
        values: loadValues('kubecost.yaml'),
      });
      kubecostChart.node.addDependency(loadBalancerControllerChart);
    }

    if (config.istioEnabled) {
      const istiodChart = new HelmChart(this, 'IstiodChart', {
        cluster,
        chart: 'istiod',
        repository: 'https://blob.istio.io/istio-release/charts',
        version: CHART_VERSIONS.istiod,
        release: 'istiod',
        namespace: 'istio-system',
        createNamespace: true,
        wait: true,
        timeout: Duration.minutes(10),
        values: loadValues('istiod.yaml'),
      });
      istiodChart.node.addDependency(loadBalancerControllerChart);

      const istioGatewayChart = new HelmChart(this, 'IstioGatewayChart', {
        cluster,
        chart: 'gateway',
        repository: 'https://blob.istio.io/istio-release/charts',
        version: CHART_VERSIONS.istioGateway,
        release: 'istio-ingressgateway',
        namespace: 'istio-ingressgateways',
        createNamespace: true,
        wait: true,
        timeout: Duration.minutes(10),
        values: loadValues('istio-gateway.yaml'),
      });
      istioGatewayChart.node.addDependency(istiodChart);
    }

    if (!config.gitopsEnabled) {
      // Legacy delivery path: CDK deploys the workload releases directly.
      // SentinelOne security agent
      const sentinelValues = loadValues('sentinelone.yaml');
      const sentinelConfiguration = (sentinelValues['configuration'] ?? {}) as Record<string, unknown>;
      const sentinelOneChart = new HelmChart(this, 'SentinelOneChart', {
        cluster,
        chart: 's1-agent',
        repository: 'https://charts.sentinelone.com',
        version: CHART_VERSIONS.sentinelOne,
        release: 'sentinelone',
        namespace: 'sentinelone',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(5),
        values: {
          ...sentinelValues,
          configuration: {
            ...sentinelConfiguration,
            cluster: {
              name: cluster.clusterName,
            },
          },
          secrets: {
            imagePullSecret: 's1-pullsecret',
            site_key: {
              value: config.sentinelOneSecret ?? '',
            },
          },
        },
      });
      sentinelOneChart.node.addDependency(loadBalancerControllerChart);

      // Datadog monitoring agent
      const datadogChart = new HelmChart(this, 'DatadogChart', {
        cluster,
        chart: 'datadog',
        repository: 'https://helm.datadoghq.com',
        version: CHART_VERSIONS.datadog,
        release: 'datadog',
        namespace: 'datadog',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(5),
        values: loadValues('datadog.yaml'),
      });
      datadogChart.node.addDependency(loadBalancerControllerChart);

      // GitHub Actions runner scale set (ephemeral runners via the listener;
      // the controller-manager secret is pre-created by the EKS stack).
      const arcScaleSetChart = new HelmChart(this, 'ArcScaleSetChart', {
        cluster,
        chart: 'gha-runner-scale-set',
        repository: 'oci://ghcr.io/actions/actions-runner-controller-charts',
        version: CHART_VERSIONS.arcScaleSet,
        release: 'healenium',
        namespace: 'arc-runners',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(10),
        values: {
          ...loadValues('arc-scale-set.yaml'),
          ...(config.arcGithubConfigUrl ? { githubConfigUrl: config.arcGithubConfigUrl } : {}),
        },
      });
      arcScaleSetChart.node.addDependency(arcControllerChart);

      // Deploy Healenium
      const healeniumChart = new HelmChart(this, 'HealeniumChart', {
        cluster,
        chart: 'healenium',
        repository: 'https://healenium.github.io/kubernetes',
        version: CHART_VERSIONS.healenium,
        release: 'healenium',
        namespace: 'healenium',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(10),
        values: {
          ...loadValues('healenium.yaml'),
          postgresql: {
            endpoint: {
              address: props.dbClusterEndpoint,
              port: config.dbPort,
              user: config.dbUsername,
              dbName: config.dbName,
              schema: 'healenium',
              password: config.dbPassword,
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
        version: CHART_VERSIONS.seleniumGrid,
        release: 'selenium-grid',
        namespace: 'selenium',
        createNamespace: false,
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
        version: CHART_VERSIONS.pgadmin,
        release: 'pgadmin',
        namespace: 'pgadmin',
        createNamespace: false,
        wait: true,
        timeout: Duration.minutes(5),
        values: {
          ...loadValues('pgadmin.yaml'),
          env: {
            email: config.pgAdminUsername,
            password: config.dbPassword,
          },
          serverDefinitions: {
            enabled: true,
            servers: JSON.stringify({
              Servers: {
                healeniumServer: {
                  Name: config.dbName,
                  Group: 'Servers',
                  Username: config.dbUsername,
                  Host: props.dbClusterEndpoint,
                  Port: config.dbPort,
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
}

/** Backward-compatible alias for the pre-refactor class name. */
export const HelmsStack = HelmDeploymentsStack;
