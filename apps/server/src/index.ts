import Fastify from "fastify";
import cors from "@fastify/cors";
import { migrate, pool } from "./db";
import { passOverdue, registerRoutes, warnSoon } from "./games";

export async function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });
  await app.register(cors, { origin: true });
  app.get("/health", async () => ({ ok: true }));
  registerRoutes(app);
  return app;
}

if (process.env.NODE_ENV !== "test") {
  await migrate();
  const app = await buildApp();
  const tick = async () => { try { await passOverdue(); await warnSoon(); } catch (e) { app.log.error(e); } };
  setInterval(tick, 15_000);
  const port = Number(process.env.PORT ?? 3001);
  app.listen({ port, host: "0.0.0.0" }).catch((err) => { app.log.error(err); process.exit(1); });
  process.on("SIGTERM", async () => { await app.close(); await pool.end(); });
}
