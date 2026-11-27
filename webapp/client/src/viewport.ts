// Keeps the app shell glued to the visible viewport. iOS Safari does not shrink 100%/100dvh when the on-screen
// keyboard opens – it scrolls the whole page up instead, so the header (chat head, page top) disappears until the
// keyboard is dismissed. We size/position #app from window.visualViewport and undo any page scroll.
// CSS vars: --vv-h (visible height), --vv-top (visual viewport offset), --kb (keyboard height); class kb-open on <html>.
export function initViewport(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const sync = () => {
    root.style.setProperty("--vv-h", `${vv.height}px`);
    root.style.setProperty("--vv-top", `${vv.offsetTop}px`);
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    root.style.setProperty("--kb", `${kb}px`);
    root.classList.toggle("kb-open", kb > 80);
    if (window.scrollY !== 0) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", sync);
  vv.addEventListener("scroll", sync);
  window.addEventListener(
    "scroll",
    () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    },
    { passive: true },
  );
  sync();
}
