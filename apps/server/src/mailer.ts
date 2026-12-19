import { pool } from "./db";

export interface Mail { to: string; subject: string; text: string }
export interface Mailer { name: string; send(m: Mail): Promise<void> }

/** Default until a provider + key is configured: records the mail in the `outbox` table and logs it. */
class OutboxMailer implements Mailer {
  name = "outbox";
  async send(m: Mail) {
    await pool.query("insert into outbox (to_email, subject, body, provider) values ($1,$2,$3,$4)", [m.to, m.subject, m.text, this.name]);
    console.log(`[mail:stub] to=${m.to} subject=${m.subject}`);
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
