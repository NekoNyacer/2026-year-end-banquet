"""把卡尼的 13 張整身表情貼圖裁成「只有臉」的小圖。

網頁版的身體貼圖固定用模型內建的那張（開心版），換表情只把臉部這一塊蓋上去。
整身貼圖之間只有眼睛、嘴、鼻、腮紅不同：這支腳本算出差異範圍（加一圈留白）、裁下每張的該區塊，
存成 faces/<key>.webp，並把位置寫進 manifest.json（texture_size、face_rect）。
範圍外若還有看得出來的差異會直接失敗，避免某個表情被切掉一角。

用法：python scripts/kani-face-patches.py <整身貼圖資料夾> [3D 素材資料夾]
  整身貼圖資料夾：素材包的 build/textures_src/host/（host_face_<key>.png，無損，建議用這個）
  或 textures/starsheep_faces/（<key>.webp）。
需要：pip install pillow numpy
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

PAD = 32  # 差異範圍四周的留白（px），讓縮小取樣時邊緣仍是同色羊毛
SNAP = 16  # 範圍對齊到 16 的倍數
SEEN = 24  # 通道差超過這個值才算表情的差異（以下是壓縮／烘焙雜訊）
OUTSIDE_MAX = 32  # 範圍外容許的最大通道差
ASSETS = Path(__file__).resolve().parent.parent / 'apps/web/src/assets/kani/3d'


def load(src: Path, key: str) -> np.ndarray:
    for name in (f'host_face_{key}.png', f'{key}.webp'):
        if (src / name).is_file():
            return np.asarray(Image.open(src / name).convert('RGB'))
    raise SystemExit(f'找不到 {key} 的整身貼圖（{src}）')


def main(src: Path, dst: Path) -> None:
    path = dst / 'manifest.json'
    raw = path.read_bytes().decode('utf-8')
    manifest = json.loads(raw)
    full = {e['key']: load(src, e['key']) for e in manifest['expressions']}
    base = full[manifest['default_expression']].astype(np.int16)
    height, width = base.shape[:2]
    if any(a.shape != base.shape for a in full.values()) or width != height:
        raise SystemExit('整身貼圖必須都是同樣大小的正方形（不要拿已經裁好的臉部小圖當輸入）')

    diff = {k: np.abs(a.astype(np.int16) - base).max(axis=2) for k, a in full.items()}
    ys, xs = np.nonzero(np.logical_or.reduce([d > SEEN for d in diff.values()]))
    x0, y0 = (max(0, (int(v.min()) - PAD) // SNAP * SNAP) for v in (xs, ys))
    x1, y1 = (min(width, -(-(int(v.max()) + 1 + PAD) // SNAP) * SNAP) for v in (xs, ys))

    outside = np.ones(base.shape[:2], dtype=bool)
    outside[y0:y1, x0:x1] = False
    for e in manifest['expressions']:
        worst = int(diff[e['key']][outside].max())
        if worst > OUTSIDE_MAX:
            raise SystemExit(f"{e['key']}：臉部範圍外還有差異（最大 {worst}），不能只換臉")
        out = dst / e['texture']
        Image.fromarray(full[e['key']][y0:y1, x0:x1]).save(out, quality=92, method=6)
        print(f"{e['key']:14s} {out.stat().st_size / 1024:6.1f} KB  範圍外最大差 {worst}")

    manifest['texture_size'] = width
    manifest['face_rect'] = [x0, y0, x1 - x0, y1 - y0]
    text = json.dumps(manifest, ensure_ascii=False, indent=1)
    if '\r\n' in raw:
        text = text.replace('\n', '\r\n')
    if raw.endswith('\n'):
        text += '\r\n' if '\r\n' in raw else '\n'
    path.write_bytes(text.encode('utf-8'))
    print(f'face_rect = {manifest["face_rect"]}（貼圖 {width}×{height}）')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else ASSETS)
