import Fastify from "fastify";
import { newGame } from "@game/engine";

const app = Fastify({ logger: true });
app.get("/health", async () => ({ ok: true, engine: newGame(1).round === 1 }));

const port = Number(process.env.PORT ?? 3001);
app.listen({ port, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
