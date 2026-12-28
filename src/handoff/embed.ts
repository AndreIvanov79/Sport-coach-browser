// The analyzer inside the Mini App (coach-lite SPEC 6.5): the Mini App opens it in a frame of its own page, hands over the
// video it has filmed or the person has picked, and gets the summary back at once, without links and without a browser.
// Both are published on one site, so only a page of the same origin can be the host; anyone else's frame gets nothing.
import type { Summary } from "./summary.ts";

export type Embed = { camera: boolean; exercise: string | null; lang: string | null };
export type FromHost = { type: "video"; file: File; duration?: number };
export type ToHost = { type: "ready" } | { type: "busy"; busy: boolean } | { type: "failed" } | { type: "result"; summary: Summary };

export function parseEmbed(hash: string): Embed | null {
  const p = new URLSearchParams(hash.replace(/^#/, "")); if (p.get("embed") !== "1") return null;
  const e = p.get("e"), l = p.get("l");
  return { camera: p.get("act") === "camera", exercise: e && /^[a-z_]{1,40}$/.test(e) ? e : null, lang: l && /^(en|ru|ro)$/.test(l) ? l : null };
}
const ownHost = (): boolean => { try { return window.parent !== window && window.parent.location.origin === location.origin; } catch { return false; } };
export const readEmbed = (hash: string): Embed | null => ownHost() ? parseEmbed(hash) : null;
export const tellHost = (m: ToHost): void => window.parent.postMessage({ from: "analyzer", ...m }, location.origin);
export function hearHost(video: (m: FromHost) => void): void {
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    const m = e.data as (FromHost & { from?: string }) | null;
    if (m?.from === "miniapp" && m.type === "video" && m.file instanceof Blob) video(m);
  });
}
