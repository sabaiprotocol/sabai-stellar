import { StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';
import { contractsSchema } from '../deployment/deployment-record.ts';

/** The requests and the responses of the history. The OpenAPI file comes from here. */

export const contractKey = z
  .enum(contractsSchema.keyof().options)
  .meta({ id: 'ContractKey', description: 'The key of a contract in the deployment record.' });

const limit = z
  .string()
  .regex(/^([1-9]\d?|1\d\d|200)$/, 'must be a whole number from 1 to 200')
  .transform(Number)
  .default(50)
  .meta({ type: 'integer', minimum: 1, maximum: 200, default: 50 });
const cursor = z.string().max(200).optional();

export const eventsQuery = z.strictObject({
  contract: contractKey.optional(),
  name: z
    .string()
    .regex(/^\w{1,32}$/, 'must be an event name')
    .optional(),
  cursor,
  limit,
});
export const accountEventsQuery = z.strictObject({ cursor, limit });
export const accountParams = z.strictObject({
  address: z
    .string()
    .refine(
      (a) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a),
      'must be a G... or C... address',
    ),
});

const eventBase = z.object({
  id: z.string().meta({ description: 'Unique in one deployment. It sorts in ledger order.' }),
  ledger: z.number().int().min(0).max(4_294_967_295),
  closedAt: z.iso.datetime(),
  txHash: z.string(),
  contract: contractKey,
});

const decodedEvent = eventBase
  .extend({
    status: z.literal('decoded'),
    name: z.string(),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).meta({
      description:
        'The fields with the names of the contract. A 64-bit or 128-bit number is a string in the smallest units, and bytes are hex.',
    }),
  })
  .meta({ id: 'DecodedEvent' });

const rawEvent = eventBase
  .extend({
    status: z.enum(['unknown', 'failed']),
    name: z.string().nullable(),
    topicsXdr: z.array(z.string()),
    valueXdr: z.string(),
  })
  .meta({ id: 'RawEvent', description: 'An event that this version cannot decode, as XDR.' });

export const eventSchema = z
  .discriminatedUnion('status', [decodedEvent, rawEvent])
  .meta({ id: 'ContractEvent' });

export const eventsPage = z
  .object({
    items: z.array(eventSchema),
    nextCursor: z.string().nullable().meta({ description: 'Null on the last page.' }),
  })
  .meta({ id: 'EventsPage' });

export type EventsPageBody = z.infer<typeof eventsPage>;
export type EventBody = z.infer<typeof eventSchema>;
