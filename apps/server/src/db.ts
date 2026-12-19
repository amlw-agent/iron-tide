import pg from "pg";
import { MIGRATIONS } from "./migrations";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://game:game@localhost:5432/game_dev" });

// Advisory lock keys (arbitrary constants, one per job).
export const LOCK = { migrate: 4207_0001, timers: 4207_0002, deletion: 4207_0003 } as const;

/** Apply pending migrations. Safe to call from several instances at once: they queue on an advisory lock. */
export async function migrate(log: (m: string) => void = () => {}): Promise<number> {
  const db = await pool.connect();
  try {
    await db.query("select pg_advisory_lock($1)", [LOCK.migrate]);
    await db.query("create table if not exists schema_migrations (id int primary key, name text not null, applied_at timestamptz not null default now())");
    const done = new Set((await db.query("select id from schema_migrations")).rows.map((r) => r.id as number));
    let n = 0;
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await db.query("begin");
      try {
        await db.query(m.sql);
        await db.query("insert into schema_migrations (id, name) values ($1,$2)", [m.id, m.name]);
        await db.query("commit");
      } catch (e) { await db.query("rollback"); throw new Error(`migration ${m.id} (${m.name}) failed: ${(e as Error).message}`); }
      log(`migrated ${m.id}: ${m.name}`);
      n++;
    }
    return n;
  } finally {
    await db.query("select pg_advisory_unlock($1)", [LOCK.migrate]).catch(() => {});
    db.release();
  }
}

/** Run `fn` only if no other instance holds `key` right now; returns false when skipped. */
export async function exclusively(key: number, fn: () => Promise<void>): Promise<boolean> {
  const db = await pool.connect();
  try {
    const { rows } = await db.query("select pg_try_advisory_lock($1) as ok", [key]);
    if (!rows[0].ok) return false;
    try { await fn(); } finally { await db.query("select pg_advisory_unlock($1)", [key]); }
    return true;
  } finally { db.release(); }
}
