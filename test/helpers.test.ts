import { loadEnvironmentConfig } from '../lib/helpers';

const REQUIRED_KEYS = [
  'awsAccount',
  'awsRegion',
  'envName',
  'vpcId',
  'dbName',
  'dbUsername',
  'dbPassword',
  'pgAdminUsername',
  'route53zoneUrl',
];

const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const key of [
    ...REQUIRED_KEYS,
    'envType',
    'dbPort',
    'datadogSecret',
    'arcSecret',
    'gitopsEnabled',
    'kyvernoEnabled',
    'kubecostEnabled',
    'istioEnabled',
    'cdkNagEnabled',
    'offlineSynth',
    'httpsCertificateArn',
    'dbCredentialsSecretArn',
  ]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

function setRequiredEnv() {
  process.env.awsAccount = '123456789012';
  process.env.awsRegion = 'eu-west-1';
  process.env.envName = 'staging';
  process.env.vpcId = 'vpc-1234567890abcdef0';
  process.env.dbName = 'healenium';
  process.env.dbUsername = 'healenium_user';
  process.env.dbPassword = 'test-password';
  delete process.env.dbPort;
  process.env.pgAdminUsername = 'pgadmin@example.com';
  process.env.route53zoneUrl = 'example.com';
}

describe('loadEnvironmentConfig', () => {
  it('throws when a required variable is missing', () => {
    delete process.env.awsAccount;
    expect(() => loadEnvironmentConfig()).toThrow('Missing required environment variable: awsAccount');
  });

  it('applies defaults for envType and dbPort and leaves optional secrets unset', () => {
    setRequiredEnv();
    delete process.env.envType;
    delete process.env.dbPort;
    delete process.env.datadogSecret;
    delete process.env.arcSecret;

    const config = loadEnvironmentConfig();

    expect(config.awsRegion).toBe('eu-west-1');
    expect(config.envType).toBe('development');
    expect(config.dbPort).toBe('5432');
    expect(config.datadogSecret).toBeUndefined();
    expect(config.arcSecret).toBeUndefined();
    expect(config.gitopsEnabled).toBe(false);
    expect(config.kyvernoEnabled).toBe(false);
    expect(config.kubecostEnabled).toBe(false);
    expect(config.istioEnabled).toBe(false);
    expect(config.cdkNagEnabled).toBe(false);
    expect(config.offlineSynth).toBe(false);
    expect(config.httpsCertificateArn).toBeUndefined();
    expect(config.dbCredentialsSecretArn).toBeUndefined();
  });

  it('parses boolean feature flags', () => {
    setRequiredEnv();
    process.env.gitopsEnabled = 'true';
    process.env.kyvernoEnabled = '1';
    process.env.kubecostEnabled = 'yes';
    process.env.istioEnabled = 'false';
    process.env.offlineSynth = 'true';

    const config = loadEnvironmentConfig();

    expect(config.gitopsEnabled).toBe(true);
    expect(config.kyvernoEnabled).toBe(true);
    expect(config.kubecostEnabled).toBe(true);
    expect(config.istioEnabled).toBe(false);
    expect(config.offlineSynth).toBe(true);
  });

  it('reads optional secrets when they are provided', () => {
    setRequiredEnv();
    process.env.datadogSecret = 'dd-key';
    process.env.arcSecret = 'gh-token';

    const config = loadEnvironmentConfig();

    expect(config.datadogSecret).toBe('dd-key');
    expect(config.arcSecret).toBe('gh-token');
  });

  it('rejects invalid awsAccount format', () => {
    setRequiredEnv();
    process.env.awsAccount = 'not-an-account';
    expect(() => loadEnvironmentConfig()).toThrow('Invalid environment variable awsAccount');
  });

  it('rejects out-of-range dbPort', () => {
    setRequiredEnv();
    process.env.dbPort = '70000';
    expect(() => loadEnvironmentConfig()).toThrow('Invalid environment variable dbPort');
  });

  it('rejects unsafe dbUsername identifiers', () => {
    setRequiredEnv();
    process.env.dbUsername = 'user; DROP TABLE users;--';
    expect(() => loadEnvironmentConfig()).toThrow('Invalid environment variable dbUsername');
  });
});
