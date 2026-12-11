import pg from "pg";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://game:game@localhost:5432/game_dev" });

export async function migrate() {
  await pool.query(`
    create extension if not exists pgcrypto;
    create table if not exists users (
      id uuid primary key default gen_random_uuid(),
      email text unique not null,
      name text not null,
      pass_hash text not null,
      notify boolean not null default true,
      created_at timestamptz not null default now()
    );
    create table if not exists sessions (
      token text primary key,
      user_id uuid not null references users(id) on delete cascade,
      created_at timestamptz not null default now()
    );
    create table if not exists games (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      status text not null default 'lobby',          -- lobby | active | finished
      host_id uuid not null references users(id),
      invite_code text unique not null,
      config jsonb not null,                          -- { seed, toggles, turnHours }
      state jsonb,                                    -- engine GameState (authoritative, includes rng)
      version int not null default 0,
      history jsonb not null default '[]',            -- undo snapshots for the current turn
      turn_deadline timestamptz,
      warned boolean not null default false,
      winner text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists seats (
      game_id uuid not null references games(id) on delete cascade,
      power text not null,
      kind text not null default 'open',              -- open | human | bot
      user_id uuid references users(id),
      primary key (game_id, power)
    );
    create table if not exists game_events (
      id bigserial primary key,
      game_id uuid not null references games(id) on delete cascade,
      version int not null,
      user_id uuid,
      kind text not null,
      payload jsonb,
      created_at timestamptz not null default now()
    );
    create table if not exists outbox (
      id bigserial primary key,
      to_email text not null, subject text not null, body text not null,
      provider text not null, created_at timestamptz not null default now()
    );
  `);
}
