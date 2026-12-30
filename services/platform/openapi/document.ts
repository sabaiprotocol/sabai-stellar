import { z } from 'zod';
import { API_ERROR_STATUS } from '../src/common/api-error.ts';
import { ROUTES, type Route } from './routes.ts';

export type JsonSchema = z.core.JSONSchema.BaseSchema;

const REF = '#/components/schemas/';

const errorSchema = z
  .object({
    error: z.object({
      code: z.enum(Object.keys(API_ERROR_STATUS) as (keyof typeof API_ERROR_STATUS)[]),
      message: z.string(),
    }),
  })
  .meta({ id: 'ApiError' });

/** Removes what `format` or `type` already says, and lets a later version add fields. */
const override = ({ jsonSchema }: { jsonSchema: JsonSchema }) => {
  if (jsonSchema.format === 'date-time' || jsonSchema.type === 'integer') {
    delete jsonSchema.pattern;
  }
  if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
};

function componentSchemas(): Record<string, JsonSchema> {
  const { schemas } = z.toJSONSchema(z.globalRegistry, { uri: (id) => REF + id, override });
  return Object.fromEntries(
    Object.entries(schemas)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, { $schema: _, $id: __, ...schema }]) => [id, schema]),
  );
}

/** Zod keeps the id of a schema. OpenAPI refers to it. */
function refTo(schema: z.ZodType) {
  const id = z.globalRegistry.get(schema)?.id;
  if (!id) throw new Error('a response schema has no id');
  return { $ref: REF + id };
}

function parameters(where: 'path' | 'query', object: z.ZodObject | undefined) {
  return Object.entries(object?.shape ?? {}).map(([name, field]) => {
    const id = z.globalRegistry.get(field instanceof z.ZodOptional ? field.unwrap() : field)?.id;
    const { $schema: _, ...schema } = z.toJSONSchema(field, { io: 'input', override });
    return {
      name,
      in: where,
      required: where === 'path',
      schema: id ? { $ref: REF + id } : schema,
    };
  });
}

const body = (description: string, schema: z.ZodType) => ({
  description,
  content: { 'application/json': { schema: refTo(schema) } },
});

function operation({ id, summary, params, query, response, errors }: Route) {
  return {
    operationId: id,
    summary,
    parameters: [...parameters('path', params), ...parameters('query', query)],
    responses: Object.fromEntries([
      ['200', body('OK', response)],
      ...[...errors, 'internal' as const].map((code) => [
        String(API_ERROR_STATUS[code]),
        body(code, errorSchema),
      ]),
    ]),
  };
}

export function buildDocument() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Sabai platform API',
      version: '1',
      description:
        'A read copy of the events of the Sabai contracts on Stellar. The chain is the source of truth.',
    },
    paths: Object.fromEntries(ROUTES.map((route) => [route.path, { get: operation(route) }])),
    components: { schemas: componentSchemas() },
  };
}
