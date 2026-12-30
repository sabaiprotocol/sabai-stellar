import { errorText } from '../common/redact.ts';

/** Starts a process. A failed start prints one line and exits with 1. */
export function run(start: () => Promise<void>): void {
  start().catch((error: unknown) => {
    process.stderr.write(`Cannot start: ${errorText(error)}\n`);
    process.exit(1);
  });
}
