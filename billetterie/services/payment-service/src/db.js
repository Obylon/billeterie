import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

export function createPool(config) {
  return new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5000,
  });
}

/** Applique dans l'ordre les fichiers de migrations/ pas encore passés, sous un verrou pour plusieurs instances. */
export async function migrate(pool, log = console) {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(8083)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const { rows } = await client.query("SELECT name FROM schema_migration");
    const applied = new Set(rows.map(({ name }) => name));
    const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files.filter((name) => !applied.has(name))) {
      const sql = await readFile(new URL(file, MIGRATIONS), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migration (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        log.info(`Migration appliquée : ${file}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(8083)").catch(() => {});
    client.release();
  }
}
