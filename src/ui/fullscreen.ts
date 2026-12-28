import { icon } from "./dom.ts";
// The browser's own video fullscreen (control button, double click, picture-in-picture) shows the bare <video>:
// the skeleton canvas is a sibling and stays behind. Fullscreen is therefore applied to the wrapper that holds
// both, and the video's own fullscreen is redirected there when a browser still offers it (Firefox control).
type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => Promise<void> | void };
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
const doc = document as FsDoc;
export const fullscreenElement = (): Element | null => doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
const enabled = () => !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
async function enter(el: FsElement) { if (el.requestFullscreen) await el.requestFullscreen(); else await el.webkitRequestFullscreen?.(); }
async function exit() { if (doc.exitFullscreen) await doc.exitFullscreen(); else await doc.webkitExitFullscreen?.(); }
export function bindFullscreen(wrap: HTMLElement, video: HTMLVideoElement, button: HTMLButtonElement, close: HTMLButtonElement, inPage: boolean): { toggle: () => void; leave: () => void } {
 video.setAttribute("controlslist", "nofullscreen"); video.setAttribute("disablepictureinpicture", "");
 (video as HTMLVideoElement & { disablePictureInPicture?: boolean }).disablePictureInPicture = true;
 const show = (on: boolean) => { wrap.classList.toggle("is-fullscreen", on); close.hidden = !on; button.setAttribute("aria-pressed", String(on)); button.innerHTML = icon(on ? "shrink" : "expand", 18); };
 // Inside Telegram the phone's own fullscreen hides Back and the system's exit swipe may not work there: the video simply
 // covers the page. The same where a browser has no fullscreen for elements (iPhone).
 if (inPage || !enabled()) {
  const set = (on: boolean) => { wrap.classList.toggle("in-page", on); show(on); }, leave = () => set(false);
  button.onclick = () => set(!wrap.classList.contains("in-page")); close.onclick = leave;
  document.addEventListener("keydown", e => { if (e.key === "Escape") leave(); });
  show(false); return { toggle: () => button.click(), leave };
 }
 const toggle = () => { (fullscreenElement() === wrap ? exit() : enter(wrap)).catch(() => undefined); };
 const sync = () => {
  const el = fullscreenElement();
  if (el === video) { enter(wrap).catch(() => undefined); return; }
  show(el === wrap);
 };
 const leave = () => { if (fullscreenElement()) exit().catch(() => undefined); };
 button.onclick = toggle; close.onclick = leave;
 document.addEventListener("fullscreenchange", sync); document.addEventListener("webkitfullscreenchange", sync);
 sync();
 return { toggle, leave };
}
