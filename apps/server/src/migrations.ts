// Versioned schema migrations. Append new entries; never edit or reorder an applied one.
// Each runs once, in its own transaction, recorded in schema_migrations.
export interface Migration { id: number; name: string; sql: string }

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: "initial schema",
    // Matches the schema the server created before migrations existed, so existing databases adopt it as-is.
    sql: `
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
        status text not null default 'lobby',
        host_id uuid not null references users(id),
        invite_code text unique not null,
        config jsonb not null,
        state jsonb,
        version int not null default 0,
        history jsonb not null default '[]',
        turn_deadline timestamptz,
        warned boolean not null default false,
        winner text,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table if not exists seats (
        game_id uuid not null references games(id) on delete cascade,
        power text not null,
        kind text not null default 'open',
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
      );`,
  },
  {
    id: 2,
    name: "hash session tokens",
    // Sessions now store sha256(token), never the token itself. Old plaintext sessions are dropped (players sign in again).
    sql: `
      delete from sessions;
      alter table sessions rename column token to token_hash;
      alter table sessions add column last_used_at timestamptz not null default now();
      create index if not exists sessions_user_idx on sessions(user_id);
      create index if not exists games_deadline_idx on games(turn_deadline) where status = 'active';
      create index if not exists seats_user_idx on seats(user_id);`,
  },
];
