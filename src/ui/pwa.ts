import { t } from "../i18n/index.ts";
import { $, toast } from "./dom.ts";
type InstallPrompt = Event & { prompt(): Promise<void> };
let offlineReady = false;
export const isOfflineReady = () => offlineReady;
function status(key: string, ready = false) { const el = $("offline-status"); el.innerHTML = "<i class=\"" + (ready ? "ok" : "") + "\"></i>" + t(key); el.dataset.key = key; }
export function refreshPwaTexts() { const el = $("offline-status"); if (el.dataset.key) status(el.dataset.key, offlineReady); const b = $("update-banner"); if (!b.hidden) showUpdate(); }
let applyWhenIdle = false, busyCheck: () => boolean = () => false;
function showUpdate() {
 const b = $("update-banner"); b.hidden = false;
 b.innerHTML = "<span>" + t("pwa.update") + "</span><button class=\"small-button\" id=\"update-apply\">" + t("pwa.updateApply") + "</button><button class=\"text-button\" id=\"update-later\">" + t("pwa.updateLater") + "</button>";
 $("update-apply").onclick = () => {
  if (busyCheck()) { applyWhenIdle = true; toast(t("pwa.updateAfter")); b.hidden = true; return; }
  location.reload();
 };
 $("update-later").onclick = () => { b.hidden = true; };
}
/** Call when an analysis finishes so a deferred update can be applied. */
export function idle() { if (applyWhenIdle) location.reload(); }
export function setupPwa(extension: boolean, busy: () => boolean) {
 busyCheck = busy;
 let installPrompt: InstallPrompt | null = null;
 window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event as InstallPrompt; $("install").hidden = false; });
 $("install").onclick = async () => { if (installPrompt) { await installPrompt.prompt(); installPrompt = null; $("install").hidden = true; } };
 if (extension) { offlineReady = true; status("pwa.extension", true); return; }
 if (!("serviceWorker" in navigator)) { status("pwa.noCache"); return; }
 status("pwa.preparing");
 // A new version takes over by itself (scripts/build.mjs). This page keeps running the code it started with, so when it is an older one
 // it is offered to reload; inside the Mini App the next opening is new anyway.
 const had = !!navigator.serviceWorker.controller;
 navigator.serviceWorker.addEventListener("controllerchange", async () => {
  if (!had) return; const own = document.querySelector<HTMLScriptElement>("script[type=module][src]")?.getAttribute("src"), page = await fetch("./index.html", { cache: "no-store" }).then(r => r.text()).catch(() => null);
  if (page && own && !page.includes(own)) showUpdate();
 });
 navigator.serviceWorker.addEventListener("message", event => { if (event.data?.type === "offline-ready") { offlineReady = true; status("pwa.ready", true); } });
 navigator.serviceWorker.register("./sw.js").then(async registration => {
  await navigator.serviceWorker.ready;
  (registration.active ?? navigator.serviceWorker.controller)?.postMessage({ type: "offline-status" });
  setInterval(() => registration.update().catch(() => undefined), 60 * 60 * 1000);
 }).catch(() => status("pwa.noCache"));
 window.addEventListener("offline", () => { if (!offlineReady) toast(t("pwa.notReadyOffline")); });
}
