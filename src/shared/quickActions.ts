// Quick action buttons under the input (src/main/quickActions.ts): pure cleaning of the saved list –
// trimmed names and texts, empty rows dropped, a valid kind and an id for every button – and the optional icons.
import type { QuickAction } from "./api";

/** Icons a quick action can show instead of its name: SVG path data on a 16×16 grid, drawn with a stroke */
export const QA_ICONS: Record<string, string> = {
  power: "M8 1.8v6M4.6 3.9a5.3 5.3 0 1 0 6.8 0",
  restart: "M2.8 8a5.2 5.2 0 1 0 1.6-3.8M2.6 1.9v2.6h2.6",
  sleep: "M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z",
  play: "M5 3.2v9.6L12.6 8z",
  stop: "M4 4h8v8H4z",
  terminal: "M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5",
  check: "M3 8.5l3 3 7-7",
  upload: "M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10.5v2.5h11v-2.5",
  download: "M8 2.5v8M5 7.5l3 3 3-3M2.5 10.5v2.5h11v-2.5",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9",
  bolt: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z",
};

/** SVG markup of a quick action icon, or "" for an unknown key */
export function quickActionIconSvg(icon: string | undefined, size = 15): string {
  const d = icon ? QA_ICONS[icon] : undefined;
  if (!d) return "";
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** Clean the list from the settings: keep only rows with a name and a text, normalise kind and id */
export function cleanQuickActions(list: QuickAction[] | null | undefined): QuickAction[] {
  const out: QuickAction[] = [];
  for (const a of Array.isArray(list) ? list : []) {
    const name = (a?.name ?? "").trim();
    const text = (a?.text ?? "").trim();
    if (!name || !text) continue;
    const row: QuickAction = {
      id: (a.id ?? "").trim() || `qa${out.length + 1}`,
      name,
      kind: a.kind === "shell" ? "shell" : "command",
      text,
    };
    if (a.icon && Object.prototype.hasOwnProperty.call(QA_ICONS, a.icon)) row.icon = a.icon;
    out.push(row);
  }
  return out;
}
