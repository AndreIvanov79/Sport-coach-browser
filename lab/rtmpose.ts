// RTMPose-s (OpenMMLab, Apache-2.0): crop of one person → 17 COCO points. Converted to the app's 33-point layout.
import * as ort from "onnxruntime-web/webgpu";
import type { Landmark } from "../src/types.ts";
const W = 192, H = 256, MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
const TO33 = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
/** RTMPose scores a clearly seen point about .6–.9; divided by this they fit the app's .65 visibility threshold. */
const SCORE = .7;
export type PersonBox = { x0: number; y0: number; x1: number; y1: number };
export class RtmPose {
 private canvas = document.createElement("canvas"); private ctx: CanvasRenderingContext2D;
 private constructor(private session: ort.InferenceSession, public provider: string) {
  this.canvas.width = W; this.canvas.height = H; this.ctx = this.canvas.getContext("2d", { willReadFrequently: true, alpha: false })!; this.ctx.imageSmoothingQuality = "high";
 }
 static async create(root: string): Promise<RtmPose> {
  ort.env.wasm.wasmPaths = root + "ort/"; ort.env.logLevel = "error";
  const cpu = new URLSearchParams(location.search).has("cpu"), model = await (await fetch(root + "rtmpose-s.onnx")).arrayBuffer();
  const gpu = !cpu && !!(await (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter().catch(() => null));
  for (const p of gpu ? ["webgpu", "wasm"] : ["wasm"]) {
   try {
    const session = await ort.InferenceSession.create(model.slice(0), { executionProviders: [p] }), net = new RtmPose(session, p);
    await net.infer(); return net; // the first run compiles the shaders; it is not timed
   } catch (error) { if (p === "wasm") throw error; console.warn("[pose-lab] WebGPU failed, using the processor", error); }
  }
  throw new Error("RTMPose");
 }
 private async infer(): Promise<[Float32Array, Float32Array]> {
  const px = this.ctx.getImageData(0, 0, W, H).data, n = W * H, data = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) data[c * n + i] = (px[i * 4 + c] - MEAN[c]) / STD[c];
  const out = await this.session.run({ [this.session.inputNames[0]]: new ort.Tensor("float32", data, [1, 3, H, W]) }), [x, y] = this.session.outputNames.map(k => out[k].data as Float32Array);
  return [x, y];
 }
 async detect(source: CanvasImageSource, vw: number, vh: number, box: PersonBox): Promise<Landmark[]> {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2; let w = (box.x1 - box.x0) * 1.25, h = (box.y1 - box.y0) * 1.25;
  if (w > h * W / H) h = w * H / W; else w = h * W / H;
  this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.fillStyle = "#000"; this.ctx.fillRect(0, 0, W, H);
  this.ctx.setTransform(W / w, 0, 0, H / h, W / 2 - cx * W / w, H / 2 - cy * H / h); this.ctx.drawImage(source, 0, 0, vw, vh);
  const [xs, ys] = await this.infer(), nx = W * 2, ny = H * 2;
  const top = (a: Float32Array, k: number, n: number) => { let i = 0, v = -Infinity; for (let j = 0; j < n; j++) if (a[k * n + j] > v) { v = a[k * n + j]; i = j; } return [i, v]; };
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0, presence: 0 }));
  TO33.forEach((b, k) => { const [i, a] = top(xs, k, nx), [j, c] = top(ys, k, ny); lm[b] = { x: ((i / 2 - W / 2) * w / W + cx) / vw, y: ((j / 2 - H / 2) * h / H + cy) / vh, z: 0, visibility: Math.max(0, Math.min(1, Math.min(a, c) / SCORE)), presence: 1 }; });
  return lm;
 }
}
