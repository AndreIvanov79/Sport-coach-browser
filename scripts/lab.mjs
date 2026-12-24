// Test page that compares MediaPipe with RTMPose on one video: dist/pose-lab (npm run lab, after npm run build).
// It is separate from the apps: none of them loads the ONNX runtime or the RTMPose model.
// --optional: used by npm run site; a failed model download skips the page instead of stopping the site.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { build } from "vite";
const URL_ZIP = "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504.zip";
const SHA256 = "9aeb635b83f86aea45cf45d85798f7eba1a162de8e0d721c44e54fe5eebaf47d", MODEL = "lab/models/rtmpose-s.onnx", out = "dist/pose-lab";
/** The one .onnx file of the archive. */
function unzipOnnx(zip) {
 let end = zip.length - 22; while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
 if (end < 0) throw new Error("not a zip archive");
 for (let i = 0, at = zip.readUInt32LE(end + 16); i < zip.readUInt16LE(end + 10); i++) {
  const method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), n = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42), name = zip.toString("utf8", at + 46, at + 46 + n);
  if (name.endsWith(".onnx")) { const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), data = zip.subarray(from, from + size); return method ? inflateRawSync(data) : data; }
  at += 46 + n + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
 }
 throw new Error("no .onnx file in the archive");
}
try {
 await fs.rm(out, { recursive: true, force: true }); await fs.mkdir("lab/models", { recursive: true });
 let model = await fs.readFile(MODEL).catch(() => null);
 if (!model) {
  console.log("Downloading RTMPose-s..."); const r = await fetch(URL_ZIP, { signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error("HTTP " + r.status);
  model = unzipOnnx(Buffer.from(await r.arrayBuffer()));
 }
 if (createHash("sha256").update(model).digest("hex") !== SHA256) throw new Error("RTMPose model checksum differs");
 await fs.writeFile(MODEL, model);
 const models = Object.entries(JSON.parse(await fs.readFile("assets-lock.json", "utf8")).models).map(([id, m]) => ({ id, file: m.file, bytes: m.bytes }));
 await build({ configFile: false, publicDir: false, logLevel: "warn", define: { __SPORT__: JSON.stringify("boxing"), __APP_VERSION__: JSON.stringify("lab"), __MODELS__: JSON.stringify(models) },
  build: { target: "es2022", outDir: out, emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 2000, rollupOptions: { input: path.resolve("lab/main.ts"), output: { entryFileNames: "app.js", codeSplitting: false } } } });
 await fs.rm(out + "/assets", { recursive: true, force: true }); // the runtime's .wasm is served from ort/ below
 await fs.copyFile(MODEL, out + "/rtmpose-s.onnx"); await fs.mkdir(out + "/ort", { recursive: true });
 const js = await fs.readFile(out + "/app.js", "utf8");
 for (const kind of ["asyncify", "jsep"]) if (js.includes("ort-wasm-simd-threaded." + kind)) for (const ext of ["mjs", "wasm"]) await fs.copyFile("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded." + kind + "." + ext, out + "/ort/ort-wasm-simd-threaded." + kind + "." + ext);
 // MediaPipe's worker, runtime and models are taken from the boxing app next door, whose folder differs on the site.
 const html = await fs.readFile("lab/index.html", "utf8"), page = (base, lab) => html.replace("<!--BASE-->", '<base href="' + base + '">').replace("LABROOT", lab);
 await fs.writeFile(out + "/index.html", page("../boxing/pwa/", "../../pose-lab")); await fs.writeFile(out + "/site.html", page("../boxing/", "../pose-lab"));
 console.log("Pose test page ready in " + out + " (npm run preview, then /pose-lab/).");
} catch (error) {
 await fs.rm(out, { recursive: true, force: true });
 if (!process.argv.includes("--optional")) throw error;
 console.warn("Pose test page skipped: " + error.message);
}
