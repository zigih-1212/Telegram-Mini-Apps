import { Global, Module, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Pool } from "pg";

export const DATABASE_POOL = Symbol("DATABASE_POOL");

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const connectionString = config.get<string>("DATABASE_URL");
        if (!connectionString) throw new Error("DATABASE_URL must be configured");
        return new Pool({
          connectionString,
          connectionTimeoutMillis: 2_000,
          idleTimeoutMillis: 30_000,
        });
      },
    },
    {
      provide: "DATABASE_SHUTDOWN",
      inject: [DATABASE_POOL],
      useFactory: (pool: Pool) => ({ onModuleDestroy: () => pool.end() } satisfies OnModuleDestroy),
    },
  ],
  exports: [DATABASE_POOL],
})
export class DatabaseModule {}
