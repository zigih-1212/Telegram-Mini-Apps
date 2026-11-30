import "reflect-metadata";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";

const migrationName = "001_initial.sql";

async function runMigrations(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL must be configured before running migrations");

  const sql = await readFile(join(__dirname, migrationName), "utf8");
  const pool = new Pool({ connectionString });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [731_204_001]);
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

      const applied = await client.query<{ version: string }>(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [migrationName],
      );
      if (applied.rowCount === 0) {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(version) VALUES ($1)", [migrationName]);
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

void runMigrations().catch((error: unknown) => {
  console.error("Database migration failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
