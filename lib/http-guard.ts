/** Optional shared-secret checks for a public deployment. Both are no-ops when the env var is unset (local dev). */
export function chatAllowed(req: Request): boolean {
  const token = process.env.CHAT_ACCESS_TOKEN;
  return !token || req.headers.get("x-access-token") === token;
}

/** The debug endpoint exposes the whole fake DB, so it needs DEBUG_TOKEN, except in local dev. */
export function debugAllowed(req: Request): boolean {
  const token = process.env.DEBUG_TOKEN;
  if (token) return req.headers.get("x-debug-token") === token;
  return process.env.NODE_ENV !== "production" || process.env.ALLOW_DEBUG === "1";
}
