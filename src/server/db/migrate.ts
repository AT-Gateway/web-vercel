import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

type Client = { query: (sql: string, params?: any[]) => Promise<any> };

const MIGRATION_LOCK = "hashtext('sms_gateway_migrations_v2')";
/** Long enough for another instance to finish; then this start fails and the next request retries. */
const LOCK_TIMEOUT = '8s';

async function readApplied(client: Client): Promise<Set<string>> {
  const table = await client.query(`SELECT to_regclass('schema_migrations') IS NOT NULL AS found`);
  if (!table.rows[0]?.found) return new Set();
  const res = await client.query('SELECT id FROM schema_migrations');
  return new Set(res.rows.map((r: { id: string }) => r.id));
}

async function runMigrations(
  pool: Pool,
  migrations: Array<{ id: string; sql: string }>,
) {
  const client = await pool.connect();
  let broken = false;
  try {
    // Nearly every start: nothing to do, so take no lock. A start must never be able to
    // wait on another instance when the database is already up to date.
    const applied = await readApplied(client);

    for (const migration of [...migrations].sort((a, b) => a.id.localeCompare(b.id))) {
      if (applied.has(migration.id)) continue;

      try {
        await client.query('BEGIN');
        // Several serverless instances may start at once. The lock belongs to the transaction
        // (not the session), so it can't outlive it: a session lock stays behind when an
        // instance is frozen or a connection pooler hands the session to someone else.
        await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
        await client.query(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            id TEXT PRIMARY KEY,
            run_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )
        `);
        // Another instance may have applied it while this one waited.
        const done = await client.query('SELECT 1 FROM schema_migrations WHERE id = $1', [migration.id]);
        if (done.rows.length === 0) {
          await client.query(migration.sql);
          await client.query('INSERT INTO schema_migrations(id) VALUES ($1)', [migration.id]);
          // eslint-disable-next-line no-console
          console.log(`[migrate] applied ${migration.id}`);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw err;
      }
    }
  } finally {
    client.release(broken);
  }
}

/**
 * Minimal SQL migration runner using .sql files from disk. Useful for local scripts.
 */
export async function applyMigrations(pool: Pool, migrationsDir: string) {
  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const migrations = await Promise.all(
    files.map(async (file) => ({
      id: file,
      sql: await fs.readFile(path.join(migrationsDir, file), 'utf8'),
    }))
  );

  await runMigrations(pool, migrations);
}

/**
 * Migration runner for serverless/Next bundling. SQL is imported from TypeScript
 * so Vercel does not need runtime filesystem access to migration files.
 */
export async function applyMigrationsFromSql(
  pool: Pool,
  migrations: Array<{ id: string; sql: string }>
) {
  await runMigrations(pool, migrations);
}
