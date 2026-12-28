type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number };
const PATIENCE = 1500, TRIES = 2, NEAR = 1.5;
/**
 * Jumps to a moment and makes sure the picture gets there. A phone may leave a player that was loaded or hidden during the
 * analysis with a dead decoder: the clock moves, the picture stays and nothing plays. When no frame of the new place comes, the
 * player is loaded again at the same moment.
 */
export function createJump(video: HTMLVideoElement, stuck: () => void) {
 const v = video as RvfcVideo; let turn = 0, shown: number | null = null;
 const watch = () => v.requestVideoFrameCallback!((_now, meta) => { shown = meta.mediaTime; watch(); }); if ("requestVideoFrameCallback" in v) watch(); else video.addEventListener("seeked", () => { shown = video.currentTime; });
 return async (time: number, play: boolean, ready: Promise<unknown>): Promise<void> => {
  const own = ++turn; await ready; if (own !== turn || !video.getAttribute("src")) return;
  const at = Math.max(0, Math.min(time, Number.isFinite(video.duration) ? Math.max(0, video.duration - .05) : time));
  const go = () => { shown = null; video.currentTime = at; if (play) video.play().catch(() => undefined); else video.pause(); };
  const still = !play && Math.abs(video.currentTime - at) < .01 && video.readyState >= 2; go(); if (still) return;
  for (let n = 0; n <= TRIES; n++) {
   await new Promise(r => setTimeout(r, PATIENCE));
   if (own !== turn || document.hidden || !video.offsetParent || (play && video.paused && shown !== null)) return;
   if (shown !== null && Math.abs(shown - video.currentTime) < NEAR) return;
   if (n === TRIES) { stuck(); return; }
   console.warn("[sport-coach] no picture at " + at.toFixed(2) + " s, loading the player again");
   const src = video.getAttribute("src")!; video.addEventListener("loadedmetadata", () => { if (own === turn) go(); }, { once: true });
   video.removeAttribute("src"); video.load(); video.setAttribute("src", src); video.load();
  }
 };
}
