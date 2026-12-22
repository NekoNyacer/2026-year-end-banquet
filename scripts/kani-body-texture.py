"""把改好的身體貼圖塞回卡尼的模型（starsheep.glb 內嵌的那一張）。

用法：python scripts/kani-body-texture.py [圖片] [模型.glb]
  圖片預設 art/kani/body.png（正方形，大於 2048 會縮小）；模型預設 assets/kani/3d/models/starsheep.glb。
注意：臉部範圍（manifest.json 的 face_rect）執行時會被 faces/*.webp 蓋住，改那一塊要改臉部小圖。
需要：pip install pillow numpy
"""
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'apps/web/src/assets/kani/3d'
SIZE = 2048


def main(image: Path, glb: Path) -> None:
    data = glb.read_bytes()
    json_len = struct.unpack_from('<I', data, 12)[0]
    gltf = json.loads(data[20:20 + json_len])
    bin_start = 20 + json_len + 8
    blob = data[bin_start:bin_start + struct.unpack_from('<I', data, 20 + json_len)[0]]
    manifest = json.loads((ASSETS / 'manifest.json').read_text(encoding='utf-8'))

    # 身體材質 → 貼圖 → 圖片 → 它在二進位區塊裡的位置
    material = next(m for m in gltf['materials'] if m.get('name') == manifest['face_material'])
    texture = gltf['textures'][material['pbrMetallicRoughness']['baseColorTexture']['index']]
    source = texture.get('extensions', {}).get('EXT_texture_webp', texture)['source']
    view = gltf['bufferViews'][gltf['images'][source]['bufferView']]
    start = view.get('byteOffset', 0)

    new = Image.open(image).convert('RGB')
    if new.width != new.height or new.width < SIZE:
        raise SystemExit(f'圖片要是正方形、至少 {SIZE}×{SIZE}（拿到 {new.width}×{new.height}）')
    if new.width > SIZE:
        new = new.resize((SIZE, SIZE), Image.LANCZOS)

    # 臉部範圍裡的修改看不到（被小圖蓋住），底色改了還會露出方框，先提醒
    old = Image.open(io.BytesIO(blob[start:start + view['byteLength']])).convert('RGB')
    x, y, w, h = manifest['face_rect']
    diff = np.abs(np.asarray(new, np.int16) - np.asarray(old, np.int16)).max(axis=2)[y:y + h, x:x + w]
    if (diff > 40).mean() > 0.0005:
        print(f'注意：臉部範圍 x {x}–{x + w}、y {y}–{y + h} 有修改。這塊會被 faces/*.webp 蓋住；'
              '若改了周圍底色，13 張臉部小圖也要一起改，否則會看到方框。')

    out = io.BytesIO()
    new.save(out, 'WEBP', quality=90, method=6)
    encoded = out.getvalue()

    # 換掉這一段，排在後面的資料位移跟著挪（維持 4 位元組對齊）
    slots = [v for v in gltf['bufferViews'] if v.get('buffer') == 0]
    slots += [v['extensions']['EXT_meshopt_compression'] for v in gltf['bufferViews']
              if v.get('extensions', {}).get('EXT_meshopt_compression', {}).get('buffer') == 0]
    end = min((s.get('byteOffset', 0) for s in slots if s.get('byteOffset', 0) > start), default=len(blob))
    piece = encoded + b'\0' * (-len(encoded) % 4)
    shift = len(piece) - (end - start)
    for slot in slots:
        if slot.get('byteOffset', 0) >= end:
            slot['byteOffset'] += shift
    view['byteLength'] = len(encoded)
    blob = blob[:start] + piece + blob[end:]
    blob += b'\0' * (-len(blob) % 4)
    gltf['buffers'][0]['byteLength'] = len(blob)

    head = json.dumps(gltf, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    head += b' ' * (-len(head) % 4)
    glb.write_bytes(
        struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(head) + 8 + len(blob))
        + struct.pack('<I4s', len(head), b'JSON') + head
        + struct.pack('<I4s', len(blob), b'BIN\0') + blob
    )
    print(f'已寫入 {glb.name}：貼圖 {len(encoded) / 1024:.0f} KB，模型 {glb.stat().st_size / 1024:.0f} KB')


if __name__ == '__main__':
    args = sys.argv[1:]
    main(Path(args[0]) if args else ROOT / 'art/kani/body.png',
         Path(args[1]) if len(args) > 1 else ASSETS / 'models/starsheep.glb')
