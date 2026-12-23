// Some browser/decoder combinations (seen in Chrome with an MP4 after changing speed at the end of the clip) keep
// the playback clock running while the picture stays frozen: the skeleton then moves over a still frame. When the
// clock has clearly run ahead of the last presented frame, a seek to the current time restarts frame delivery.
type FrameMeta = { mediaTime: number };
type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback(cb: (now: number, meta: FrameMeta) => void): number };
export type StallEvent = "reseek" | "reload" | "gave-up";
/** `notify` lets the page tell the person what is going on instead of a silently flickering picture. */
export function watchFrozenFrames(video: HTMLVideoElement, notify: (event: StallEvent) => void = () => undefined): void {
 if (!("requestVideoFrameCallback" in HTMLVideoElement.prototype)) return;
 const v = video as RvfcVideo;
 let frameMedia = 0, frameAt = performance.now(), visible = true, lastFix = 0, reloads: number[] = [], gaveUp = false;
 // A new file starts with a clean slate (our own reload keeps the same source, so it does not reset the count).
 let source = "";
 video.addEventListener("loadstart", () => { if (video.currentSrc && video.currentSrc !== source) { source = video.currentSrc; reloads = []; gaveUp = false; } });
 const onFrame = (_now: number, meta: FrameMeta) => { frameMedia = meta.mediaTime; frameAt = performance.now(); v.requestVideoFrameCallback(onFrame); };
 v.requestVideoFrameCallback(onFrame);
 const restart = () => { frameAt = performance.now(); frameMedia = video.currentTime; };
 for (const type of ["play", "seeked", "ratechange", "loadeddata"]) video.addEventListener(type, restart);
 // Frames are only presented for a video on screen, so an off-screen player must not look frozen.
 if ("IntersectionObserver" in window) new IntersectionObserver(entries => { visible = entries.some(e => e.isIntersecting); restart(); }, { threshold: .3 }).observe(video);
 setInterval(() => {
  if (gaveUp || video.paused || video.ended || video.seeking || document.hidden || !visible || video.readyState < 3) return;
  const now = performance.now(), ahead = video.currentTime - frameMedia;
  // 1.2 s of media time without a new frame: far beyond any normal frame interval (even 1 fps at 1x).
  if (now - frameAt > 1500 && ahead > 1.2 && now - lastFix > 3000) {
   // First a seek; if the picture is still stuck soon after, reload the media pipeline at the same position.
   const hard = now - lastFix < 10000; lastFix = now;
   console.warn("[sport-coach] video picture stalled at " + frameMedia.toFixed(2) + " s while the clock is at " + video.currentTime.toFixed(2) + " s (rate " + video.playbackRate + "); " + (hard ? "reloading the player" : "re-seeking"));
   if (!hard) { notify("reseek"); video.currentTime = video.currentTime; return; }
   // Reloading again and again only makes the picture flicker: after three reloads in a minute, stop and say so.
   reloads = reloads.filter(t => now - t < 60000); reloads.push(now);
   if (reloads.length > 3) { gaveUp = true; video.pause(); console.warn("[sport-coach] the browser keeps freezing this video's picture; gave up"); notify("gave-up"); return; }
   notify("reload");
   const at = video.currentTime, rate = video.playbackRate;
   video.addEventListener("loadedmetadata", () => { video.currentTime = at; video.playbackRate = rate; video.play().catch(() => undefined); }, { once: true });
   video.load();
  }
 }, 500);
}
