// Shared plan of the playable junction. Coordinates are metres, with the institute to the north (-Z).
export const CURB_SPEED = 20;
export const ROAD_HALF_WIDTH = 6.5;
export const OUTER_SIDEWALK_WIDTH = 1.55;
export const SIGN = Object.freeze({ x: 4.78, z: -2.65, width: 1.52, depth: 0.32, height: 1.55 });
// The two compact cars face along the brick path, just beyond the stone row.
export const COURSE_CARS = Object.freeze([
  { x: -2.0, z: -5.65, width: 1.52, depth: 3.50, color: '#548599' },
  { x: 2.05, z: -5.95, width: 1.52, depth: 3.50, color: '#c36849' },
]);

// Sight line from the avenue runs between the two centre bollards at x=0 and x=1.
const avenueX = 0.5;
const bendZ = 20.4;
const radius = 12.5;
const bendX = avenueX + radius;
const outerRadius = radius + ROAD_HALF_WIDTH;
export const ARC_LENGTH = Math.PI * radius / 2;

// s follows the avenue from the tree-lined approach, around the bend, then east.
export function roadPose(s) {
  const a = Math.min(Math.PI / 2, Math.max(0, s / radius));
  const tx = Math.sin(a);
  const tz = -Math.cos(a);
  const nx = tz;
  const nz = -tx;
  const extension = s < 0 ? s : Math.max(0, s - ARC_LENGTH);
  return {
    x: bendX + radius * nx + extension * tx,
    z: bendZ + radius * nz + extension * tz,
    tx, tz, nx, nz,
  };
}

export function curbZAt(x) {
  const dx = Math.min(0, x - bendX);
  return bendZ - Math.sqrt(Math.max(0, outerRadius ** 2 - dx ** 2));
}

// The outside curb is a quarter-circle joined to two straight arms.
// Distance is positive on the raised bank and measured perpendicular to the curb.
export function outerCurbDistance(x, z) {
  return Math.hypot(Math.max(0, bendX - x), Math.max(0, bendZ - z)) - outerRadius;
}

// The pedestrian crossing is on the exit of the bend, separate from the riding line.
const crossing = roadPose(ARC_LENGTH * 0.85);

export function crossingPoint(lateral, along) {
  return {
    x: crossing.x + lateral * crossing.tx + (ROAD_HALF_WIDTH - along) * crossing.nx,
    z: crossing.z + lateral * crossing.tz + (ROAD_HALF_WIDTH - along) * crossing.nz,
  };
}

export const START = Object.freeze({ x: avenueX, z: 28.5, heading: 0 });

export function trailCenterAt(z) {
  return 5.22 + 0.15 * Math.cos((z - SIGN.z) * 0.55);
}

// These limits already include clearance for the rider at the planted edges.
export function leftEdgeAt() { return -3.54; }
export function rightEdgeAt(z) { return trailCenterAt(z) + 0.98; }

function rideableRightEdgeAt(z) {
  // The gravel keeps its original width. In front of the notice, the grass now
  // opens up to the remaining north and east shrubs, with room for handlebars.
  if (z < -1.78) return rightEdgeAt(z);
  return 8.18 + Math.min(0.42, Math.max(0, z));
}

export function groundHeightAt(x, z) {
  if (z <= -15.4) return 0.09;
  return z >= -9 && outerCurbDistance(x, z) >= 0 ? 0.24 : 0;
}

export function driveableAt(x, z) {
  if (z > 41 || z < -19.6 || x < -27 || x > 33) return false;
  if (z >= -9) {
    const distance = outerCurbDistance(x, z);
    if (distance < -2 * ROAD_HALF_WIDTH) return false;
    if (distance <= OUTER_SIDEWALK_WIDTH) return true;
    return x >= leftEdgeAt(z) && x <= rideableRightEdgeAt(z);
  }

  // The inner road and entrance apron also admit U-turns. Leave space for parked vehicles.
  if (z < -13 && z > -15.2 && [-19.4, -14.5, 13.5, 18.4].some(carX => Math.abs(x - carX) < 2.5)) return false;
  if (z < -15.4 && (x < -8.2 || x > 8.2)) return false;
  return true;
}
