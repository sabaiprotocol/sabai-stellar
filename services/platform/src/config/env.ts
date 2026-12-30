import './load-env-file.ts';
import path from 'node:path';
import { forNetwork, type Network, TESTNET } from '@sabai/chain';
import { z } from 'zod';

/** `KEY=` in an .env file means "not set". */
const optional = <T extends z.ZodType>(inner: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), inner.optional());

/** `services/platform/{src,dist}/config` is four folders below the repository root. */
const DEPLOYMENTS_DIR = path.resolve(import.meta.dirname, '../../../../deployments');

/** The networks that have a deployment record. */
const NETWORKS: Readonly<Record<string, Network>> = { [TESTNET.name]: TESTNET };

const origin = z
  .string()
  .refine((value) => URL.canParse(value) && new URL(value).origin === value, {
    message: 'must be a list of origins, for example https://app.example.com',
  });

const schema = z.object({
  DATABASE_URL: z
    .string()
    // A space is not permitted: the log removes a URL up to the first space.
    .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgresql:// URL without spaces'),
  STELLAR_NETWORK: optional(z.string()),
  STELLAR_RPC_URL: optional(z.url({ protocol: /^https$/ })),
  DEPLOYMENTS_DIR: optional(z.string()),
  HOST: optional(z.string()),
  PORT: optional(z.coerce.number().int().min(1).max(65_535)),
  CORS_ORIGINS: optional(
    z
      .string()
      .transform((list) =>
        list
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      )
      .pipe(z.array(origin)),
  ),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
});

/** The configuration of the two processes. */
export interface Env {
  databaseUrl: string;
  network: Network;
  /** The deployment record of the network. */
  deploymentFile: string;
  host: string;
  port: number;
  corsOrigins: string[];
  logLevel: string;
}

/** The injection token of `Env`. */
export const ENV = Symbol('ENV');

/**
 * Checks the variables and names each wrong one. The message never contains a
 * value, because a database URL holds a password and an RPC URL can hold a key.
 */
export function readEnv(raw: Readonly<Record<string, string | undefined>> = process.env): Env {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `${String(issue.path[0])}: ${issue.message}`);
    throw new Error(`Invalid environment:\n  ${lines.join('\n  ')}`);
  }
  const env = parsed.data;
  const known = forNetwork(NETWORKS, env.STELLAR_NETWORK);
  return {
    databaseUrl: env.DATABASE_URL,
    network: { ...known, rpcUrl: env.STELLAR_RPC_URL ?? known.rpcUrl },
    deploymentFile: path.join(env.DEPLOYMENTS_DIR ?? DEPLOYMENTS_DIR, `${known.name}.json`),
    host: env.HOST ?? '127.0.0.1',
    port: env.PORT ?? 3300,
    corsOrigins: env.CORS_ORIGINS ?? [],
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
