export type ViewPoint = {
  x: number;
  y: number;
  depth: number;
};

/** Minimum camera-space depth kept before projection. */
export const NEAR_PLANE = 0.1;

/**
 * Sutherland-Hodgman clip of a view-space polygon against the camera near plane.
 * Keeps the part of the polygon with depth >= near.
 */
export function clipPolygonNear(points: ViewPoint[], near = NEAR_PLANE): ViewPoint[] {
  if (points.length === 0) return [];
  const out: ViewPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const aInside = a.depth >= near;
    const bInside = b.depth >= near;
    if (aInside) out.push(a);
    if (aInside !== bInside) {
      const t = (near - a.depth) / (b.depth - a.depth);
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        depth: near,
      });
    }
  }
  return out;
}
