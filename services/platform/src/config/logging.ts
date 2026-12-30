import type { Params } from 'nestjs-pino';
import { stdSerializers } from 'pino';
import { errorText, redactUrls } from '../common/redact.ts';
import type { Env } from './env.ts';

/** `pino` copies the message and the stack of an error. Each can quote a URL. */
function serializeError(error: Error): object {
  const { type, message, stack } = stdSerializers.err(error);
  return { type, message: redactUrls(message), stack: redactUrls(stack) };
}

/**
 * One JSON line for each event, in both processes.
 *
 * A request line has the method, the path and the status. It has no IP address
 * and no headers: the path can contain a wallet address, and the two together
 * would tell who owns the wallet.
 */
export function loggerParams(env: Pick<Env, 'logLevel'>): Params {
  return {
    pinoHttp: {
      level: env.logLevel,
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        err: serializeError,
      },
      hooks: {
        logMethod(args, method) {
          const safe: unknown[] = args.map((arg) =>
            typeof arg === 'string' ? redactUrls(arg) : arg,
          );
          // Without a message, `pino` takes the one of the error, before any serializer.
          const [first, message] = args as [unknown, unknown?];
          const hasMessage = message !== undefined || Object(first).msg !== undefined;
          if (!hasMessage && typeof first === 'object' && first !== null) {
            const error = 'err' in first ? first.err : first;
            if (error instanceof Error) safe[1] = errorText(error);
          }
          method.apply(this, safe as typeof args);
        },
      },
      autoLogging: {
        // The probes would fill the log.
        ignore: (req) =>
          /^\/(health|ready)(\?|$)/.test(
            (req as { originalUrl?: string }).originalUrl ?? req.url ?? '',
          ),
      },
    },
  };
}
