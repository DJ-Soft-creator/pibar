// Fonts of the window: the offered list and the CSS value behind each. Inter comes with PiBar (npm package
// @fontsource-variable/inter, SIL Open Font License), the others are part of macOS. The chosen one is put on the root
// element as `--font` (src/main/layout.ts, src/quick/index.ts); code and the terminal keep their monospace font.

const SYSTEM = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", sans-serif';

/** Offered fonts: id in the settings, name in the list ("" = the system font, named by the dialog), CSS value */
export const FONTS: readonly { id: string; name: string; css: string }[] = [
  { id: "system", name: "", css: SYSTEM },
  { id: "inter", name: "Inter", css: `"Inter Variable", ${SYSTEM}` },
  { id: "avenir", name: "Avenir Next", css: `"Avenir Next", ${SYSTEM}` },
  { id: "helvetica", name: "Helvetica Neue", css: `"Helvetica Neue", ${SYSTEM}` },
];

/** The font for a stored value; anything unknown (older config, a typo) counts as the system font */
export function normalizeFont(id: unknown): string {
  return FONTS.find((f) => f.id === id)?.id ?? "system";
}

/** CSS font-family of a stored value */
export function fontCss(id: unknown): string {
  return FONTS.find((f) => f.id === normalizeFont(id))!.css;
}

/** Use the font in this window */
export function applyFont(id: unknown) {
  document.documentElement.style.setProperty("--font", fontCss(id));
}
