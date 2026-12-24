// RTMPose-s (OpenMMLab, Apache-2.0) for the close look at the guard in Boxing Coach and for the test page.
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
const URL_ZIP = "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504.zip";
export const SHA256 = "9aeb635b83f86aea45cf45d85798f7eba1a162de8e0d721c44e54fe5eebaf47d", MODEL = "work/models/rtmpose-s.onnx";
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
/** Path of the checked model file; downloads it once. */
export async function rtmposeModel() {
 await fs.mkdir("work/models", { recursive: true });
 let model = await fs.readFile(MODEL).catch(() => null);
 if (!model) {
  console.log("Downloading RTMPose-s..."); const r = await fetch(URL_ZIP, { signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error("RTMPose-s: HTTP " + r.status);
  model = unzipOnnx(Buffer.from(await r.arrayBuffer()));
 }
 if (createHash("sha256").update(model).digest("hex") !== SHA256) throw new Error("RTMPose model checksum differs");
 await fs.writeFile(MODEL, model); return MODEL;
}
