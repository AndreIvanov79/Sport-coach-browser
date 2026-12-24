// Test page that compares MediaPipe with RTMPose on one video: dist/pose-lab (npm run lab, after npm run build).
// It is separate from the apps: Boxing Coach has its own copy of the model.
// --optional: used by npm run site; a failed model download skips the page instead of stopping the site.
import fs from "node:fs/promises";
import path from "node:path";
import { build } from "vite";
import { rtmposeModel } from "./rtmpose.mjs";
const out = "dist/pose-lab";
try {
 await fs.rm(out, { recursive: true, force: true });
 const MODEL = await rtmposeModel();
 const models = Object.entries(JSON.parse(await fs.readFile("assets-lock.json", "utf8")).models).map(([id, m]) => ({ id, file: m.file, bytes: m.bytes }));
 await build({ configFile: false, publicDir: false, logLevel: "warn", define: { __SPORT__: JSON.stringify("boxing"), __APP_VERSION__: JSON.stringify("lab"), __GUARD__: "null", __MODELS__: JSON.stringify(models) },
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
