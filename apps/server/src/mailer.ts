import { pool } from "./db";

export interface Mail { to: string; subject: string; text: string }
export interface Mailer { name: string; send(m: Mail): Promise<void> }

/**
 * What kind of mail this is, for logs: never the subject itself (it can hold a sign-in code, a game or player name).
 */
export function mailCategory(subject: string): string {
  if (subject.startsWith("Your Iron Tide sign-in code")) return "sign-in code";
  if (subject.startsWith("Iron Tide chat report")) return "chat report";
  if (subject.startsWith("Iron Tide name report")) return "name report";
  if (/invited you to/.test(subject)) return "invite";
  if (/your turn|Your turn|is over:/.test(subject)) return "game";
  return "other";
}

/**
 * Default until a provider + key is configured: records the mail in the `outbox` table. The log line says only that a
 * mail was recorded (its outbox id and category): never the address, subject or body.
 */
class OutboxMailer implements Mailer {
  name = "outbox";
  async send(m: Mail) {
    const { rows } = await pool.query("insert into outbox (to_email, subject, body, provider) values ($1,$2,$3,$4) returning id", [m.to, m.subject, m.text, this.name]);
    console.log(`[mail:outbox] recorded #${rows[0].id} (${mailCategory(m.subject)}); no mail provider configured, not sent`);
  }
}

/** Generic HTTPS provider, enabled when EMAIL_PROVIDER=http and EMAIL_API_KEY is set. Adapt `buildRequest` to the chosen vendor. */
class HttpMailer implements Mailer {
  name = "http";
  constructor(private key: string, private from: string, private url: string) {}
  async send(m: Mail) {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.key}` },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, text: m.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`mail provider ${res.status}`);
  }
}

export function createMailer(): Mailer {
  const key = process.env.EMAIL_API_KEY;
  if (process.env.EMAIL_PROVIDER === "http" && key) {
    return new HttpMailer(key, process.env.EMAIL_FROM ?? "turns@example.com", process.env.EMAIL_API_URL ?? "https://api.resend.com/emails");
  }
  return new OutboxMailer();
}
export let mailer: Mailer = createMailer();
export const setMailer = (m: Mailer) => { mailer = m; };
