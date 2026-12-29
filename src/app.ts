import { metricsCsv } from "./core/csv.ts";
import "./style.css";
import type { Lang, ModelId, Report, Seed } from "./types.ts";
import { profiles } from "./profiles.ts";
import { AnalysisAborted, analyzeVideo, mediaError, stills } from "./analyzer.ts";
import { EngineError, availableModels } from "./engine.ts";
import { guardAvailable, withEye } from "./guard/look.ts";
import { guardAtPunches, handsBetween } from "./guard/verdict.ts";
import { lookAtArms } from "./guard/arms.ts";
import { makeReport } from "./core/report.ts";
import { persistStorage, saveReport } from "./storage.ts";
import { LANGS, LANG_NAMES, getLang, setLang, t } from "./i18n/index.ts";
import { $, download, esc, formatTime, icon, toast } from "./ui/dom.ts";
import { PEOPLE, drawLandmarks, drawMini, drawPose, videoBox } from "./ui/overlay.ts";
import { renderReport } from "./ui/report-view.ts";
import { renderHistory } from "./ui/history-view.ts";
import { LiveSession } from "./ui/live.ts";
import { canChoose, clearFrames, currentCandidate, seedAt, type Pin } from "./ui/picker.ts";
import { askWho, crowdedReport, crowdedShots, type Shot } from "./ui/who.ts";
import { personGeometry } from "./core/track.ts";
import { keepAwake } from "./ui/awake.ts";
import { createJump } from "./ui/jump.ts";
import { idle, refreshPwaTexts, setupPwa } from "./ui/pwa.ts";
import { bindFullscreen } from "./ui/fullscreen.ts";
import { watchFrozenFrames } from "./ui/stall.ts";
import { androidWorkout, androidResult } from "./handoff/android-workout.ts";
import { parseFragment } from "./handoff/handoff.ts";
import { RETURN_TARGETS } from "./handoff/targets.ts";
import { hearHost, readEmbed, tellHost } from "./handoff/embed.ts";
import { endCoachMode, readCoachContext, reportSummary } from "./handoff/coach.ts";
import { renderCoachBanner, renderCoachPanel } from "./handoff/coach-view.ts";
import { openShareDialog } from "./ui/share-card.ts";
const profile = profiles[__SPORT__], app = document.querySelector<HTMLDivElement>("#app")!;
const workout = androidWorkout(location.hash, profile.id);
// Inside the Mini App: the host gives the exercise and the video and takes the result (handoff/embed.ts).
const embed = workout ? null : readEmbed(location.hash);
const extension = location.protocol.endsWith("-extension:");
const models = availableModels();
const SETTINGS = "sport-coach-" + profile.id + "-settings";
type Settings = { exercise: string; fps: number; threshold: number; model: ModelId; countdown: number; voice: boolean; record: boolean; skeleton?: boolean; angles?: boolean; v?: number };
// Full by default: on real clips it gives several times fewer skeleton glitches (left/right swaps, limbs jumping) than Lite.
const defaultModel: ModelId = models.some(m => m.id === "full") ? "full" : "lite";
const defaults: Settings = { exercise: "auto", fps: profile.defaultFps, threshold: 65, model: defaultModel, countdown: 5, voice: true, record: true, v: 2 };
let settings: Settings = defaults;
try { const saved = JSON.parse(localStorage.getItem(SETTINGS) ?? "{}"); settings = { ...defaults, ...saved }; if (saved.v !== 2) { settings.model = defaultModel; settings.v = 2; } } catch { /* defaults */ }
if (!models.some(m => m.id === settings.model)) settings.model = defaultModel;
if (workout) {
 settings = { ...settings, exercise: "squat" };
}
const ownExercise = settings.exercise;
if (embed) { settings = { ...settings, exercise: profile.exercises.some(e => e.id === embed.exercise) ? embed.exercise! : "auto", record: true }; document.documentElement.classList.add("embedded"); }
const saveSettings = () => { if (workout) return; try { localStorage.setItem(SETTINGS, JSON.stringify(embed ? { ...settings, exercise: ownExercise } : settings)); } catch { /* ignore */ } };
let file: File | null = null, objectUrl: string | null = null, report: Report | null = null, controller: AbortController | null = null;
let durationOverride: number | undefined, frameLoop = 0, live: LiveSession | null = null, playhead: ((time: number) => void) | null = null;
// "Another athlete" after the analysis: the other people of the paused frame are outlined.
let picking = false;
let source: Report["source"] = "file", view: "analysis" | "report" | "live" | "history" = "analysis";
document.documentElement.style.setProperty("--accent", profile.accent);
if (workout?.lang) setLang(workout.lang, false);
else if (embed?.lang) setLang(embed.lang as Lang, false);
else { const lang = parseFragment(location.hash, RETURN_TARGETS)?.lang as Lang | undefined; if (lang) setLang(lang); }
document.documentElement.lang = getLang();
const ANGLES: Record<string, [number, number, number][]> = {
 fitness: [[23, 25, 27], [24, 26, 28], [11, 23, 25], [12, 24, 26], [11, 13, 15], [12, 14, 16]],
 boxing: [[11, 13, 15], [12, 14, 16], [23, 25, 27], [24, 26, 28]], rg: [[23, 25, 27], [24, 26, 28], [11, 23, 25], [12, 24, 26]]
};
const opt = (value: string | number, key: string, selected: unknown) => "<option value=\"" + value + "\"" + (String(selected) === String(value) ? " selected" : "") + " data-i18n=\"" + key + "\">" + esc(t(key)) + "</option>";
app.innerHTML = `
<header class="appbar">
 <button class="appbar-icon" id="menu" type="button" aria-controls="drawer" aria-expanded="false" data-i18n-aria="menu.open">${icon("menu", 22)}</button>
 <button class="appbar-back" id="view-back" type="button" hidden>${icon("prev", 15)}<span data-i18n="nav.back"></span></button>
 <a class="appbar-brand" href="./"><img src="./icons/icon-192.png" alt=""><b data-i18n="sport.${profile.id}.name"></b></a>
 <span class="appbar-page" id="page-label"></span>
 <span class="grow"></span>
 <span class="status-pill" id="offline-status"></span>
</header>
<div class="drawer-backdrop" id="drawer-backdrop" hidden></div>
<nav class="drawer" id="drawer" data-i18n-aria="menu.title" inert>
 <div class="drawer-head"><img class="brand-icon" src="./icons/icon-192.png" alt=""><div><b data-i18n="sport.${profile.id}.name"></b><small data-i18n="${profile.id === "boxing" ? "sport.boxing.tag" : "app.tagline"}"></small></div><button class="appbar-icon" id="menu-close" type="button" data-i18n-aria="menu.close">${icon("close", 20)}</button></div>
 <div class="drawer-body">
  <section class="drawer-group"><h3 data-i18n="menu.source"></h3>
   <button class="drawer-item" id="menu-file" type="button">${icon("upload", 18)}<span data-i18n="app.uploadFile"></span></button>
   <button class="drawer-item" id="nav-live" type="button">${icon("live", 18)}<span data-i18n="app.liveCamera"></span></button>
   <p class="drawer-note" id="source-meta"></p>
   <p class="drawer-note">${icon("shield", 14)} <span data-i18n="app.localFile"></span></p>
  </section>
  <section class="drawer-group"><h3 data-i18n="app.settings"></h3>
   <label class="field-label" for="exercise" data-i18n="app.movement"></label><select id="exercise"></select><p class="field-help" id="exercise-help"></p>
   <label class="field-label" for="fps" data-i18n="app.fps"></label><select id="fps"></select>
   <div class="range-heading"><label class="field-label" for="threshold" data-i18n="app.threshold"></label><output id="threshold-value"></output></div><input id="threshold" type="range" min="50" max="90" step="5"><p class="field-help" data-i18n="app.thresholdHelp"></p>
   <label class="field-label" for="model" data-i18n="app.model"></label><select id="model"></select><p class="field-help" id="model-help"></p>
  </section>
  <section class="drawer-group"><h3 data-i18n="menu.display"></h3>
   <label class="switch"><input type="checkbox" id="menu-skeleton" checked><span data-i18n="app.skeleton"></span></label>
   <label class="switch"><input type="checkbox" id="menu-angles" checked><span data-i18n="app.angles"></span></label>
   <p class="field-help" id="playback-note"></p>
   <p class="field-help" data-i18n="app.keysHint"></p>
  </section>
  <section class="drawer-group"><h3 data-i18n="nav.live"></h3>
   <label class="field-label" for="live-countdown" data-i18n="live.countdown"></label><select id="live-countdown"></select>
   <label class="switch"><input type="checkbox" id="live-voice"><span data-i18n="live.voice"></span></label>
   <label class="switch"><input type="checkbox" id="live-record"><span data-i18n="live.record"></span></label>
  </section>
  <section class="drawer-group"><h3 data-i18n="menu.reports"></h3>
   <button class="drawer-item" id="nav-report" type="button" disabled>${icon("chart", 18)}<span data-i18n="nav.report"></span></button>
   <button class="drawer-item" id="nav-history" type="button">${icon("history", 18)}<span data-i18n="nav.history"></span></button>
  </section>
  <section class="drawer-group"><h3 data-i18n="menu.app"></h3>
   <label class="drawer-item drawer-select">${icon("globe", 18)}<span data-i18n="menu.language"></span><select id="lang" aria-label="Language">${LANGS.map(l => "<option value=\"" + l + "\"" + (l === getLang() ? " selected" : "") + ">" + LANG_NAMES[l] + "</option>").join("")}</select></label>
   <button class="drawer-item" id="install" type="button" hidden>${icon("download", 18)}<span data-i18n="app.install"></span></button>
   <button class="drawer-item" id="nav-guide" type="button">${icon("help", 18)}<span data-i18n="nav.guide"></span></button>
   <button class="drawer-item" id="privacy-info" type="button">${icon("shield", 18)}<span data-i18n="app.privacyMore"></span></button>
   <p class="drawer-note" data-i18n="app.privacyTitle"></p>
  </section>
 </div>
</nav>
<main class="view" id="analysis-view">
 <div id="coach-host" hidden></div>
 <div class="stage" id="stage">
  <input type="file" id="file-input" accept="video/*" hidden><input type="file" id="attach-input" accept="video/*" hidden>
  <button class="dropzone" id="dropzone"><div class="motion-art" aria-hidden="true"><svg viewBox="0 0 240 140" fill="none"><ellipse cx="120" cy="117" rx="76" ry="9" stroke="currentColor" opacity=".15"/><path d="M51 43v-15h15m108 0h15v15M51 86v15h15m108 0h15V86" stroke="currentColor" opacity=".4"/><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="128" cy="29" r="9"/><path d="m125 43-14 29 28 20 17 25m-45-45-27 25-22 14m56-57 26 10 21-21m-40 0-27 8-16-15"/></g><g fill="currentColor"><circle cx="111" cy="72" r="4"/><circle cx="139" cy="92" r="4"/><circle cx="84" cy="97" r="4"/><circle cx="144" cy="64" r="4"/><circle cx="98" cy="51" r="4"/></g></svg></div><strong data-i18n="app.drop"></strong><span data-i18n="app.dropOr"></span><small data-i18n="app.formats"></small></button>
  <div class="video-wrap" id="player-section" tabindex="0" hidden><video id="player" controls playsinline preload="metadata"></video><canvas id="pose-overlay" aria-hidden="true"></canvas><div class="pick-layer" id="pick-layer"></div><span class="video-label" id="video-label"></span><button class="fullscreen-close" id="fullscreen-close" type="button" data-i18n-aria="app.fullscreenClose" hidden>${icon("close", 24)}</button></div>
  <div class="stage-hint" id="pick-hint" hidden>${icon("user", 16)}<span id="pick-hint-text"></span><button class="text-button" id="pick-cancel" type="button" data-i18n="app.cancel"></button></div>
  <section class="who" id="who" aria-labelledby="who-title" hidden></section>
  <section class="stage-progress" id="progress-section" hidden aria-live="polite"><canvas id="progress-mini" aria-hidden="true"></canvas><div class="progress-body"><p class="progress-keep" role="status" data-i18n="${embed ? "progress.keepApp" : "progress.keepPage"}"></p><div><strong id="progress-title"></strong><span id="progress-percent">0%</span></div><progress id="progress" max="1" value="0"></progress><div class="progress-bottom"><span id="progress-detail"></span><button class="text-button" id="cancel" data-i18n="app.cancel"></button></div></div></section>
 </div>
 <div class="notice error" id="error" role="alert" hidden></div>
 <div class="controls">
  <div class="controls-main">
   <button class="ctl" id="source-file" type="button">${icon("upload", 18)}<span data-i18n="ctl.video"></span></button>
   <button class="ctl" id="source-camera" type="button">${icon("live", 18)}<span data-i18n="ctl.camera"></span></button>
   <button class="ctl ctl-primary" id="analyze" type="button" disabled>${icon("play", 18)}<span data-i18n="ctl.analyze"></span></button>
   <button class="ctl ctl-report" id="report-button" type="button" hidden>${icon("chart", 18)}<span data-i18n="ctl.report"></span></button>
  </div>
  <div class="controls-player" id="player-tools">
   <div class="speed" role="group" data-i18n-aria="ctl.speed"><button data-speed="0.25" type="button">0.25×</button><button data-speed="0.5" type="button">0.5×</button><button data-speed="1" class="selected" type="button">1×</button></div>
   <button class="icon-button" id="step-back" type="button" data-i18n-aria="app.stepBack">${icon("prev", 16)}</button><button class="icon-button" id="step-fwd" type="button" data-i18n-aria="app.stepFwd">${icon("next", 16)}</button>
   <label class="chip-toggle"><input type="checkbox" id="show-skeleton" checked><span data-i18n="app.skeleton"></span></label>
   <label class="chip-toggle"><input type="checkbox" id="show-angles" checked><span data-i18n="app.angles"></span></label>
   <button class="chip-toggle chip-button" id="pick-mode" type="button" hidden aria-pressed="false" data-i18n-aria="ctl.athlete">${icon("user", 14)}<span data-i18n="ctl.athlete"></span></button>
   <button class="icon-button" id="fullscreen" type="button" data-i18n-aria="app.fullscreen">${icon("expand", 18)}</button>
  </div>
  <p class="controls-note" id="file-label"></p>
 </div>
</main>
<main class="view page" id="report-view" hidden><section id="report-section"></section></main>
<main class="view" id="live-view" hidden>
 <div class="stage live-stage"><video id="live-video" playsinline muted></video><canvas id="live-overlay"></canvas><div class="live-big" id="live-big" hidden></div><span class="live-ready bad" id="live-ready"></span>
  <div class="live-counter"><span data-i18n="live.count.${profile.id}"></span><strong id="live-count">0</strong><small id="live-timer">0:00 / 5:00</small></div>
  <ul class="live-checks" id="live-checks"></ul></div>
 <div class="controls">
  <div class="controls-main">
   <button class="ctl ctl-primary" id="live-start" type="button">${icon("play", 18)}<span data-i18n="live.start"></span></button>
   <button class="ctl" id="live-stop" type="button" disabled>${icon("stop", 18)}<span data-i18n="live.stop"></span></button>
   <button class="ctl" id="live-switch" type="button">${icon("refresh", 18)}<span data-i18n="live.switch"></span></button>
   <button class="ctl" id="live-close" type="button">${icon("close", 18)}<span data-i18n="live.close"></span></button>
  </div>
  <p class="controls-note" id="live-message"></p>
 </div>
</main>
<main class="view page" id="history-view" hidden><div class="eyebrow" data-i18n="history.eyebrow"></div><h1 data-i18n="nav.history"></h1><p class="section-intro" data-i18n="history.intro"></p><div id="history-list"></div></main>

<dialog id="info-dialog"><button class="dialog-close" id="close-info" data-i18n-aria="app.close">${icon("close")}</button><div id="info-content"></div></dialog>
<div id="update-banner" class="update-banner" role="status" hidden></div>
<div id="toast" class="toast" role="status" hidden></div>`;
const player = $<HTMLVideoElement>("player"), overlay = $<HTMLCanvasElement>("pose-overlay");
// Coach mode: opened from the Coach Desk Lite Mini App with #coach=1&a=…&n=…&ret=… (coach-lite SPEC, 6.1).
// The fragment is dropped from the address bar so the athlete's name does not stay in bookmarks; the tab keeps it.
let coach = workout || embed ? null : readCoachContext(location.hash);
if (location.hash.startsWith("#coach=")) history.replaceState(null, "", location.pathname + location.search);
function showCoach() {
 if (!coach) { $("coach-host").hidden = true; return; }
 renderCoachBanner($("coach-host"), coach, () => { endCoachMode(); coach = null; showCoach(); $("report-section").querySelector(".coach-panel")?.remove(); toast(t("coach.exited")); });
}
const fullscreen = bindFullscreen($("player-section"), player, $<HTMLButtonElement>("fullscreen"), $<HTMLButtonElement>("fullscreen-close"), !!embed);
function applyI18n() {
 document.querySelectorAll<HTMLElement>("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n!); });
 document.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach(el => el.setAttribute("aria-label", t(el.dataset.i18nAria!)));
 document.title = t("sport." + profile.id + ".name") + " · " + t("app.titleSuffix");
 $("exercise").innerHTML = profile.exercises.map(e => opt(e.id, "ex." + profile.id + "." + e.id, settings.exercise)).join("");
 $("fps").innerHTML = [10, 15, 30].map(v => opt(v, "fps." + v, settings.fps)).join("");
 $("model").innerHTML = models.map(m => opt(m.id, "model." + m.id, settings.model)).join("");
 $("live-countdown").innerHTML = [0, 3, 5, 10].map(v => opt(v, "countdown." + v, settings.countdown)).join("");
 $<HTMLInputElement>("threshold").value = String(settings.threshold); $("threshold-value").textContent = settings.threshold + "%";
 $<HTMLInputElement>("live-voice").checked = settings.voice; $<HTMLInputElement>("live-record").checked = settings.record;
 for (const [chip, item, on] of [["show-skeleton", "menu-skeleton", settings.skeleton !== false], ["show-angles", "menu-angles", settings.angles !== false]] as const) { $<HTMLInputElement>(chip).checked = on; $<HTMLInputElement>(item).checked = on; }
 $("page-label").textContent = t("nav." + view); movementHint(); modelHint(); showCoach();
 if (!file) { $("source-meta").textContent = t("app.upTo10"); $("file-label").textContent = ""; }
 $("video-label").textContent = t(report && file ? "app.labelSkeleton" : "app.labelSource");
 $("playback-note").textContent = t(report && file ? "app.noteSkeleton" : "app.noteSource");
 refreshPwaTexts();
}
function movementHint() {
 const ex = profile.exercises.find(e => e.id === $<HTMLSelectElement>("exercise").value) ?? profile.exercises[0];
 $("exercise-help").textContent = t(ex.id === "auto" ? "help.auto." + profile.id : ex.driver ? "help.driver" : "help.noDriver", { joint: t("joint." + (ex.driver ?? "")) });
}
function modelHint() { const m = models.find(x => x.id === $<HTMLSelectElement>("model").value) ?? models[0]; $("model-help").textContent = t("modelHelp." + m.id, { mb: (m.bytes / 1048576).toFixed(1) }); }
function fail(error: unknown) {
 const code = error instanceof EngineError ? error.code : null, el = $("error");
 el.textContent = code ? t("err." + code) : error instanceof Error ? error.message : String(error);
 // The browser's own reason (e.g. "MediaError 3: …") in small print: it tells a decoder problem from a format problem.
 if (code && error instanceof Error && error.message && error.message !== code) { const detail = document.createElement("small"); detail.className = "error-detail"; detail.textContent = error.message.slice(0, 200); el.append(detail); }
 el.hidden = false; if (embed) tellHost({ type: "failed" });
}
let toldBusy = false;
function updateControls() {
 const busy = !!controller; if (busy !== toldBusy) { toldBusy = busy; keepAwake(busy); if (embed) tellHost({ type: "busy", busy }); }
 for (const id of ["exercise", "fps", "threshold", "model", "source-file", "source-camera", "menu-file", "nav-live", "dropzone"]) $<HTMLButtonElement>(id).disabled = busy;
 // One next step at a time. With a finished report "Analyse" comes back only when the settings are no longer those of the report.
 const r = report, same = !!r && !!file && !r.interrupted && r.fps === settings.fps && r.exercise === settings.exercise && r.modelId === settings.model && Math.round(r.threshold * 100) === settings.threshold;
 $<HTMLButtonElement>("analyze").disabled = busy || !file; $("analyze").hidden = same;
 const label = $("analyze").querySelector<HTMLElement>("span")!; label.dataset.i18n = r && file ? "ctl.again" : "ctl.analyze"; label.textContent = t(label.dataset.i18n);
 // Player tools only with a video that can be played; the skeleton, the angles and the athlete only with a report.
 $("player-tools").hidden = !file || busy;
 for (const id of ["show-skeleton", "show-angles"]) $(id).closest<HTMLElement>(".chip-toggle")!.hidden = !r;
 $("pick-mode").hidden = !r || !file || !choosable;
 $("report-button").hidden = !report; $<HTMLButtonElement>("nav-report").disabled = !report;
}
function setFile(next: File, recordedDuration?: number, keepReport = false) {
 if (controller) return;
 if (!next.type.startsWith("video/") && !/\.(mp4|webm|mov|m4v)$/i.test(next.name)) { fail(new Error(t("err.notVideo"))); return; }
 if (next.size > 1024 * 1024 * 1024) { fail(new Error(t("err.tooBig"))); return; }
 stopOverlay(); if (objectUrl) URL.revokeObjectURL(objectUrl);
 file = next; durationOverride = recordedDuration; objectUrl = URL.createObjectURL(next); playerRetries = 0; player.removeAttribute("poster");
 if (!keepReport) { report = null; source = "file"; }
 setPicking(false);
 player.src = objectUrl; player.load(); $("dropzone").hidden = true; $("player-section").hidden = false; $("error").hidden = true;
 const meta = next.name + " · " + (next.size / 1048576).toFixed(1) + " MB"; $("file-label").textContent = meta; $("source-meta").textContent = meta;
 applyI18n(); updateControls(); if (keepReport && report) { startOverlay(); renderCurrent(); }
}
// A phone can refuse a decoder for a moment (another video, the camera or the GPU still holds one): retry twice quietly.
let playerRetries = 0;
player.addEventListener("error", () => {
 const src = player.getAttribute("src"); if (!src) return;
 if (playerRetries < 2) {
  playerRetries++; const at = player.currentTime;
  console.warn("[sport-coach] player could not decode (" + mediaError(player).message + "), retry " + playerRetries);
  setTimeout(() => { if (player.getAttribute("src") !== src) return; player.addEventListener("loadedmetadata", () => { if (at > 0) player.currentTime = at; }, { once: true }); player.load(); }, 600 * playerRetries);
  return;
 }
 fail(mediaError(player));
});
player.addEventListener("loadeddata", () => { playerRetries = 0; });
/** Frees the player's decoder for the analysis (phones have few) and shows its last frame meanwhile; the returned
 *  function brings the video back at the same position. */
let restored: Promise<void> = Promise.resolve();
function suspendPlayer(): () => Promise<void> {
 const src = player.getAttribute("src"), at = player.currentTime;
 if (!src) return async () => undefined;
 try {
  const c = document.createElement("canvas"), scale = Math.min(1, 960 / Math.max(player.videoWidth, player.videoHeight, 1));
  c.width = Math.round(player.videoWidth * scale); c.height = Math.round(player.videoHeight * scale);
  if (c.width && c.height && player.readyState >= 2) { c.getContext("2d")?.drawImage(player, 0, 0, c.width, c.height); player.poster = c.toDataURL("image/jpeg", .85); }
 } catch { /* no snapshot: the player is simply empty during the analysis */ }
 player.removeAttribute("src"); player.load();
 let back: Promise<void> | null = null;
 const bring = async () => {
  if (objectUrl !== src || player.getAttribute("src")) return; // another file was chosen meanwhile
  const ready = new Promise<void>(resolve => { const end = () => resolve(); player.addEventListener("loadeddata", end, { once: true }); player.addEventListener("error", end, { once: true }); setTimeout(end, 5000); });
  player.src = src; player.load(); await ready;
  if (at > 0) player.currentTime = at;
  player.removeAttribute("poster");
 };
 return () => restored = back ??= bring();
}
// When the browser stops presenting the player's frames, say so instead of a silently flickering picture.
let stallNoted = "";
watchFrozenFrames(player, event => {
 if (event === "gave-up") { toast(t("app.videoStuck")); return; }
 if (event === "reload" && stallNoted !== objectUrl) { stallNoted = objectUrl ?? ""; toast(t("app.videoStalled")); }
});
const choose = () => { if (!controller) $<HTMLInputElement>("file-input").click(); };
$("source-file").onclick = choose; $("dropzone").onclick = choose; $("menu-file").onclick = () => { closeMenu(); choose(); };
$<HTMLInputElement>("file-input").onchange = event => { const input = event.target as HTMLInputElement; if (input.files?.[0]) setFile(input.files[0]); input.value = ""; };
const dropTarget = document.body;
dropTarget.addEventListener("dragover", event => { event.preventDefault(); $("dropzone").classList.add("dragover"); });
dropTarget.addEventListener("dragleave", () => $("dropzone").classList.remove("dragover"));
dropTarget.addEventListener("drop", event => { event.preventDefault(); $("dropzone").classList.remove("dragover"); const f = event.dataTransfer?.files[0]; if (f && view === "analysis") setFile(f); });
$<HTMLInputElement>("threshold").oninput = () => { settings.threshold = Number($<HTMLInputElement>("threshold").value); $("threshold-value").textContent = settings.threshold + "%"; saveSettings(); updateControls(); };
$("exercise").onchange = () => { settings.exercise = $<HTMLSelectElement>("exercise").value; saveSettings(); movementHint(); updateControls(); };
$("fps").onchange = () => { settings.fps = Number($<HTMLSelectElement>("fps").value); saveSettings(); updateControls(); };
$("model").onchange = () => { settings.model = $<HTMLSelectElement>("model").value as ModelId; saveSettings(); modelHint(); updateControls(); };
$("lang").onchange = () => { setLang($<HTMLSelectElement>("lang").value as Lang, !workout); applyI18n(); renderCurrent(); if (view === "history") void showHistory(); };
// Player: overlay, angle labels, slow motion, frame stepping, chart playhead.
// The skeleton follows the frame actually on screen (requestVideoFrameCallback), not currentTime: the clock runs
// a frame or two apart from the picture, which made fast punches and kicks look as if the skeleton jumped.
let shownTime: number | null = null;
type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number };
if ((player as FrameVideo).requestVideoFrameCallback) {
 const onFrame = (_now: number, meta: { mediaTime: number }) => { shownTime = meta.mediaTime; (player as FrameVideo).requestVideoFrameCallback!(onFrame); };
 (player as FrameVideo).requestVideoFrameCallback!(onFrame);
 player.addEventListener("loadstart", () => { shownTime = null; });
}
function currentSample() {
 if (!report) return undefined;
 const tm = shownTime ?? player.currentTime, s = report.samples; let lo = 0, hi = s.length - 1;
 while (lo < hi) { const m = (lo + hi) >> 1; if (s[m].time < tm) lo = m + 1; else hi = m; }
 const best = lo > 0 && Math.abs(s[lo - 1].time - tm) < Math.abs(s[lo].time - tm) ? lo - 1 : lo;
 return s[best] && Math.abs(s[best].time - tm) < 1.5 / Math.max(5, report.fps) ? s[best] : undefined;
}
function stopOverlay() { cancelAnimationFrame(frameLoop); drawPose(overlay, player, undefined, { accent: profile.accent, threshold: .65 }); pickLayer(undefined); }
// On pause, the other people the model found in this frame are drawn faintly and can be clicked to analyse them instead.
let choosable = false, pickKey = "";
function pickLayer(sample: Report["samples"][number] | undefined) {
 const layer = $("pick-layer"), vw = player.videoWidth, vh = player.videoHeight;
 const show = !!report && choosable && player.paused && !!sample?.candidates && sample.candidates.length > 1 && !!vw && !!vh;
 if (show) {
  const ctx = overlay.getContext("2d"), box = videoBox(overlay, vw, vh);
  if (ctx) sample!.candidates!.forEach((lms, k) => { if (lms !== sample!.landmarks) drawLandmarks(ctx, lms, box, { accent: PEOPLE[k % PEOPLE.length], threshold: .5, dim: true }, { w: sample!.width || vw, h: sample!.height || vh }); });
 }
 const key = show ? report!.id + ":" + sample!.time + ":" + overlay.clientWidth + "x" + overlay.clientHeight + ":" + report!.athlete.seed?.index + "/" + report!.athlete.seed?.candidate : "";
 if (key === pickKey) return; pickKey = key; layer.innerHTML = "";
 if (!show) return;
 const s = sample!, box = videoBox(overlay, vw, vh), index = report!.samples.indexOf(s), current = currentCandidate(s);
 s.candidates!.forEach((lms, k) => {
  if (k === current) return;
  const g = personGeometry(lms, s.width || vw, s.height || vh); if (!g) return;
  const sx = box.w / (s.width || vw), sy = box.h / (s.height || vh), pad = 10;
  const b = document.createElement("button"); b.type = "button"; b.className = "pick-person"; b.style.setProperty("--c", PEOPLE[k % PEOPLE.length]);
  b.style.left = (box.ox + g.minX * sx - pad) + "px"; b.style.top = (box.oy + g.minY * sy - pad) + "px";
  b.style.width = ((g.maxX - g.minX) * sx + 2 * pad) + "px"; b.style.height = ((g.maxY - g.minY) * sy + 2 * pad) + "px";
  b.innerHTML = "<span>" + esc(t("player.pickThis")) + "</span>"; b.setAttribute("aria-label", t("player.pickThis"));
  b.onclick = event => { event.stopPropagation(); setPicking(false); chooseAthlete({ index, candidate: k }); };
  layer.appendChild(b);
 });
}
function chooseAthlete(seed: Seed) {
 const r = report; if (!r) return;
 const next = makeReport({ ...r, seed, guardLooks: undefined, hookLooks: undefined, handLooks: undefined, elapsedMs: r.elapsedMs }); report = next; renderCurrent();
 if (profile.id === "boxing" && file && guardAvailable() && next.strikes?.length) void lookAgain(next, file); else { toast(t("app.athleteChanged")); deliver(); }
}
/** Another person was chosen: only the punches are looked at again, not the whole video. */
async function lookAgain(r: Report, target: File) {
 if (controller) return; const own = controller = new AbortController(), resume = suspendPlayer(); stopOverlay(); updateControls(); $("progress-section").hidden = false;
 try { const next = await withGuard(r, target, own.signal, true); if (report === r) { report = next; if (!own.signal.aborted) toast(t("app.athleteChanged")); } }
 finally { await resume(); controller = null; $("progress-section").hidden = true; renderCurrent(); idle(); deliver(); }
}
/** "Another athlete" under the video, after the analysis: the other people of the frame are outlined and can be tapped. */
function setPicking(on: boolean) {
 picking = on && !!file && !controller && !!report && canChoose(report);
 $("pick-mode").setAttribute("aria-pressed", String(picking)); $("pick-hint").hidden = !picking;
 if (!picking) return;
 player.pause(); $("pick-hint-text").textContent = t("pick.after");
 if (!((currentSample()?.candidates?.length ?? 0) > 1)) { const f = clearFrames(report!)[0]; if (f !== undefined) player.currentTime = report!.samples[f].time; }
}
$("pick-mode").onclick = () => setPicking(!picking);
$("pick-cancel").onclick = () => setPicking(false);
function startOverlay() {
 stopOverlay();
 const tick = () => {
  if (!report) return;
  const sample = currentSample();
  drawPose(overlay, player, $<HTMLInputElement>("show-skeleton").checked ? sample : undefined, { accent: profile.accent, threshold: report.threshold, angles: $<HTMLInputElement>("show-angles").checked ? ANGLES[profile.id] : undefined });
  pickLayer(sample);
  playhead?.(player.currentTime); frameLoop = requestAnimationFrame(tick);
 };
 tick();
}
for (const [chip, item, key] of [["show-skeleton", "menu-skeleton", "skeleton"], ["show-angles", "menu-angles", "angles"]] as const) {
 const sync = (from: string, to: string) => { const on = $<HTMLInputElement>(from).checked; $<HTMLInputElement>(to).checked = on; settings[key] = on; saveSettings(); };
 $(chip).onchange = () => sync(chip, item); $(item).onchange = () => sync(item, chip);
}
document.querySelectorAll<HTMLButtonElement>("[data-speed]").forEach(b => b.onclick = () => { player.playbackRate = Number(b.dataset.speed); document.querySelectorAll("[data-speed]").forEach(x => x.classList.toggle("selected", x === b)); });
function step(dir: number) {
 if (!report?.samples.length) return; player.pause();
 const s = report.samples, tm = player.currentTime;
 const next = dir > 0 ? s.find(x => x.time > tm + 1e-3) : [...s].reverse().find(x => x.time < tm - 1e-3);
 if (next) player.currentTime = next.time;
}
$("step-back").onclick = () => step(-1); $("step-fwd").onclick = () => step(1);
document.addEventListener("keydown", event => {
 const target = event.target as HTMLElement;
 if (event.code === "KeyF" && !event.ctrlKey && !event.metaKey && !event.altKey && view === "analysis" && file && !/INPUT|SELECT|TEXTAREA/.test(target.tagName) && !document.querySelector("dialog[open]")) { event.preventDefault(); fullscreen.toggle(); return; }
 if (view !== "analysis" || !report || !file || /INPUT|SELECT|TEXTAREA/.test(target.tagName) || document.querySelector("dialog[open]")) return;
 if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); step(event.key === "ArrowRight" ? 1 : -1); }
});
/** A moment from the report: the video plays from just before it. A place chosen on the chart is only shown. */
const LEAD = .5, jump = createJump(player, () => toast(t("app.videoStuck")));
function seek(time: number, play = false) { if (!file) return; show("analysis"); void jump(play ? time - LEAD : time, play, restored); }
const PHASES: Record<string, string> = { open: "progress.open", model: "progress.model", people: "who.look" };
/** One bar for the whole wait: BODY of it is the body pass, the rest the close look (boxing). */
const BODY = .6, closeLook = () => profile.id === "boxing" && guardAvailable();
function showProgress(title: string, fraction: number, detail?: string) {
 $("progress-title").textContent = title; $<HTMLProgressElement>("progress").value = fraction; $("progress-percent").textContent = Math.round(fraction * 100) + "%"; if (detail !== undefined) $("progress-detail").textContent = detail;
}
const stepTitle = (n: number, what: string) => t("progress.step", { n, total: 2, what: t(what) });
/** The punches seen close: hooks and the guard, from the same frames. The report stays without them if that fails or is stopped. */
async function withGuard(r: Report, target: File, signal: AbortSignal, again = false): Promise<Report> {
 if (!closeLook()) return r;
 const title = again ? t("progress.again") : stepTitle(2, "progress.close"), detail = t(again ? "progress.againDetail" : "progress.closeDetail"), at = (f: number) => showProgress(title, again ? f : BODY + (1 - BODY) * f, detail);
 const seed = r.athlete.selection === "user" ? { seed: r.athlete.seed } : {}; at(0);
 try {
  return await withEye(target, signal, async eye => {
   const seen = await lookAtArms(eye, r, at); if (!seen) return r;
   // The hooks first: they are punches too, and the other hand is judged at them as well.
   const next = makeReport({ ...r, hookLooks: seen.hooks, ...seed }), strikes = next.strikes ?? [];
   return makeReport({ ...next, guardLooks: guardAtPunches(seen.frames, strikes), handLooks: handsBetween(seen.frames, strikes, seen.kicks), ...seed });
  });
 } catch (error) { if (!signal.aborted) { console.warn("[sport-coach] close look failed", error); toast(t("app.guardFailed")); } }
 return r;
}
async function runAnalysis(target: File, src: Report["source"]) {
 if (controller) return; fullscreen.leave(); if (view !== "analysis") show("analysis"); player.pause(); stopOverlay(); report = null; playhead = null; $("error").hidden = true;
 setPicking(false); controller = new AbortController(); updateControls(); $("progress-section").hidden = false;
 const fps = settings.fps, threshold = settings.threshold / 100, exercise = settings.exercise, model = models.find(m => m.id === settings.model) ?? models[0];
 const base = { sport: profile.id, exercise, fileName: target.name, fps, threshold, modelId: model.id, source: src, fileSize: target.size, fileModified: target.lastModified };
 const resume = suspendPlayer(), signal = controller.signal, own = controller;
 // Several people: ask once who the athlete is, before the long part, then run to the end.
 let pin: Pin | null = null, asked = false, near: { x: number; y: number } | null = null;
 const ask = async (shots: Shot[], missed = false) => { asked = true; $("progress-section").hidden = true; const p = await askWho($("who"), shots, missed, signal, () => own.abort()); $("progress-section").hidden = false; return p; };
 try {
  const data = await analyzeVideo(target, { fps, model, signal, durationOverride, pair: profile.id === "boxing",
   people: async shots => { const crowd = crowdedShots(shots); if (crowd.length) { pin = await ask(crowd); near = pin; } },
   progress: p => {
    const title = p.phase !== "frames" ? t(PHASES[p.phase]) : closeLook() ? stepTitle(1, "progress.body") : t("progress.frames"), s = p.sample;
    showProgress(title, p.fraction * (closeLook() ? BODY : 1), s ? t("progress.detail", { time: formatTime(s.time), people: s.people ?? 0 }) : "");
    if (!s) return;
    // The small skeleton follows the chosen person, not whoever comes first.
    const people = (s.candidates ?? []).map(lms => ({ lms, x: (lms[23].x + lms[24].x) / 2, y: (lms[23].y + lms[24].y) / 2 })), shown = near ? people.sort((a, b) => Math.hypot(a.x - near!.x, a.y - near!.y) - Math.hypot(b.x - near!.x, b.y - near!.y))[0] : people[0];
    if (shown) { if (near) near = shown; drawMini($<HTMLCanvasElement>("progress-mini"), shown.lms, s.width / Math.max(1, s.height), profile.accent); }
   } });
  report = makeReport({ ...base, ...data }); source = src;
  let seed = pin ? seedAt(report, pin) : null;
  // The first stills showed one person only, or the chosen one was lost: ask now, still before the close look.
  if (!seed && (pin || (!asked && crowdedReport(report)))) {
   const r = report, list = clearFrames(r, 5).map(i => ({ time: r.samples[i].time, people: r.samples[i].candidates! }));
   if (list.length) { pin = await ask(await stills(target, list, signal), !!pin); seed = pin ? seedAt(r, pin) : null; }
  }
  if (seed) report = makeReport({ ...base, ...data, seed });
  report = await withGuard(report, target, signal);
  await resume(); renderCurrent(); reportReady();
 } catch (error) {
  if (error instanceof AnalysisAborted) {
   const partial = error.partial;
   if (partial && partial.samples.length >= 10) { report = makeReport({ ...base, ...partial, interrupted: true }); renderCurrent(); toast(t("app.partialReport")); }
   else toast(t("app.cancelled"));
  } else if (signal.aborted) { if (report) renderCurrent(); toast(t(report ? "app.partialReport" : "app.cancelled")); } else fail(error);
 } finally { controller = null; $("progress-section").hidden = true; updateControls(); idle(); void resume(); }
}
$("analyze").onclick = () => { if (file) void runAnalysis(file, source === "live" ? "camera" : source); };
$("cancel").onclick = () => controller?.abort();
function exportJson() {
 if (!report) return; const r = { ...report, samples: report.samples.map(({ candidates, looks, ...s }) => s) };
 download(new Blob([JSON.stringify(r)], { type: "application/json" }), profile.id + "-report-" + report.id.slice(0, 8) + ".json");
}
function exportCsv() {
 if (!report) return;
 download(new Blob([metricsCsv(report)], { type: "text/csv;charset=utf-8" }), profile.id + "-metrics-" + report.id.slice(0, 8) + ".csv");
}
async function save(quiet = false) {
 if (!report) return;
 try {
  await saveReport({ ...report, samples: report.samples.map(({ candidates, looks, ...s }) => s) });
  const persisted = await persistStorage();
  if (!quiet) toast(t(persisted ? "app.savedPersistent" : "app.savedLocal"));
 } catch (error) { fail(new Error(t("err.save"))); throw error; }
}
function renderCurrent() {
 if (!report) return; const r = report;
 const canPick = !!file && canChoose(r); choosable = canPick; pickKey = "";
 const api = renderReport($("report-section"), r, {
  hasVideo: () => !!file, seek, save, json: exportJson, csv: exportCsv, attach: () => $<HTMLInputElement>("attach-input").click(),
  pickAthlete: canPick ? () => { show("analysis"); setPicking(true); } : null,
  reanalyze: r.source === "live" && file ? () => void runAnalysis(file!, "camera") : null
 });
 playhead = api.playhead;
 if (workout) {
  const url = androidResult(r, workout);
  if (url) {
   const back = document.createElement("a");
   back.className = "small-button"; back.textContent = t("android.return"); back.href = url;
   $("report-section").querySelector(".report-actions")?.prepend(back);
  }
 }
 if (coach) void renderCoachPanel($("report-section"), r, coach, { save: () => save(true), share: () => openShareDialog(r, file ? player : null) });
 if (file) { $("video-label").textContent = t("app.labelSkeleton"); $("playback-note").textContent = t("app.noteSkeleton"); startOverlay(); }
 updateControls();
}
/** The Mini App gets the summary of the finished report; the full report stays in this device's history under the same id. */
function deliver() {
 if (!embed || !report || report.interrupted) return;
 tellHost({ type: "result", summary: reportSummary(report) }); void save(true).catch(() => undefined);
}
/** The report waits behind the "Report" button (it no longer pushes the video off the screen). */
function reportReady() {
 const b = $("report-button"); b.classList.remove("ready"); void b.offsetWidth; b.classList.add("ready");
 toast(t("app.reportReady")); deliver();
}
$<HTMLInputElement>("attach-input").onchange = async event => {
 const input = event.target as HTMLInputElement, next = input.files?.[0]; input.value = ""; if (!next || !report) return;
 const probe = document.createElement("video"), url = URL.createObjectURL(next); probe.preload = "metadata"; probe.src = url;
 const duration = await new Promise<number>(resolve => { probe.onloadedmetadata = () => resolve(probe.duration); probe.onerror = () => resolve(NaN); });
 URL.revokeObjectURL(url);
 if (Number.isFinite(duration) && Math.abs(duration - report.duration) > .6) { toast(t("app.attachMismatch", { a: formatTime(duration), b: formatTime(report.duration) })); return; }
 setFile(next, undefined, true); show("analysis"); toast(t("app.attached"));
};
function show(next: typeof view) {
 if (view === "live" && next !== "live") { live?.close(); live = null; }
 const changed = view !== next; view = next; closeMenu();
 for (const v of ["analysis", "report", "live", "history"] as const) $(v + "-view").hidden = v !== next;
 for (const v of ["report", "live", "history"]) $("nav-" + v).classList.toggle("active", v === next);
 $("page-label").textContent = t("nav." + next);
 $("view-back").hidden = next === "analysis" || next === "live";
 document.body.dataset.view = next;
 if (changed) window.scrollTo(0, 0);
 if (next !== "analysis") { player.pause(); stopOverlay(); } else if (report && file) startOverlay();
}
$("view-back").onclick = () => show("analysis");
$("report-button").onclick = () => show("report");
$("nav-report").onclick = () => { if (report) show("report"); };
// The menu: a panel that slides in from the left over the video; settings apply at once and are remembered.
const drawer = $("drawer"), backdrop = $("drawer-backdrop");
function openMenu() {
 drawer.inert = false; drawer.classList.add("open"); backdrop.hidden = false; document.body.classList.add("menu-open");
 $("menu").setAttribute("aria-expanded", "true"); $<HTMLButtonElement>("menu-close").focus();
}
function closeMenu() {
 if (!drawer.classList.contains("open")) return;
 drawer.classList.remove("open"); drawer.inert = true; backdrop.hidden = true; document.body.classList.remove("menu-open");
 $("menu").setAttribute("aria-expanded", "false");
}
$("menu").onclick = () => drawer.classList.contains("open") ? closeMenu() : openMenu();
$("menu-close").onclick = closeMenu; backdrop.onclick = closeMenu;
document.addEventListener("keydown", event => {
 if (event.key !== "Escape") return;
 if (drawer.classList.contains("open")) { closeMenu(); $<HTMLButtonElement>("menu").focus(); } else if (picking) setPicking(false);
});
async function showHistory() {
 show("history");
 await renderHistory($("history-list"), profile.id, {
  accent: profile.accent, busy: () => !!controller, dialog: openInfo,
  open: opened => { stopOverlay(); if (objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = null; file = null; player.removeAttribute("src"); player.load(); report = opened; source = opened.source; $("dropzone").hidden = false; $("player-section").hidden = true; $("error").hidden = true; updateControls(); applyI18n(); renderCurrent(); show("report"); toast(t("app.reopened")); }
 });
}
$("nav-history").onclick = () => { void showHistory(); };
async function openLive() {
 if (controller) { toast(t("app.waitAnalysis")); return; }
 show("live"); $("live-count").textContent = profile.id === "rg" ? "—" : profile.id === "boxing" ? "0:00" : "0"; $("live-timer").hidden = profile.id === "boxing";
 live = new LiveSession({
  profile, threshold: () => settings.threshold / 100, exercise: () => settings.exercise, model: () => models.find(m => m.id === settings.model) ?? models[0],
  error: e => { fail(e); show("analysis"); }, ...(embed ? { rate: 8 } : {}),
  finish: res => {
   live = null; show("analysis"); stopOverlay();
   if (res.samples.length < 5) { toast(t("live.tooShort")); return; }
   // For the diary the recorded video is looked at frame by frame: live, a phone sees only some of the frames.
   if (embed && res.file) { setFile(res.file, res.duration); void runAnalysis(res.file, "camera"); return; }
   if (res.file) setFile(res.file, res.duration); else { file = null; $("dropzone").hidden = false; $("player-section").hidden = true; }
   const fps = Math.round(res.samples.length / Math.max(.1, res.duration));
   report = makeReport({ sport: profile.id, exercise: settings.exercise, fileName: res.file?.name ?? "live", samples: res.samples, fps, threshold: settings.threshold / 100, elapsedMs: res.elapsedMs, duration: res.duration, modelId: settings.model, source: "live", decode: "live", fileSize: res.file?.size });
   source = "live"; renderCurrent(); reportReady();
  }
 });
 try { await live.open(); } catch (error) { live?.close(); live = null; show("analysis"); fail(error instanceof DOMException ? new Error(t("live.permission")) : error); }
}
$("nav-live").onclick = () => { void openLive(); }; $("source-camera").onclick = () => { void openLive(); };
$("live-close").onclick = () => show("analysis");
$("live-start").onclick = () => { void live?.start(); }; $("live-stop").onclick = () => { void live?.stop(); }; $("live-switch").onclick = () => { void live?.switchCamera(); };
$("live-countdown").onchange = () => { settings.countdown = Number($<HTMLSelectElement>("live-countdown").value); saveSettings(); };
$("live-voice").onchange = () => { settings.voice = $<HTMLInputElement>("live-voice").checked; saveSettings(); };
$("live-record").onchange = () => { settings.record = $<HTMLInputElement>("live-record").checked; saveSettings(); };
const info = $<HTMLDialogElement>("info-dialog");
function openInfo(html: string) { closeMenu(); $("info-content").innerHTML = html; info.showModal(); }
$("close-info").onclick = () => info.close();
$("nav-guide").onclick = () => openInfo("<div class=\"eyebrow\">" + t("guide.eyebrow") + "</div><h2>" + t("guide.title") + "</h2><ol class=\"guide-list\">" + [1, 2, 3, 4].map(i => "<li>" + esc(t("sport." + profile.id + ".guide" + i)) + "</li>").join("") + "</ol><div class=\"notice\"><p>" + esc(t("sport." + profile.id + ".scope")) + "</p></div>");
$("privacy-info").onclick = async () => {
 let storage = t("privacy.noEstimate"), persisted = "";
 try { const e = await navigator.storage?.estimate(); if (e) storage = t("privacy.estimate", { used: ((e.usage ?? 0) / 1048576).toFixed(1), quota: ((e.quota ?? 0) / 1073741824).toFixed(1) }); } catch { /* ignore */ }
 try { persisted = (await navigator.storage?.persisted?.()) ? t("privacy.persisted") : t("privacy.notPersisted"); } catch { /* ignore */ }
 openInfo("<div class=\"eyebrow\">" + t("privacy.eyebrow") + "</div><h2>" + t("privacy.title") + "</h2>" + [1, 2, 3, 4, 5].map(i => "<p>" + t("privacy.p" + i) + "</p>").join("") + "<p>" + esc(storage) + " " + esc(persisted) + "</p>");
};
window.addEventListener("pagehide", () => { controller?.abort(); live?.close(); if (objectUrl) URL.revokeObjectURL(objectUrl); });
setupPwa(extension, () => !!controller || !!live);
// Test hook for the automated browser QA (scripts/e2e.mjs); inert in normal use.
if (new URLSearchParams(location.search).has("e2e")) Object.assign(window, { __sportCoach: { report: () => report, busy: () => !!controller } });
document.body.dataset.view = view;
applyI18n();
if (location.hash === "#live" || embed?.camera) void openLive();
if (embed) { hearHost(m => { if (controller) return; setFile(m.file instanceof File ? m.file : new File([m.file], "video"), m.duration); if (file) void runAnalysis(file, "camera"); }); tellHost({ type: "ready" }); }
