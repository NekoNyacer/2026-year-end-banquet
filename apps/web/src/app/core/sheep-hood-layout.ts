import type { PhotoTransform, Size } from './photo';
import type { PhotoFace, PhotoPoint } from './photo-faces';
import type { PhotoFrameClearance, PhotoRect } from './photo-frame-clearance';
import { estimateHeadProfile, type HeadProfileRow } from './photo-head-coverage';

export interface FittedHead {
  face: PhotoFace;
  cos: number;
  sin: number;
  profile: readonly HeadProfileRow[];
  opening: readonly PhotoPoint[];
}

export interface SheepEar extends PhotoPoint {
  side: -1 | 1;
  width: number;
  height: number;
}

export function fitHead(face: PhotoFace): FittedHead {
  const head = { face, cos: Math.cos(face.angle), sin: Math.sin(face.angle) };
  return {
    ...head,
    profile: face.head?.profile ?? estimateHeadProfile(face),
    opening: (face.head?.opening ?? face.outline).map((point) => toLocal(head, point)),
  };
}

function toLocal({ face, cos, sin }: Pick<FittedHead, 'face' | 'cos' | 'sin'>, point: PhotoPoint): PhotoPoint {
  const x = point.x - face.x;
  const y = point.y - face.y;
  return { x: x * cos + y * sin, y: y * cos - x * sin };
}

function toPhoto({ face, cos, sin }: FittedHead, { x, y }: PhotoPoint): PhotoPoint {
  return { x: face.x + x * cos - y * sin, y: face.y + x * sin + y * cos };
}

function spanAt(profile: readonly HeadProfileRow[], y: number): HeadProfileRow | undefined {
  if (y < profile[0].y || y > profile[profile.length - 1].y) return undefined;
  const upper = profile.findIndex((row) => row.y >= y);
  const next = profile[upper];
  if (upper === 0) return next;
  const prev = profile[upper - 1];
  const fraction = (y - prev.y) / (next.y - prev.y);
  return { y, left: prev.left + fraction * (next.left - prev.left), right: prev.right + fraction * (next.right - prev.right) };
}

function contains(outline: readonly PhotoPoint[], { x, y }: PhotoPoint): boolean {
  let inside = false;
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length];
    if ((a.y > y) !== (b.y > y) && x < a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

export function fitEars(
  head: FittedHead,
  heads: readonly FittedHead[],
  transform: PhotoTransform,
  output: Size,
  clearance: PhotoFrameClearance | undefined,
  mirrored: boolean,
): SheepEar[] {
  const { face } = head;
  const neighbours = heads.filter((other) => other !== head).map((other) => {
    const dx = other.face.x - face.x;
    const dy = other.face.y - face.y;
    const distance = Math.hypot(dx, dy);
    return { other, x: dx / distance, y: dy / distance, limit: distance / 2 - Math.min(face.width, other.face.width) * 0.045 };
  });

  const fits = (ear: SheepEar): boolean => {
    // Keep the pink part of the ear outside the opening cut from the fleece.
    if ([0, -0.22, 0.22].some((dy) => contains(head.opening, {
      x: ear.x - ear.side * ear.width * 0.26,
      y: ear.y + ear.height * dy,
    }))) return false;

    const photoCorners = [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].map((y) => toPhoto(head, {
      x: ear.x + x * ear.width, y: ear.y + y * ear.height,
    })));
    if (neighbours.some(({ other, x, y, limit }) => {
      if (photoCorners.some((p) => (p.x - face.x) * x + (p.y - face.y) * y > limit)) return true;
      return [...photoCorners, toPhoto(head, ear)].some((point) => {
        const local = toLocal(other, point);
        const span = spanAt(other.profile, local.y);
        return !!span && local.x >= span.left && local.x <= span.right;
      });
    })) return false;

    const corners = photoCorners.map(({ x, y }) => {
      const placedX = transform.x + x * transform.scale;
      return { x: mirrored ? output.w - placedX : placedX, y: transform.y + y * transform.scale };
    });
    const margin = output.w * 0.004;
    const rect: PhotoRect = {
      left: Math.min(...corners.map((p) => p.x)) - margin,
      top: Math.min(...corners.map((p) => p.y)) - margin,
      right: Math.max(...corners.map((p) => p.x)) + margin,
      bottom: Math.max(...corners.map((p) => p.y)) + margin,
    };
    return rect.left >= 0 && rect.top >= 0 && rect.right <= output.w && rect.bottom <= output.h
      && (!clearance || clearance.isClear(rect, output));
  };

  let leftFallback: SheepEar | undefined;
  let rightFallback: SheepEar | undefined;
  for (const rise of [0, 0.15, 0.30, 0.45, 0.60]) {
    const y = -face.height * (0.35 + rise);
    const span = spanAt(head.profile, y);
    if (!span) continue;
    const left = earAtEdge(-1, span.left, y, face, fits);
    const right = earAtEdge(1, span.right, y, face, fits);
    if (left && right) return [left, right];
    leftFallback ??= left;
    rightFallback ??= right;
  }
  return [leftFallback, rightFallback].filter((ear) => ear !== undefined);
}

function earAtEdge(
  side: SheepEar['side'], edge: number, y: number, face: PhotoFace, fits: (ear: SheepEar) => boolean,
): SheepEar | undefined {
  for (const scale of [1, 0.8, 0.62, 0.46]) {
    const width = face.width * 0.39 * scale;
    const height = face.height * 0.20 * scale;
    for (const inset of [0, 0.10, 0.20, 0.30, 0.40, 0.50, 0.60]) {
      const x = edge + side * (width * 0.12 - face.width * inset);
      if (x * side < face.width * 0.29) break;
      const ear = { x, y, width, height, side };
      if (fits(ear)) return ear;
    }
  }
  return undefined;
}
