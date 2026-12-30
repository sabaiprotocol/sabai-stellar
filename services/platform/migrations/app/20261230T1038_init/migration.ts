#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7727ed771d01353f8e3d19efb909707bb7c9df1e6481c46af3064b6f46b8202f/contract';
import endContract from '../../snapshots/7727ed771d01353f8e3d19efb909707bb7c9df1e6481c46af3064b6f46b8202f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createTable({
        schema: 'public',
        table: 'deployments',
        columns: [
          col('contracts', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('created_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('generation', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('network', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('payment_asset', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('start_ledger', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'deployments_status_check_129a1ab0',
            sql`"status" IN ('active', 'retired')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'event_gaps',
        columns: [
          col('deployment_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('detected_at', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('from_ledger', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('resolved_at', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('to_ledger', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'event_gaps_reason_check_56d69dc1',
            sql`"reason" IN ('rpc_retention', 'network_reset')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ledger_cursor',
        columns: [
          col('cursor', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deployment_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('last_ledger', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
          col('latest_ledger', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
          col('updated_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['deployment_id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'raw_events',
        columns: [
          col('accounts', 'text[]', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('closed_at', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('contract_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('decode_status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('deployment_id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('event_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ledger', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8number@1' } }),
          col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('topics_xdr', 'text[]', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('tx_hash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('value_xdr', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['deployment_id', 'event_id']),
          checkExpression(
            'raw_events_accounts_elem_not_null_d2ffb185',
            sql`array_position("accounts", NULL) IS NULL`,
          ),
          checkExpression(
            'raw_events_decode_status_check_bd9a5801',
            sql`"decode_status" IN ('decoded', 'unknown', 'failed')`,
          ),
          checkExpression(
            'raw_events_topics_xdr_elem_not_null_e326c2f9',
            sql`array_position("topics_xdr", NULL) IS NULL`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'deployments',
        constraint: 'deployments_network_generation_key',
        columns: ['network', 'generation'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'deployments',
        index: 'deployments_one_active_67210e90',
        columns: ['network'],
        extras: { where: sql`(status = 'active'::text)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'event_gaps',
        index: 'event_gaps_deployment_id_idx_117bf120',
        columns: ['deployment_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'event_gaps',
        index: 'event_gaps_one_open_reset_9148bf7c',
        columns: ['deployment_id'],
        extras: {
          where: sql`((reason = 'network_reset'::text) AND (resolved_at IS NULL))`,
          unique: true,
        },
      }),
      this.createIndex({
        schema: 'public',
        table: 'raw_events',
        index: 'raw_events_accounts_8a14d9cd',
        columns: ['accounts'],
        extras: { type: 'gin' },
      }),
      this.createIndex({
        schema: 'public',
        table: 'raw_events',
        index: 'raw_events_deployment_id_contract_id_name_event_id_idx_cf8242d5',
        columns: ['deployment_id', 'contract_id', 'name', 'event_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'raw_events',
        index: 'raw_events_deployment_id_name_event_id_idx_2e7b8a34',
        columns: ['deployment_id', 'name', 'event_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'raw_events',
        index: 'raw_events_tx_hash_idx_a608fa08',
        columns: ['tx_hash'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'event_gaps',
        foreignKey: {
          name: 'event_gaps_deployment_id_fkey',
          columns: ['deployment_id'],
          references: { schema: 'public', table: 'deployments', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ledger_cursor',
        foreignKey: {
          name: 'ledger_cursor_deployment_id_fkey',
          columns: ['deployment_id'],
          references: { schema: 'public', table: 'deployments', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'raw_events',
        foreignKey: {
          name: 'raw_events_deployment_id_fkey',
          columns: ['deployment_id'],
          references: { schema: 'public', table: 'deployments', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
