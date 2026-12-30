import path from 'node:path';
import { buildDocument } from './document.ts';
import { typesOf } from './types.ts';

const DOCS = path.resolve(import.meta.dirname, '../../../docs');

/** The generated files, before Biome formats them. */
export function generatedFiles(): { file: string; text: string }[] {
  const document = buildDocument();
  return [
    { file: path.join(DOCS, 'openapi.json'), text: JSON.stringify(document) },
    { file: path.join(DOCS, 'platform-api.ts'), text: typesOf(document.components.schemas) },
  ];
}
