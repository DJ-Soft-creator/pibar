// Pure part of the version check (freshVersion.ts), tested in webapp/test/freshVersion.test.ts: which build a page
// belongs to and what to do when the server has another one.

/** The hashed script and style files a page names (their names change with every build); "" = none (dev server) */
export function buildOf(html: string): string {
  return [...new Set(html.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? [])].sort().join(" ");
}

/**
 * What to do about the version the server names: nothing, load it (`safe`: nothing gets lost), or only offer it.
 * `tried` is the version the page was already loaded again for: a second time would go round in circles.
 */
export function nextStep(running: string, served: string, tried: string, safe: boolean): "none" | "reload" | "offer" {
  if (!running || !served || running === served) return "none";
  return safe && tried !== served ? "reload" : "offer";
}
