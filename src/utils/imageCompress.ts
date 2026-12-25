const VALID_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Resize and compress a base64 image data URL so it fits safely inside
 * Firestore's media document limit (strictly <= 90,000 chars, matching
 * the 100,000-char security rule bound with comfortable headroom).
 */
export async function compressImageDataUrlToLimit(
  dataUrl: string,
  maxChars = 90000,
  initialMaxDim = 280
): Promise<string | null> {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:image/')) return null;

  // Already compact and in a permitted raster format
  if (trimmed.length <= maxChars && VALID_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image for compression'));
      img.src = src;
    });

  let img: HTMLImageElement;
  try {
    img = await loadImage(trimmed);
  } catch {
    return null;
  }

  const srcW = Math.max(1, img.naturalWidth || img.width || 1);
  const srcH = Math.max(1, img.naturalHeight || img.height || 1);
  const dims = [initialMaxDim, 220, 180, 140];
  const qualities = [0.78, 0.64, 0.5, 0.38];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  for (const maxDim of dims) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    // White background so transparent PNG logos look clean when saved as JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of qualities) {
      try {
        const out = canvas.toDataURL('image/jpeg', quality);
        if (out.length <= maxChars && VALID_DATA_URL_RE.test(out)) {
          return out;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

/**
 * Lightweight deterministic hash string for change-detection so we only
 * re-upload compressed images to Firestore when their content changes.
 */
export function quickDataUrlSignature(dataUrl: string): string {
  const len = dataUrl.length;
  const head = dataUrl.slice(0, 48);
  const mid = dataUrl.slice(Math.floor(len / 2), Math.floor(len / 2) + 32);
  const tail = dataUrl.slice(-48);
  return `${len}:${head}:${mid}:${tail}`;
}
