import { withSvgSize, type Size } from './photo';

export function loadPhotoImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`photo asset ${src}: cannot load`));
    image.src = src;
  });
}

/**
 * 把相框（PNG 或 SVG）一次畫成輸出尺寸的離屏 canvas。
 * 之後預覽拖曳、輸出都直接用這張 canvas：SVG 只解析一次，不會每一格都重新向量算圖，
 * 輸出尺寸也固定（與瀏覽器對 SVG 固有尺寸的處理無關）。
 */
export async function rasterizeFrame(src: string, size: Size): Promise<HTMLCanvasElement> {
  let url = src;
  let blobUrl: string | null = null;
  try {
    if (/\.svg(?:[?#]|$)/i.test(src)) {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`frame ${src}: HTTP ${res.status}`);
      blobUrl = URL.createObjectURL(new Blob([withSvgSize(await res.text(), size)], { type: 'image/svg+xml' }));
      url = blobUrl;
    }
    // 用 onload 而不是 img.decode()：部分 Safari 版本對 SVG 的 decode() 會誤報失敗
    const img = await loadPhotoImage(url);
    const c = document.createElement('canvas');
    c.width = size.w;
    c.height = size.h;
    c.getContext('2d')!.drawImage(img, 0, 0, size.w, size.h);
    return c;
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}
