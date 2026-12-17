import { loadEnvironmentConfig } from '../lib/helpers';

const REQUIRED_KEYS = ['awsAccount', 'awsRegion', 'envName', 'vpcId', 'dbName', 'dbUsername', 'dbPassword', 'pgAdminUsername', 'route53zoneUrl'];

const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const key of [...REQUIRED_KEYS, 'envType', 'dbPort', 'datadogSecret', 'arcSecret']) {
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
  });

  it('reads optional secrets when they are provided', () => {
    setRequiredEnv();
    process.env.datadogSecret = 'dd-key';
    process.env.arcSecret = 'gh-token';

    const config = loadEnvironmentConfig();

    expect(config.datadogSecret).toBe('dd-key');
    expect(config.arcSecret).toBe('gh-token');
  });
});
