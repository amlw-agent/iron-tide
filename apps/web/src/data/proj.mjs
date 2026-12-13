// The map projection, shared by the web app, the data builders and the iOS asset script.
// Miller cylindrical: x depends only on longitude, so the map is exactly one world wide and tiles seamlessly
// east-west. The seam sits in the Bering Strait, at the only gap in the land (between Chukotka at 169.7W
// and Alaska at 168.1W), so no coastline is cut and the Pacific wraps like a globe.
import { geoProjection } from "d3-geo";

const raw = (lambda, phi) => [lambda, 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * phi))];
raw.invert = (x, y) => [x, 2.5 * (Math.atan(Math.exp(0.8 * y)) - Math.PI / 4)];

export const W = 2000;
export const SEAM_LON = -169;       // the meridian at the left and right edge of the map
export const LAT_TOP = 82, LAT_BOTTOM = -57, MARGIN = 12;
const scale = W / (2 * Math.PI);
const my = (lat) => raw(0, (lat * Math.PI) / 180)[1];
export const H = Math.round((my(LAT_TOP) - my(LAT_BOTTOM)) * scale + 2 * MARGIN);
export const projectionConfig = { kind: "miller", rotate: [-(SEAM_LON + 180), 0], w: W, h: H, scale, translate: [W / 2, MARGIN + my(LAT_TOP) * scale] };

/** d3 projection from the saved config (projection.json), so every consumer builds the identical one. */
export function makeProjection(cfg = projectionConfig) {
  return geoProjection(raw).rotate(cfg.rotate).scale(cfg.scale).translate(cfg.translate).precision(0.2);
}
