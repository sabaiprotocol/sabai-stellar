import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { loggerParams } from './logging.ts';

/** Logs through the settings of the service, and gives back the lines. */
function logged(write: (logger: pino.Logger) => void): string {
  let text = '';
  const { pinoHttp } = loggerParams({ logLevel: 'info' });
  const { level, serializers, hooks } = pinoHttp as pino.LoggerOptions;
  write(
    pino({ level, serializers, hooks } as pino.LoggerOptions, {
      write: (line: string) => {
        text += line;
      },
    }),
  );
  return text;
}

describe('the log', () => {
  it('has no password and no key of a URL, in a text and in an error', () => {
    const url = 'postgresql://user:secret-pw@db.example.com:5432/platform';
    const rpc = 'https://rpc.example.com/v1/secret-key?token=secret-token';
    const text = logged((logger) => {
      logger.warn(`Try again: ${rpc}`);
      logger.error(new Error(`cannot connect to ${url}`));
      logger.error({ err: new Error('outer', { cause: new Error(`inner ${rpc}`) }) }, `x ${url}`);
    });
    expect(text.trim().split('\n')).toHaveLength(3);
    expect(text).toContain('db.example.com');
    expect(text).not.toContain('secret');
  });

  it('keeps the message of an object that also has an error', () => {
    const err = new Error('at https://rpc.example.com/v1/secret-key');
    const text = logged((logger) => logger.error({ err, msg: 'no page' }));
    expect(text.match(/"msg":/g)).toHaveLength(1);
    expect(JSON.parse(text).msg).toBe('no page');
    expect(text).not.toContain('secret');
  });

  it('has no key of a URL if the error has its own `msg`', () => {
    const error = Object.assign(new Error('at https://rpc.example.com/secret-key'), { msg: 'x' });
    expect(logged((logger) => logger.error(error))).not.toContain('secret');
  });

  it('has the path of a request, without its headers and its IP address', () => {
    const text = logged((logger) =>
      logger.info({
        req: {
          id: 1,
          method: 'GET',
          url: '/v1/events',
          headers: { 'x-forwarded-for': '203.0.113.7' },
          remoteAddress: '203.0.113.7',
        },
        res: { statusCode: 200, headers: { 'set-cookie': 'a' } },
      }),
    );
    expect(JSON.parse(text)).toMatchObject({
      req: { id: 1, method: 'GET', url: '/v1/events' },
      res: { statusCode: 200 },
    });
    expect(text).not.toMatch(/203\.0|headers|cookie/);
  });
});
