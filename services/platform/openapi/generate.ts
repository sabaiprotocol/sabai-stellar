// Writes docs/openapi.json and docs/platform-api.ts from the schemas of the API.
import { writeFileSync } from 'node:fs';
import { generatedFiles } from './files.ts';
import { format } from './format.ts';

for (const { file, text } of generatedFiles()) {
  writeFileSync(file, format(file, text));
  console.log(file);
}
