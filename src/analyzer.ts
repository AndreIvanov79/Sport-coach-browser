import type { ModelInfo, Sample } from "./types.ts";
import { EngineError, PoseEngine } from "./engine.ts";
import { lookPixels, sampleLooks } from "./core/appearance.ts";
import { crowdedShots, type Shot } from "./ui/who.ts";
import { Second } from "./pair.ts";
export type Progress = { phase: "open" | "model" | "people" | "frames"; fraction: number; sample?: Sample };
export type AnalysisResult = { samples: Sample[]; duration: number; elapsedMs: number; decode: string; delegate: string; interrupted: boolean; processedDuration: number };
export class AnalysisAborted extends Error { constructor(public partial: AnalysisResult | null) { super("aborted"); this.name = "AbortError"; } }
const abortError = () => new DOMException("Aborted", "AbortError");
/** A decode error with the browser's own reason (MediaError code and message), shown under the message for support. */
export function mediaError(target: EventTarget): EngineError {
 const e = target instanceof HTMLMediaElement ? target.error : null;
 return new EngineError("decode", e ? "MediaError " + e.code + (e.message ? ": " + e.message : "") : undefined);
}
const delay = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
 const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
 const stop = () => { clearTimeout(timer); reject(abortError()); };
 signal.addEventListener("abort", stop, { once: true });
});
/** Errors that a fresh video element usually gets past: on phones the hardware decoders are shared and briefly busy. */
const transient = (error: unknown) => error instanceof EngineError && (error.code === "decode" || error.code === "video-timeout" || error.code === "rvfc-timeout");
export function waitFor(target: EventTarget, type: string, signal: AbortSignal, timeout = 20000): Promise<void> {
 return new Promise((resolve, reject) => {
  const finish = (error?: unknown) => { clearTimeout(timer); target.removeEventListener(type, ok); target.removeEventListener("error", bad); signal.removeEventListener("abort", stop); error ? reject(error) : resolve(); };
  const ok = () => finish(), bad = () => finish(mediaError(target)), stop = () => finish(abortError());
  const timer = setTimeout(() => finish(new EngineError("video-timeout")), timeout);
  target.addEventListener(type, ok, { once: true }); target.addEventListener("error", bad, { once: true }); signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
 });
}
type FrameCb = (now: number, meta: { mediaTime: number }) => void;
type RvfcVideo = HTMLVideoElement & { requestVideoFrameCallback(cb: FrameCb): number; cancelVideoFrameCallback(h: number): void };
/** Frame times are rounded: a frame this much before the wanted moment is the one. */
const EARLY = .003;
/** Media time of the picture the video shows right now: a late callback may find the next frame there already. */
function stamp(video: HTMLVideoElement, known: number): number {
 if (typeof VideoFrame === "undefined") return known;
 try { const f = new VideoFrame(video), at = f.timestamp / 1e6; f.close(); return Math.abs(at - known) < 1 ? at : known; } catch { return known; }
}
/** Play until a frame at or after `target` is presented, pause and draw it synchronously (exact frame, real media time). */
function playUntil(video: RvfcVideo, target: number, draw: () => void, signal: AbortSignal, timeout = 4000): Promise<number | null> {
 return new Promise((resolve, reject) => {
  let handle = 0, done = false;
  const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); video.removeEventListener("ended", onEnd); video.removeEventListener("error", onError); signal.removeEventListener("abort", onAbort); try { video.cancelVideoFrameCallback(handle); } catch { /* noop */ } video.pause(); fn(); };
  const cb: FrameCb = (_now, meta) => { if (done) return; if (meta.mediaTime >= target - EARLY) { video.pause(); draw(); const at = stamp(video, meta.mediaTime); finish(() => resolve(at)); } else handle = video.requestVideoFrameCallback(cb); };
  const onEnd = () => finish(() => resolve(null)), onAbort = () => finish(() => reject(abortError())), onError = () => finish(() => reject(mediaError(video)));
  const timer = setTimeout(() => finish(() => reject(new EngineError("rvfc-timeout"))), timeout);
  video.addEventListener("ended", onEnd); video.addEventListener("error", onError); signal.addEventListener("abort", onAbort);
  if (video.error) { onError(); return; }
  handle = video.requestVideoFrameCallback(cb);
  video.play().catch(error => finish(() => reject(video.error ? mediaError(video) : error)));
 });
}
async function seekTo(video: HTMLVideoElement, target: number, draw: () => void, signal: AbortSignal): Promise<number> {
 if (video.error) throw mediaError(video);
 if (Math.abs(video.currentTime - target) > 1e-4) { const sought = waitFor(video, "seeked", signal); video.currentTime = target; await sought; }
 draw(); return target;
}
/** The frame shown at the given moment, with its own media time. */
async function frameAt(video: RvfcVideo, at: number, signal: AbortSignal): Promise<number> {
 let handle = 0;
 const shown = new Promise<number>(resolve => { handle = video.requestVideoFrameCallback((_now, meta) => resolve(meta.mediaTime)); });
 await seekTo(video, at, () => undefined, signal);
 const time = await Promise.race([shown, delay(700, signal).then(() => null)]); if (time === null) video.cancelVideoFrameCallback(handle);
 return stamp(video, time ?? at);
}
/** Seconds between the frames of the video: a short run from the start. A frame lost on the way gives a longer gap, so the short ones count. */
async function frameStep(video: RvfcVideo, signal: AbortSignal): Promise<number | null> {
 const times: number[] = [];
 for (let at = 0; times.length < 12;) { const time = await playUntil(video, at, () => undefined, signal).catch(error => { if (signal.aborted || video.error) throw error; return null; }); if (time === null) break; times.push(time); at = time + .002; }
 const gaps = times.slice(1).map((v, i) => v - times[i]).filter(v => v > .005).sort((a, b) => a - b);
 return gaps.length >= 4 ? gaps[Math.floor(gaps.length / 4)] : null;
}
const PROBES = 8;
/** Stills of the given moments with people that are already known (no detection). */
export async function stills(file: File, moments: { time: number; people: Shot["people"] }[], signal: AbortSignal): Promise<Shot[]> {
 const video = document.createElement("video"), url = URL.createObjectURL(file), out: Shot[] = []; video.muted = true; video.playsInline = true; video.preload = "auto";
 try {
  const loaded = waitFor(video, "loadeddata", signal); video.src = url; await loaded;
  const k = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
  for (const m of moments) { const image = document.createElement("canvas"); image.width = Math.round(video.videoWidth * k); image.height = Math.round(video.videoHeight * k); await seekTo(video, m.time, () => image.getContext("2d")!.drawImage(video, 0, 0, image.width, image.height), signal); out.push({ ...m, image }); }
  return out;
 } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
}
export async function analyzeVideo(file: File, options: { fps: number; signal: AbortSignal; model: ModelInfo; durationOverride?: number; decode?: "auto" | "seek"; /** Two athletes are usual here (boxing): the one the model misses is looked for. */ pair?: boolean; /** Time of each pose detection, ms (test page). */ timing?: (ms: number) => void; progress: (p: Progress) => void; /** Gets a few stills with the people in them before the long part; the analysis waits for it. */ people?: (shots: Shot[]) => Promise<void> }): Promise<AnalysisResult> {
 const started = performance.now(), url = URL.createObjectURL(file), host = document.createElement("div");
 // Kept in the document (tiny, transparent) so browsers present frames and fire requestVideoFrameCallback.
 host.style.cssText = "position:fixed;right:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:.01;pointer-events:none;z-index:-1";
 document.body.appendChild(host);
 const makeVideo = () => { const v = document.createElement("video") as RvfcVideo; v.muted = true; v.playsInline = true; v.preload = "auto"; host.appendChild(v); return v; };
 const dropVideo = (v: HTMLVideoElement) => { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); };
 let video = makeVideo(), recoveries = 0;
 // Open (or reopen at `at` seconds) with a fresh element. A phone's hardware decoder can refuse a new stream while the
 // player, the camera or the GPU still hold one; a second try a moment later usually works, so decode errors are retried.
 const load = async (at: number) => {
  for (let attempt = 0; ; attempt++) {
   try {
    const loaded = waitFor(video, "loadeddata", options.signal); video.src = url; await loaded;
    if (at > 0) await seekTo(video, at, () => undefined, options.signal);
    return;
   } catch (error) {
    if (!(error instanceof EngineError && error.code === "decode") || attempt >= 2) throw error;
    console.warn("[sport-coach] video open failed (" + error.message + "), retrying");
    dropVideo(video); video = makeVideo(); await delay(500 * (attempt + 1), options.signal);
   }
  }
 };
 let engine: PoseEngine | null = null, second: Second | null = null;
 const samples: Sample[] = []; let duration = 0, decode = "seek", usedPlay = false, usedSeek = false;
 const result = (interrupted: boolean): AnalysisResult => ({ samples, duration, elapsedMs: performance.now() - started, decode, delegate: engine?.delegate ?? "", interrupted, processedDuration: samples.length ? samples[samples.length - 1].time : 0 });
 const stop = () => engine?.dispose();
 options.signal.addEventListener("abort", stop, { once: true });
 try {
  if (options.signal.aborted) throw abortError();
  options.progress({ phase: "open", fraction: 0 });
  await load(0);
  duration = Number.isFinite(video.duration) ? video.duration : options.durationOverride ?? 0;
  if (!duration || duration <= 0) throw new EngineError("no-duration");
  if (duration > 600) throw new EngineError("too-long");
  options.progress({ phase: "model", fraction: 0 });
  engine = await PoseEngine.create(options.model);
  const width = video.videoWidth, height = video.videoHeight; if (!width || !height) throw new EngineError("no-video");
  const ratio = Math.min(1, 960 / Math.max(width, height)), canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext("2d", { alpha: false }); if (!ctx) throw new EngineError("canvas");
  const draw = () => ctx.drawImage(video, 0, 0, canvas.width, canvas.height), lookCanvas = document.createElement("canvas");
  let mode: "playback" | "seek" = "requestVideoFrameCallback" in HTMLVideoElement.prototype && options.decode !== "seek" ? "playback" : "seek";
  // The video plays at normal speed: faster playback skips frames, a different set each time, and the same video then gives other figures.
  if (options.people) {
   const shots: Shot[] = []; second = options.pair ? new Second(engine) : null;
   for (let n = 0; n < PROBES; n++) {
    if (options.signal.aborted) throw abortError();
    options.progress({ phase: "people", fraction: 0 });
    const time = await seekTo(video, duration * (n + .5) / PROBES, draw, options.signal), image = document.createElement("canvas"); image.width = canvas.width; image.height = canvas.height; image.getContext("2d")!.drawImage(canvas, 0, 0);
    const seen = await engine.detect(await createImageBitmap(canvas), 0);
    shots.push({ time, image, people: second ? await second.complete(canvas, seen) : seen, seen: seen.length });
   }
   // Alone in the video: the rest goes at full speed, without the second look.
   if (!crowdedShots(shots).length) second = null;
   await options.people(shots);
   if (options.signal.aborted) throw abortError();
   await seekTo(video, 0, () => undefined, options.signal);
  }
  // A busy phone skips frames while playing, others each time. One other frame is enough to follow the body differently, and
  // then the same video gives other figures. So a skipped frame is gone back to.
  let step: number | null = null, wrong = 0;
  if (mode === "playback" && !document.hidden) { step = await frameStep(video, options.signal); await seekTo(video, 0, () => undefined, options.signal); }
  const exact = async (target: number, got: number | null): Promise<number | null> => {
   if (step === null || wrong > .25 * duration * options.fps || document.hidden || (got !== null && got - target < step - EARLY)) return got;
   // Phones film with an uneven step, so the first frame from `target` on is looked for instead of counted.
   const until = got ?? Math.min(duration, target + 3 * step);
   for (let at = target + step * .3; at < until - .002; at += step * .6) {
    let time = 0;
    // Now and then the old picture is still there after the jump: ask again.
    for (let n = 0; n < 4; n++) { time = await frameAt(video, at + n * 1e-3, options.signal); if (time <= at + .005) break; await delay(30, options.signal); }
    if (time >= target - EARLY && time <= at + .005) { draw(); return time; }
   }
   if (got === null) return null;
   wrong++; await frameAt(video, got + step * .3, options.signal); draw(); return got;
  };
  const count = Math.ceil(duration * options.fps);
  for (let index = 0; index < count; index++) {
   if (options.signal.aborted) throw abortError();
   const target = Math.min(index / options.fps, Math.max(0, duration - .01));
   // A video with fewer frames than asked for: the last one already covers this moment.
   if (samples.length && target <= samples[samples.length - 1].time + EARLY) continue;
   let time: number | null;
   try {
    if (index === 0 && video.currentTime < 1e-3) { draw(); time = 0; }
    else if (mode === "playback" && !document.hidden) {
     try { time = await exact(target, await playUntil(video, target, draw, options.signal)); usedPlay = true; }
     catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      if (video.error) throw error;
      mode = "seek"; time = await seekTo(video, target, draw, options.signal); usedSeek = true;
     }
    } else { time = await seekTo(video, target, draw, options.signal); usedSeek = true; }
   } catch (error) {
    // The decoder dropped out mid-way (another app, the screen locking, GPU memory): reopen and carry on from here.
    if (!transient(error) || recoveries >= 3) throw error;
    recoveries++; console.warn("[sport-coach] video decoding stopped at " + target.toFixed(2) + " s (" + (error as Error).message + "), reopening");
    dropVideo(video); video = makeVideo(); await delay(500, options.signal); await load(target);
    draw(); time = target; usedSeek = true;
   }
   if (time === null) break;
   if (samples.length && time <= samples[samples.length - 1].time + 1e-6) continue;
   const bitmap = await createImageBitmap(canvas);
   if (options.signal.aborted) { bitmap.close(); throw abortError(); }
   const t0 = performance.now(), first = await engine.detect(bitmap, time * 1000), poses = second ? await second.complete(canvas, first) : first; options.timing?.(performance.now() - t0);
   const px = poses.length ? lookPixels(lookCanvas, canvas, canvas.width, canvas.height) : null;
   const sample: Sample = { time, width, height, landmarks: poses[0] ?? [], candidates: poses, looks: px ? sampleLooks(px, poses) : undefined, people: poses.length, reason: poses.length ? undefined : "no-pose" };
   samples.push(sample);
   options.progress({ phase: "frames", fraction: Math.min(1, (index + 1) / count), sample });
  }
  decode = usedPlay && usedSeek ? "mixed" : usedPlay ? "playback" : "seek";
  return result(false);
 } catch (error) {
  decode = usedPlay && usedSeek ? "mixed" : usedPlay ? "playback" : "seek";
  if ((error instanceof DOMException && error.name === "AbortError") || (options.signal.aborted && error instanceof EngineError && error.code === "closed")) throw new AnalysisAborted(samples.length ? result(true) : null);
  throw error;
 } finally {
  options.signal.removeEventListener("abort", stop); engine?.dispose();
  dropVideo(video); URL.revokeObjectURL(url); host.remove();
 }
}
