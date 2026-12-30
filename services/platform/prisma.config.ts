import './src/config/load-env-file.ts';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

/** `contract emit` and `migration plan` need no database. Thus the URL can be empty. */
export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/infra/database/contract.prisma',
    migrations: { dir: './migrations' },
    db: { connection: process.env.DATABASE_URL ?? '' },
  }),
});
