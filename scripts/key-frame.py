"""把 Flow 產生的相框（中間是純綠 #00FF00 的照片區）去背成透明 PNG。

只挖掉「與畫面中心相連」的綠色區域，裝飾裡本來就有的綠色（旗子等）不會被挖掉。
邊緣做柔化與去綠邊，最後縮成網站用的 1080×1440。

用法：python scripts/key-frame.py 輸入.png 輸出.png [寬 高]
需要：pip install pillow numpy
"""
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def key(src: str, dst: str, w: int = 1080, h: int = 1440) -> None:
    im = Image.open(src).convert('RGB').resize((w, h), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    # 綠色程度：0 = 不綠，1 = 純綠
    greenness = np.clip((g - np.maximum(r, b) - 40) / 120, 0, 1)

    # 從中心 flood fill 綠色區域（只取與中心相連的那一塊）
    # .copy()：新版 Pillow 的 fromarray 與 numpy 共用唯讀記憶體，floodfill 不複製會靜默失效
    core = Image.fromarray(((greenness > 0.5) * 255).astype(np.uint8)).copy()
    if core.getpixel((w // 2, h // 2)) != 255:
        raise SystemExit(f'{src}: 畫面中心不是綠色，無法判斷照片區')
    ImageDraw.floodfill(core, (w // 2, h // 2), 128)
    hole_img = Image.fromarray(((np.asarray(core) == 128) * 255).astype(np.uint8))
    # 補洞：照片區內零星不夠綠的像素也算照片區（從外框 flood fill 非照片區，剩下的就是洞）
    outside = hole_img.copy()
    ImageDraw.floodfill(outside, (0, 0), 64)
    hole = np.asarray(outside) != 64
    hole_img = Image.fromarray((hole * 255).astype(np.uint8))

    # 邊緣帶：照片區往外 3px 內依綠色程度給半透明，其餘不透明
    near = np.asarray(hole_img.filter(ImageFilter.MaxFilter(7))) > 0
    alpha = np.ones((h, w), np.float32)
    alpha[hole] = 0
    edge = near & ~hole
    alpha[edge] = 1 - greenness[edge]

    # 去綠邊：邊緣帶的綠色壓到不超過紅藍的最大值
    spill = edge
    a[..., 1][spill] = np.minimum(g[spill], np.maximum(r[spill], b[spill]))

    out = np.dstack([a, alpha * 255]).round().clip(0, 255).astype(np.uint8)
    Image.fromarray(out, 'RGBA').save(dst, optimize=True)
    clear = hole.mean() * 100
    print(f'{dst}: {w}x{h}, 照片區佔 {clear:.0f}%')


if __name__ == '__main__':
    args = sys.argv[1:]
    if len(args) not in (2, 4):
        raise SystemExit(__doc__)
    key(args[0], args[1], *(int(x) for x in args[2:]))
