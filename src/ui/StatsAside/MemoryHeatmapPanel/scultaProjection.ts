export type ViewPoint = {
  x: number;
  y: number;
  depth: number;
};

/** Minimum camera-space depth kept before projection. */
export const NEAR_PLANE = 0.1;

export type ProjectionMode = 'perspective' | 'orthographic';

/**
 * Focal scale that fits the scene bounding sphere in the available viewport.
 * Depends only on world radius, camera distance and viewport size (not orbit).
 */
export function computeFitFocal(
  radius: number,
  cameraDistance: number,
  availW: number,
  availH: number,
  mode: ProjectionMode,
): number {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 1e-6;
  const rawDistance =
    Number.isFinite(cameraDistance) && cameraDistance > 0
      ? cameraDistance
      : safeRadius * 2;
  const safeDistance = Math.max(rawDistance, safeRadius * (1 + 1e-6));
  const safeW = Number.isFinite(availW) && availW > 0 ? availW : 1e-6;
  const safeH = Number.isFinite(availH) && availH > 0 ? availH : 1e-6;
  const half = Math.min(safeW, safeH) / 2;
  if (mode === 'orthographic') {
    return (half * safeDistance) / safeRadius;
  }
  const tangent = Math.sqrt(
    Math.max(0, safeDistance * safeDistance - safeRadius * safeRadius),
  );
  return (half * tangent) / safeRadius;
}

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
