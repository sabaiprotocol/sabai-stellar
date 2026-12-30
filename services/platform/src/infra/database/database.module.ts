import { type DynamicModule, Module } from '@nestjs/common';
import { DATABASE_OPTIONS, Database, type DatabaseOptions } from './database.ts';

@Module({})
export class DatabaseModule {
  static forRoot(options: DatabaseOptions): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [{ provide: DATABASE_OPTIONS, useValue: options }, Database],
      exports: [Database],
    };
  }
}
