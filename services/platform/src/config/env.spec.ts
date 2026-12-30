import { describe, expect, it } from 'vitest';
import { readEnv } from './env.ts';

const DATABASE_URL = 'postgresql://user:secret-pw@db.example.com:5432/platform';

describe('readEnv', () => {
  it('needs only the database URL', () => {
    expect(readEnv({ DATABASE_URL, PORT: '', CORS_ORIGINS: '' })).toMatchObject({
      databaseUrl: DATABASE_URL,
      network: { name: 'testnet', rpcUrl: expect.stringMatching(/^https:/) },
      deploymentFile: expect.stringMatching(/deployments[\\/]testnet\.json$/),
      host: '127.0.0.1',
      port: 3300,
      corsOrigins: [],
      logLevel: 'info',
    });
  });

  it('reads each variable', () => {
    expect(
      readEnv({
        DATABASE_URL,
        STELLAR_RPC_URL: 'https://rpc.example.com/key',
        PORT: '4000',
        HOST: '0.0.0.0',
        CORS_ORIGINS: 'https://a.example.com, http://localhost:3000',
        LOG_LEVEL: 'debug',
      }),
    ).toMatchObject({
      network: { rpcUrl: 'https://rpc.example.com/key' },
      port: 4000,
      host: '0.0.0.0',
      corsOrigins: ['https://a.example.com', 'http://localhost:3000'],
      logLevel: 'debug',
    });
  });

  it.each([
    ['DATABASE_URL', 'mysql://secret-value'],
    ['STELLAR_RPC_URL', 'http://secret-value.example.com'],
    ['PORT', 'secret-value'],
    ['CORS_ORIGINS', 'https://secret-value.example.com/path'],
    ['LOG_LEVEL', 'secret-value'],
  ])('names a wrong %s and does not show its value', (name, value) => {
    const read = () => readEnv({ DATABASE_URL, [name]: value });
    expect(read).toThrow(new RegExp(`${name}: `));
    expect(read).not.toThrow(/secret/);
  });

  it('refuses a database URL with a space, and does not show it', () => {
    const read = () => readEnv({ DATABASE_URL: 'postgresql://u:p w@h/x' });
    expect(read).toThrow(/DATABASE_URL: must be/);
    expect(read).not.toThrow(/p w/);
  });

  it('refuses a network without a deployment record', () => {
    expect(() => readEnv({ DATABASE_URL, STELLAR_NETWORK: 'mainnet' })).toThrow();
  });
});
