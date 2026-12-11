import pg from "pg";

const url = process.env.DATABASE_URL ?? "postgres://game:game@localhost:5432/game_dev";
const client = new pg.Client({ connectionString: url });
await client.connect();
const { rows } = await client.query("select version()");
console.log("DB ok:", rows[0].version);
await client.end();
