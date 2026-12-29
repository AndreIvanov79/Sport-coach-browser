// "Who are we analysing?": asked once, before the long part of the analysis, on a still picture from the video.
import type { Landmark, Report } from "../types.ts";
import { distinctPoses, personGeometry } from "../core/track.ts";
import { t } from "../i18n/index.ts";
import { esc, formatTime } from "./dom.ts";
import { PEOPLE } from "./overlay.ts";
import type { Pin } from "./picker.ts";
/** A still from the video with everyone found in it (landmarks as fractions of the picture). */
export type Shot = { time: number; image: HTMLCanvasElement; people: Landmark[][]; /** How many of them the first look found. */ seen?: number };
/** A person this much smaller than the largest one is in the background and is not worth a question. */
const SMALL = .4, SHARE = .15, CLEAR = 5;
type Person = NonNullable<ReturnType<typeof personGeometry>>;
function crowd(people: Landmark[][], w: number, h: number): Person[] {
 const all = distinctPoses(people, w, h).map(k => personGeometry(people[k], w, h)).filter((g): g is Person => !!g), top = Math.max(0, ...all.map(g => g.height));
 return all.filter(g => g.height >= SMALL * top);
}
const covered = (list: Person[]) => { let worst = 0; for (const a of list) for (const b of list) if (a !== b) { const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)), iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)); worst = Math.max(worst, ix * iy / Math.max(1, Math.min((a.maxX - a.minX) * (a.maxY - a.minY), (b.maxX - b.minX) * (b.maxY - b.minY)))); } return worst; };
/** Stills with several people, the least overlapped first; empty when one still is all there is (a passer-by, a ghost). */
export function crowdedShots(shots: Shot[], atLeast = 2): Shot[] {
 const list = shots.map(s => ({ s, people: crowd(s.people, s.image.width, s.image.height) })).filter(q => q.people.length > 1);
 // One more still is asked for when the others were found only by the second look (pair.ts).
 const enough = list.length > atLeast || (list.length === atLeast && list.filter(q => (q.s.seen ?? 2) > 1).length >= atLeast);
 return !enough ? [] : list.sort((a, b) => covered(a.people) - covered(b.people)).slice(0, CLEAR).map(q => q.s);
}
/** Several people for a good part of the finished analysis. */
export const crowdedReport = (r: Report) => { const seen = r.samples.filter(s => s.candidates?.length); return seen.length > 0 && seen.filter(s => crowd(s.candidates!, s.width, s.height).length > 1).length >= SHARE * seen.length; };

/** The tapped person, or null for "the largest one". Rejects when the analysis is cancelled. */
export function askWho(host: HTMLElement, shots: Shot[], missed: boolean, signal: AbortSignal, cancel: () => void): Promise<Pin | null> {
 return new Promise((resolve, reject) => {
  let n = 0;
  const end = (done: () => void) => { signal.removeEventListener("abort", stop); host.hidden = true; host.innerHTML = ""; done(); }, stop = () => end(() => reject(new DOMException("Aborted", "AbortError")));
  signal.addEventListener("abort", stop, { once: true }); if (signal.aborted) return stop();
  const draw = () => {
   const s = shots[n], w = s.image.width, h = s.image.height;
   host.innerHTML = "<div class=\"who-head\"><strong id=\"who-title\">" + esc(t("who.title")) + "</strong><p>" + esc(t(missed ? "who.missed" : "who.text")) + "</p></div><div class=\"who-room\"><div class=\"who-picture\" style=\"--w:" + w + ";--h:" + h + "\"></div></div><div class=\"who-actions\">" +
    (shots.length > 1 ? "<button class=\"ctl\" id=\"who-other\" type=\"button\">" + esc(t("who.other")) + "</button>" : "") + "<button class=\"ctl\" id=\"who-skip\" type=\"button\">" + esc(t("who.skip")) + "</button><button class=\"text-button\" id=\"who-cancel\" type=\"button\">" + esc(t("app.cancel")) + "</button></div>";
   const picture = host.querySelector<HTMLElement>(".who-picture")!; picture.append(s.image);
   // Larger people first in the page, so a smaller one in front of them can still be tapped.
   crowd(s.people, w, h).sort((a, b) => b.height - a.height).forEach((g, k) => {
    const b = document.createElement("button"), pc = (v: number, of: number) => Math.max(0, Math.min(100, 100 * v / of));
    b.type = "button"; b.className = "pick-person"; b.style.setProperty("--c", PEOPLE[k % PEOPLE.length]);
    const x0 = pc(g.minX, w), y0 = pc(g.minY, h); b.style.left = x0 + "%"; b.style.top = y0 + "%"; b.style.width = pc(g.maxX, w) - x0 + "%"; b.style.height = pc(g.maxY, h) - y0 + "%";
    b.setAttribute("aria-label", t("player.pickThis") + ", " + formatTime(s.time));
    b.onclick = () => end(() => resolve({ time: s.time, x: g.cx / w, y: g.cy / h })); picture.append(b);
   });
   const other = host.querySelector<HTMLButtonElement>("#who-other"); if (other) other.onclick = () => { n = (n + 1) % shots.length; draw(); };
   host.querySelector<HTMLButtonElement>("#who-skip")!.onclick = () => end(() => resolve(null)); host.querySelector<HTMLButtonElement>("#who-cancel")!.onclick = cancel;
  };
  host.hidden = false; draw();
 });
}
