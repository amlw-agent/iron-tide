/** Text may use **bold** only. Everything else is plain text, so web and iOS render it the same way. */
export type Block =
  | { k: "p"; text: string }
  | { k: "h"; text: string }
  | { k: "list"; items: string[] }
  | { k: "table"; head: string[]; rows: string[][] }
  | { k: "note"; tone: "tip" | "warn"; text: string };
export interface Chapter { id: string; title: string; summary: string; blocks: Block[] }
export interface Rulebook { chapters: Chapter[] }
