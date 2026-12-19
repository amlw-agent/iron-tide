// The path as the request log records it: no query string, and no path segment that is a secret or a personal
// identifier. Push tokens (/me/devices/<token>) and other players' account ids (/friends/<id>, /blocks/<id>) become the
// route's parameter name. Game, invite, session and report ids are kept: they identify records, not people.
const REDACT: [RegExp, string][] = [
  [/^((?:\/api)?\/me\/devices)\/[^/]+/, "$1/:token"],
  [/^((?:\/api)?\/friends)\/[^/]+/, "$1/:id"],
  [/^((?:\/api)?\/blocks)\/[^/]+/, "$1/:id"],
];
export function logPath(url: string): string {
  let path = url.split("?")[0] ?? "/";
  for (const [re, to] of REDACT) path = path.replace(re, to);
  return path;
}
