import type { z } from 'zod';
import { ApiError } from './api-error.ts';

/** Checks a part of a request. The error names the parameter, not its value. */
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  const name =
    issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : String(issue?.path[0] ?? '');
  throw new ApiError('invalid_request', `${name.slice(0, 100)}: ${issue?.message}`);
}
