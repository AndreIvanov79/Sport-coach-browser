import type { GuardLook, Report } from "../types.ts";
import { waitFor } from "../analyzer.ts";
import { ELBOW_SCORE, guardHeight, guardWrist, headAnchor, inFront, strikesToLook, type Read } from "./verdict.ts";
/**
 * MediaPipe looks at the whole person and often puts the guarding hand at the waist while the fist is at the face.
 * RTMPose gets only the head and the chest, enlarged, around each clearly seen punch, and finds that hand.
 */
const W = 192, H = 256, NOSE_Y = 100, SCALES = [1.3, 1.5, 1.7], WINDOW = .05;
export type Joint = { x: number; y: number; score: number };
type Arm = { wrist: Joint; elbow: Joint; shoulder: Joint; hip: Joint };
export class GuardNet {
 private worker = new Worker(new URL("./guard-worker.js", document.baseURI), { type: "module" });
 private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>(); private seq = 0;
 constructor() {
  this.worker.onmessage = e => { const p = this.waiting.get(e.data.id); this.waiting.delete(e.data.id); if (e.data.error) p?.reject(new Error(e.data.error)); else p?.resolve(e.data); };
  this.worker.onerror = e => this.fail(new Error(e.message || "guard-worker"));
 }
 private fail(error: Error) { for (const p of this.waiting.values()) p.reject(error); this.waiting.clear(); }
 private ask(data: object, transfer: Transferable[] = []): Promise<any> { return new Promise((resolve, reject) => { const id = ++this.seq; this.waiting.set(id, { resolve, reject }); this.worker.postMessage({ id, ...data }, transfer); }); }
 init() { const at = (f: string) => new URL(f, document.baseURI).href; return this.ask({ type: "init", model: at(__GUARD__!.model), wasm: at(__GUARD__!.wasm) }); }
 crop(rgba: ArrayBuffer): Promise<Arms> { return this.ask({ type: "crop", rgba }, [rgba]); }
 close() { this.worker.terminate(); this.fail(new Error("closed")); }
}
export const guardAvailable = () => typeof __GUARD__ !== "undefined" && !!__GUARD__;
export const CROP = { w: W, h: H };
export type Arms = { l: Arm; r: Arm };
type View = [time: number, zoom: number, left: number, top: number, w: number, h: number];
/**
 * Shows any moment of the video to the net. crop() draws the frame through the given transform and returns the joints;
 * post() returns as soon as a net has taken the frame, so the video can already move on. Call either one after another.
 */
export type Eye = { crop(...view: View): Promise<Arms>; post(...view: View): Promise<{ done: Promise<Arms> }> };
/** ONNX has one thread per worker here (GitHub Pages cannot allow more), so several workers share the frames. */
const nets = () => Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2), ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) < 4 ? 1 : 3));
/** Rejects on abort, on a failed download or a video that does not seek. */
export async function withEye<T>(file: File, signal: AbortSignal, work: (eye: Eye) => Promise<T>): Promise<T> {
 const pool = Array.from({ length: nets() }, () => ({ net: new GuardNet(), busy: null as Promise<unknown> | null })), stop = () => { for (const p of pool) p.net.close(); }, video = document.createElement("video"), url = URL.createObjectURL(file);
 signal.addEventListener("abort", stop, { once: true });
 video.muted = true; video.playsInline = true; video.preload = "auto"; video.style.cssText = "position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1"; document.body.append(video);
 const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
 const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false })!; ctx.imageSmoothingQuality = "high";
 try {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  await Promise.all(pool.map(p => p.net.init()));
  const loaded = waitFor(video, "loadeddata", signal); video.src = url; await loaded;
  const post: Eye["post"] = async (time, zoom, left, top, w, h) => {
   const at = Math.max(0, Math.min(time + .001, video.duration - .001));
   if (Math.abs(video.currentTime - at) > 1e-4) { const sought = waitFor(video, "seeked", signal); video.currentTime = at; await sought; }
   ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
   ctx.setTransform(zoom, 0, 0, zoom, left, top); ctx.drawImage(video, 0, 0, w, h);
   const pixels = ctx.getImageData(0, 0, W, H).data.buffer as ArrayBuffer;
   while (pool.every(p => p.busy)) await Promise.race(pool.map(p => p.busy));
   const free = pool.find(p => !p.busy)!, done = free.net.crop(pixels);
   free.busy = done.then(() => { free.busy = null; }, () => { free.busy = null; });
   return { done };
  };
  return await work({ post, crop: async (...view) => (await post(...view)).done });
 } catch (error) { if (signal.aborted) throw new DOMException("Aborted", "AbortError"); throw error; }
 finally { signal.removeEventListener("abort", stop); stop(); video.removeAttribute("src"); video.load(); video.remove(); URL.revokeObjectURL(url); }
}
/** Undefined when there is nothing to look at. */
export async function lookAtGuard(eye: Eye, r: Report, progress: (fraction: number) => void): Promise<GuardLook[] | undefined> {
 const strikes = strikesToLook(r.strikes ?? []); if (!strikes.length) return undefined;
 const out: GuardLook[] = [];
 for (const [n, s] of strikes.entries()) {
  const reads: Read[] = [], elbows: Read[] = [], elbowSeen: Read[] = [];
  for (const f of r.samples) {
   if (Math.abs(f.time - s.time) > WINDOW) continue; const a = headAnchor(f.landmarks, f.width, f.height); if (!a) continue;
   for (const k of SCALES) {
    const z = W / (k * a.torso); // screen pixels per frame pixel
    const q = (await eye.crop(f.time, z, W / 2 - a.x * z, NOSE_Y - a.y * z, f.width, f.height))[s.side === "l" ? "r" : "l"];
    reads.push({ y: (q.wrist.y - NOSE_Y) / z / a.torso, score: q.wrist.score });
    elbowSeen.push({ y: 0, score: q.elbow.score });
    const e = inFront(f.landmarks, f.width, f.height, s.side, { x: a.x + (q.elbow.x - W / 2) / z, y: a.y + (q.elbow.y - NOSE_Y) / z });
    if (e !== null) elbows.push({ y: e, score: q.elbow.score });
   }
  }
  out.push({ time: s.time, side: s.side, y: guardWrist(reads, elbowSeen), elbow: guardHeight(elbows, ELBOW_SCORE) }); progress((n + 1) / strikes.length);
 }
 return out;
}
