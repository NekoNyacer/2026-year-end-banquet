// 用未壓縮版（starsheep_debug.glb）的動畫關鍵影格，取代壓縮版（starsheep.glb）裡被量化的動畫資料；
// 幾何、貼圖（WebP）維持壓縮版。輸出仍用 EXT_meshopt_compression（無損壓縮動畫的 float 資料）。
// 用法：node fixanim.mjs <compressed.glb> <debug.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [src, dbg, out] = process.argv.slice(2);
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const A = await io.read(src);
const B = await io.read(dbg);

const key = (anim, ch) => `${anim.getName()}|${ch.getTargetNode()?.getName()}|${ch.getTargetPath()}`;
const ref = new Map();
for (const anim of B.getRoot().listAnimations()) for (const ch of anim.listChannels()) ref.set(key(anim, ch), ch.getSampler());

let replaced = 0, missing = 0, maxErr = 0;
for (const anim of A.getRoot().listAnimations()) {
  for (const ch of anim.listChannels()) {
    const s = ch.getSampler();
    const r = ref.get(key(anim, ch));
    if (!r) { missing++; continue; }
    const out0 = s.getOutput(), outR = r.getOutput();
    // 量一下原本的量化誤差（同樣的影格數才比）
    if (out0.getCount() === outR.getCount() && out0.getElementSize() === outR.getElementSize()) {
      const e = [], f = [];
      for (let i = 0; i < out0.getCount(); i++) {
        out0.getElement(i, e); outR.getElement(i, f);
        for (let k = 0; k < e.length; k++) maxErr = Math.max(maxErr, Math.abs(e[k] - f[k]));
      }
    }
    s.getInput().setArray(new Float32Array(r.getInput().getArray())).setNormalized(false);
    s.getOutput().setArray(new Float32Array(outR.getArray())).setNormalized(false);
    s.setInterpolation(r.getInterpolation());
    replaced++;
  }
}
// 動畫資料以 meshopt 無損壓縮（不加 filter）
const ext = A.getRoot().listExtensionsUsed().find((e) => e.extensionName === 'EXT_meshopt_compression');
(ext ?? A.createExtension(EXTMeshoptCompression)).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(out, A);
console.log({ replaced, missing, maxQuantErr: maxErr });
