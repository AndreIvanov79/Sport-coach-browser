// RTMPose-s (OpenMMLab, Apache-2.0) on ONNX Runtime Web, processor only: a few small crops per punch.
import * as ort from "onnxruntime-web/wasm";
const W = 192, H = 256, MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
const scope = self as unknown as DedicatedWorkerGlobalScope;
let session: ort.InferenceSession | null = null;
scope.onmessage = async (event: MessageEvent) => {
 const { id, type } = event.data;
 try {
  if (type === "init") {
   ort.env.wasm.numThreads = 1; ort.env.logLevel = "error"; ort.env.wasm.wasmPaths = { wasm: event.data.wasm };
   const res = await fetch(event.data.model); if (!res.ok) throw new Error("HTTP " + res.status);
   session = await ort.InferenceSession.create(await res.arrayBuffer(), { executionProviders: ["wasm"] });
   scope.postMessage({ id });
  } else if (type === "crop") {
   if (!session) throw new Error("model-not-ready");
   const px = new Uint8ClampedArray(event.data.rgba), n = W * H, data = new Float32Array(3 * n);
   for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) data[c * n + i] = (px[i * 4 + c] - MEAN[c]) / STD[c];
   const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", data, [1, 3, H, W]) }), [xs, ys] = session.outputNames.map(k => out[k].data as Float32Array);
   const top = (a: Float32Array, k: number, len: number) => { let at = 0, v = -Infinity; for (let j = 0; j < len; j++) if (a[k * len + j] > v) { v = a[k * len + j]; at = j; } return [at, v]; };
   // COCO 5–12: shoulders, elbows, wrists, hips; pixels of the crop.
   const point = (k: number) => { const [i, a] = top(xs, k, W * 2), [j, b] = top(ys, k, H * 2); return { x: i / 2, y: j / 2, score: Math.min(a, b) }; };
   scope.postMessage({ id, l: { wrist: point(9), elbow: point(7), shoulder: point(5), hip: point(11) }, r: { wrist: point(10), elbow: point(8), shoulder: point(6), hip: point(12) } });
  }
 } catch (error) { scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) }); }
};
