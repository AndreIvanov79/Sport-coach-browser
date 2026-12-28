/** Keeps the screen on during an analysis: a phone that falls asleep stops it. The system drops the lock when the page is hidden, so it is asked for again. */
type Lock = { release(): Promise<void> };
let wanted = false, lock: Lock | null = null;
async function ask() {
 if (!wanted || lock || document.visibilityState !== "visible") return;
 try {
  const l = await (navigator as unknown as { wakeLock?: { request(kind: "screen"): Promise<Lock & EventTarget> } }).wakeLock?.request("screen"); if (!l) return;
  if (!wanted) { void l.release().catch(() => undefined); return; }
  lock = l; l.addEventListener("release", () => { if (lock === l) lock = null; });
 } catch { /* not allowed here: the text on the screen asks the person instead */ }
}
document.addEventListener("visibilitychange", () => void ask());
export function keepAwake(on: boolean) {
 wanted = on; if (on) { void ask(); return; }
 const l = lock; lock = null; void l?.release().catch(() => undefined);
}
