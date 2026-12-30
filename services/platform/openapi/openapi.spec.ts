import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ApiModule } from '../src/apps/api/api.module.ts';
import { readEnv } from '../src/config/env.ts';
import { createHttpApp } from '../src/platform/http-app.ts';
import { generatedFiles } from './files.ts';
import { format } from './format.ts';
import { ROUTES } from './routes.ts';

describe('OpenAPI', () => {
  it('has the files that the schemas give (run `npm run openapi` if not)', () => {
    for (const { file, text } of generatedFiles()) {
      expect(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), file).toBe(format(file, text));
    }
  });

  it('describes each route that the API serves, and all are GET', async () => {
    const env = readEnv({ DATABASE_URL: 'postgresql://127.0.0.1:1/none', LOG_LEVEL: 'silent' });
    const app = await createHttpApp(ApiModule.forRoot(env), env);
    const served: string[] = [];
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRoute', ({ method, url }) => {
        for (const m of [method].flat()) if (m !== 'HEAD') served.push(`${m} ${url}`);
      });
    await app.init();
    await app.close();
    expect(served.sort()).toEqual(
      ROUTES.map(({ path }) => `GET ${path.replace(/\{(\w+)\}/g, ':$1')}`).sort(),
    );
  });
});
