// Page of the red frame (glow.html): the red pointer that shows where Pi clicks or scrolls. Rust calls pibarPointer
// (src-tauri/src/glow.rs) right before the action, with the point on the main display; the window covers exactly that.

// an SVG element knows `hidden` only as an attribute, not as a property
const pointer = document.getElementById("pointer")!;
const ring = document.getElementById("ring")!;

/** Move the pointer to a point and mark a click there; null = nothing to show (the frame starts or ends) */
function pibarPointer(x: number | null, y = 0, click = false) {
  ring.classList.remove("on");
  if (x === null) {
    pointer.setAttribute("hidden", "");
    return;
  }
  // the first time it appears right there, afterwards it glides so the eye can follow
  pointer.classList.toggle("glide", !pointer.hasAttribute("hidden"));
  pointer.removeAttribute("hidden");
  pointer.style.transform = `translate(${x}px, ${y}px)`;
  if (!click) return;
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  void ring.offsetWidth; // starts the animation again for a second click
  ring.classList.add("on");
}

(window as unknown as { pibarPointer: typeof pibarPointer }).pibarPointer = pibarPointer;
