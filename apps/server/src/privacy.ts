// The public privacy policy page (https://irontide1942.com/privacy), rendered from docs/PRIVACY.md, the only copy.
// The community rules (/community, docs/COMMUNITY.md) use the same renderer: see registerCommunityRoute.
import type { FastifyInstance } from "fastify";
import { chrome } from "@game/design";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** NAME_FILE, or NAME.md beside the bundle (the Docker image), or docs/NAME.md in the repo (dev, tests). */
export function findDoc(name: "PRIVACY" | "COMMUNITY"): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [process.env[`${name}_FILE`], path.join(here, `${name}.md`), path.join(here, `../../../docs/${name}.md`)];
  return candidates.find((p): p is string => !!p && fs.existsSync(p)) ?? null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Inline markdown: `code`, **bold**, [text](url) and bare https links. Input is escaped first. */
function inline(text: string): string {
  const codes: string[] = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_m, c: string) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:])/g, '$1<a href="$2">$2</a>');
  s = s.replace(/(^|[\s(])([\w.+-]+@[\w-]+(?:\.[\w-]+)+\b)/g, '$1<a href="mailto:$2">$2</a>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `<code>${codes[Number(i)]}</code>`);
}

/** The small subset of markdown PRIVACY.md uses: # and ## headings, paragraphs, and "- " lists (indented lines continue an item). */
export function renderMarkdown(md: string): string {
  const out: string[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  const flushPara = () => { if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join("")}</ul>`); list = null; };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (!line.trim()) { flushPara(); flushList(); }
    else if (h) { flushPara(); flushList(); const n = h[1]!.length; out.push(`<h${n}>${inline(h[2]!)}</h${n}>`); }
    else if (/^[-*]\s+/.test(line)) { flushPara(); (list ??= []).push(line.replace(/^[-*]\s+/, "")); }
    else if (list && /^\s+/.test(line)) list[list.length - 1] += " " + line.trim();
    else { flushList(); para.push(line.trim()); }
  }
  flushPara(); flushList();
  return out.join("\n");
}

export function privacyPage(md: string, fallbackTitle = "Privacy policy"): string {
  const title = /^#\s+(.*)$/m.exec(md)?.[1]?.trim() ?? fallbackTitle;
  const c = chrome;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: ${c.ink}; color: ${c.text}; font: 16px/1.6 Inter, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 16px 64px; }
  h1, h2 { font-family: "Cormorant Garamond", Georgia, serif; color: ${c.brass}; line-height: 1.2; }
  h1 { font-size: 34px; margin: 0 0 8px; padding-bottom: 12px; border-bottom: 1px solid ${c.line}; }
  h2 { font-size: 24px; margin: 32px 0 8px; }
  a { color: ${c.brass}; text-decoration-color: ${c.brass2}; overflow-wrap: anywhere; }
  strong { color: ${c.paper}; }
  code { background: ${c.ink3}; border: 1px solid ${c.lineSoft}; border-radius: 4px; padding: 0 4px; font-size: 0.9em; }
  ul { padding-left: 22px; } li { margin: 6px 0; }
  footer { margin-top: 40px; color: ${c.dim}; font-size: 14px; }
</style></head>
<body><main>
${renderMarkdown(md)}
<footer><a href="/">Play Iron Tide</a></footer>
</main></body></html>`;
}

/** Serves a markdown document from docs/ as a page at /route and /route/ (404 if the file isn't there). */
function registerDocRoute(app: FastifyInstance, route: string, name: "PRIVACY" | "COMMUNITY", fallbackTitle: string) {
  const file = findDoc(name);
  const html = file ? privacyPage(fs.readFileSync(file, "utf8"), fallbackTitle) : null;
  const handler = async (_req: unknown, reply: import("fastify").FastifyReply) => html
    ? reply.type("text/html; charset=utf-8").header("cache-control", "public, max-age=3600").send(html)
    : reply.code(404).send({ error: "not found" });
  app.get(route, handler);
  app.get(`${route}/`, handler);
}

export function registerPrivacyRoute(app: FastifyInstance) { registerDocRoute(app, "/privacy", "PRIVACY", "Privacy policy"); }

/** The community rules page (https://irontide1942.com/community), rendered from docs/COMMUNITY.md, the only copy. */
export function registerCommunityRoute(app: FastifyInstance) { registerDocRoute(app, "/community", "COMMUNITY", "Community rules"); }
