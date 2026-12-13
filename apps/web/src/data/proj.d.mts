import type { GeoProjection } from "d3-geo";
export const W: number, H: number, SEAM_LON: number;
export interface ProjectionConfig { kind: string; rotate: [number, number]; w: number; h: number; scale: number; translate: [number, number] }
export const projectionConfig: ProjectionConfig;
export function makeProjection(cfg?: ProjectionConfig): GeoProjection;
