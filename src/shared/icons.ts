// Line icons (SVG, currentColor) for both windows – no emoji in the UI.
const svg = (body: string, size = 14) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const PATHS = {
  /** reminder (set) */
  clock: '<circle cx="8" cy="8.5" r="5.5"/><path d="M8 5.5v3l2 1.5"/>',
  /** reminder due */
  bell: '<path d="M4 11.5V7.5a4 4 0 0 1 8 0v4l1 1H3z"/><path d="M6.5 14a1.6 1.6 0 0 0 3 0"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/><circle cx="8" cy="8" r="4.6"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  more: '<circle cx="3.5" cy="8" r="0.6"/><circle cx="8" cy="8" r="0.6"/><circle cx="12.5" cy="8" r="0.6"/>',
  /** drag handle: two columns of dots */
  grip: '<circle cx="6" cy="4" r="0.7" fill="currentColor" stroke="none"/><circle cx="10" cy="4" r="0.7" fill="currentColor" stroke="none"/><circle cx="6" cy="8" r="0.7" fill="currentColor" stroke="none"/><circle cx="10" cy="8" r="0.7" fill="currentColor" stroke="none"/><circle cx="6" cy="12" r="0.7" fill="currentColor" stroke="none"/><circle cx="10" cy="12" r="0.7" fill="currentColor" stroke="none"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  edit: '<path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/>',
  undo: '<path d="M3 3v3.5h3.5"/><path d="M3 6.5A5.5 5.5 0 1 1 2.5 9"/>',
  redo: '<path d="M13 3v3.5H9.5"/><path d="M13 6.5A5.5 5.5 0 1 0 13.5 9"/>',
  insert: '<path d="M13 3v5a2 2 0 0 1-2 2H4"/><path d="M6.5 7.5L4 10l2.5 2.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  folder: '<path d="M1.75 4.25a1 1 0 0 1 1-1h3.4l1.5 1.5h5.6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z"/>',
  file: '<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3"/>',
  up: '<path d="M8 13V3.5M4 7.5l4-4 4 4"/>',
  down: '<path d="M8 3v9.5M4 8.5l4 4 4-4"/>',
  home: '<path d="M2.5 7.5 8 2.5l5.5 5"/><path d="M4 6.5v7h8v-7"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  star: '<path d="M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z"/>',
  /** tack: pin a session as a tab in the tab bar */
  tack: '<path d="M6 2.5h4M6.8 2.5v4L4.5 9h7L9.2 6.5v-4M8 9v4.5"/>',
  /** filter (funnel) */
  filter: '<path d="M2.5 3h11l-4.2 5.1v4.6l-2.6 1.3V8.1z"/>',
  /** journal */
  book: '<path d="M4 2.5h8.5v11H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5z"/><path d="M5.5 2.5v11M8 5.5h2.5"/>',
  screen: '<rect x="1.5" y="2.5" width="13" height="8.5" rx="1.5"/><path d="M8 11v2.5M5 13.5h6"/>',
  /** apps in the background: a window in front of another */
  apps: '<rect x="1.5" y="2.5" width="9.5" height="7.5" rx="1.5"/><path d="M1.5 5h9.5"/><path d="M13 5.8a1.5 1.5 0 0 1 1.5 1.4V12a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 12.2"/>',
  temperature: '<path d="M6.5 9V3.5a1.5 1.5 0 0 1 3 0V9a2.9 2.9 0 1 1-3 0z"/><path d="M8 6.5v4"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  cloud: '<path d="M4.6 12.5a2.7 2.7 0 0 1-.4-5.4 3.9 3.9 0 0 1 7.4-.6 3 3 0 0 1-.1 6z"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.2v2.9h-2.9"/>',
  /** collected messages: an inbox tray */
  tray: '<path d="M2 9.5h3.2l1 1.8h3.6l1-1.8H14"/><path d="M4 3h8l2 6.5V13H2V9.5z"/>',
  list: '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>',
  chat: '<path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 2.8V11h-1A1.5 1.5 0 0 1 2 9.5v-5A1.5 1.5 0 0 1 3.5 3z"/>',
  select: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.3 8.2l2 2 3.5-4.2"/>',
  sort: '<path d="M5 3v10M2.8 10.8 5 13l2.2-2.2M11 13V3M8.8 5.2 11 3l2.2 2.2"/>',
  mic: '<rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/>',
  sparkle:
    '<path d="M7 1.5l1.3 3.7L12 6.5 8.3 7.8 7 11.5 5.7 7.8 2 6.5l3.7-1.3zM12.5 10l.6 1.6 1.4.4-1.4.5-.6 1.5-.5-1.5-1.5-.5 1.5-.4z"/>',
  camera:
    '<path d="M2 5.5a1 1 0 0 1 1-1h2l1-1.8h4l1 1.8h2a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/><circle cx="8" cy="8.5" r="2.5"/>',
  image:
    '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="6" cy="6.5" r="1.3"/><path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3"/>',
  speaker: '<path d="M2.5 6.2h2.3L8 3.5v9L4.8 9.8H2.5z"/><path d="M10.3 6a3 3 0 0 1 0 4M12 4.2a5.4 5.4 0 0 1 0 7.6"/>',
  pause: '<path d="M6 4v8M10 4v8"/>',
  play: '<path d="M5.5 3.5 12 8l-6.5 4.5z"/>',
  phone:
    '<path d="M3.2 2.5c.4-.9 1.6-1.1 2.3-.4l1.2 1.2c.5.5.6 1.3.2 1.9l-.6.9c.5 1.1 1.4 2 2.5 2.5l.9-.6c.6-.4 1.4-.3 1.9.2l1.2 1.2c.7.7.5 1.9-.4 2.3-1.1.5-2.3.7-3.5.4-2.9-.7-5.2-3-5.9-5.9-.3-1.2-.1-2.4.4-3.5z"/>',
  branch:
    '<circle cx="5" cy="3.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><circle cx="11" cy="6" r="1.5"/><path d="M5 5v6M11 7.5c0 2.5-3 2.5-5.6 3.6"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** SVG markup of an icon */
export function iconSvg(name: IconName, size = 14): string {
  return svg(PATHS[name], size);
}

/** Inline element with an icon, for h(...) children */
export function icon(name: IconName, size = 14, cls = "ic"): HTMLElement {
  const el = document.createElement("span");
  el.className = cls;
  el.innerHTML = iconSvg(name, size);
  return el;
}
