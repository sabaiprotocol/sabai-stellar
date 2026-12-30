import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads `services/platform/.env` if it exists. A variable that is already set
 * keeps its value. The path is the same from `src/config` and `dist/config`.
 */
const file = path.resolve(import.meta.dirname, '../../.env');
if (existsSync(file)) process.loadEnvFile(file);
