import type { PoliceVisionCone } from '../core/contracts/ai.js';
import type { Vec2, Vec3 } from '../core/contracts/types.js';
import type { MinimapMarker, MinimapMarkerType } from '../core/contracts/ui.js';
import { WORLD_BOUNDS } from '../core/contracts/world.js';

const ROAD_X_LINES: readonly number[] = [-560, -380, -220, 140, 240];
const ROAD_Z_LINES: readonly number[] = [-540, -360, -180, 0, 180, 360, 540];
const BRIDGE_Z_SPANS: readonly number[] = [-180, 0, 220];

const MARKER_COLORS: Record<MinimapMarkerType, string> = {
  player: '#ffffff',
  other_protagonist: '#ffb84d',
  personal_vehicle: '#00f0ff',
  police_unit: '#ff2e63',
  police_helicopter: '#4da6ff',
  safehouse: '#5dffb0',
  club: '#ff6ec7',
  mission: '#ffe66d',
  waypoint: '#ff2e93',
};

/**
 * Draws Vice City landmass, ocean, sandy beach, canal, bridges, road grid, and interiors
 * in world space (where 1 unit = 1 meter, X in [-768, 768], Z in [-768, 768]).
 */
export function drawViceCityTerrainAndRoads(ctx: CanvasRenderingContext2D): void {
  const half = WORLD_BOUNDS.HALF_SIZE_METERS;
  const shoreX = WORLD_BOUNDS.OCEAN_SHORELINE_X;

  // Base city landmass
  ctx.fillStyle = '#151829';
  ctx.fillRect(-half, -half, WORLD_BOUNDS.SIZE_METERS, WORLD_BOUNDS.SIZE_METERS);

  // Downtown darker urban blocks
  ctx.fillStyle = '#1b1f36';
  ctx.fillRect(-half, -half, half - 140, WORLD_BOUNDS.SIZE_METERS);

  // Vice Strip pastel/neon district
  ctx.fillStyle = '#1c1733';
  ctx.fillRect(60, -half, 232, WORLD_BOUNDS.SIZE_METERS);

  // Ocean Beach sand strip
  ctx.fillStyle = '#4a3d31';
  ctx.fillRect(292, -half, shoreX - 292, WORLD_BOUNDS.SIZE_METERS);

  // Atlantic Ocean
  ctx.fillStyle = '#082740';
  ctx.fillRect(shoreX, -half, half - shoreX, WORLD_BOUNDS.SIZE_METERS);

  // Shoreline foam accent
  ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(shoreX, -half);
  ctx.lineTo(shoreX, half);
  ctx.stroke();

  // Canal / Bay separating Downtown and Vice Strip
  ctx.fillStyle = '#09233a';
  ctx.fillRect(-140, -half, 200, WORLD_BOUNDS.SIZE_METERS);

  // Cross-streets (East-West)
  ctx.fillStyle = '#2c324c';
  for (const z of ROAD_Z_LINES) {
    // Downtown segment
    ctx.fillRect(-half, z - 8, half - 140, 16);
    // Vice Strip segment
    ctx.fillRect(60, z - 8, 225, 16);
  }

  // North-South avenues
  for (const x of ROAD_X_LINES) {
    const width = x === 240 ? 20 : 14;
    ctx.fillRect(x - width / 2, -half, width, WORLD_BOUNDS.SIZE_METERS);
  }

  // Ocean Drive neon center divider
  ctx.strokeStyle = 'rgba(255, 46, 147, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(240, -half);
  ctx.lineTo(240, half);
  ctx.stroke();

  // Causeway Bridges across the canal
  for (const bz of BRIDGE_Z_SPANS) {
    ctx.fillStyle = '#3c4364';
    ctx.fillRect(-148, bz - 11, 216, 22);
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-148, bz - 11, 216, 22);
  }

  // Seamless interior footprints (Safehouse & Club Malibu)
  ctx.fillStyle = 'rgba(93, 255, 176, 0.28)';
  ctx.strokeStyle = '#5dffb0';
  ctx.lineWidth = 1.5;
  ctx.fillRect(202, -74, 26, 28);
  ctx.strokeRect(202, -74, 26, 28);

  ctx.fillStyle = 'rgba(255, 110, 199, 0.28)';
  ctx.strokeStyle = '#ff6ec7';
  ctx.fillRect(202, 96, 28, 30);
  ctx.strokeRect(202, 96, 28, 30);
}

export function drawGpsRoute(
  ctx: CanvasRenderingContext2D,
  route: readonly Vec3[],
  waypoint: Vec2 | null,
  playerPosition: Vec3,
  lineWidth: number
): void {
  if (route.length >= 2) {
    ctx.save();
    ctx.strokeStyle = '#ff2e93';
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#ff2e93';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    const first = route[0]!;
    ctx.moveTo(first.x, first.z);
    for (let i = 1; i < route.length; i++) {
      const pt = route[i]!;
      ctx.lineTo(pt.x, pt.z);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (waypoint) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 46, 147, 0.65)';
    ctx.lineWidth = Math.max(1.5, lineWidth * 0.7);
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(playerPosition.x, playerPosition.z);
    ctx.lineTo(waypoint.x, waypoint.y);
    ctx.stroke();
    ctx.restore();
  }
}

export function drawPoliceCones(
  ctx: CanvasRenderingContext2D,
  cones: readonly PoliceVisionCone[]
): void {
  for (const cone of cones) {
    const yaw = Math.atan2(cone.forward.z, cone.forward.x);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cone.origin.x, cone.origin.z);
    ctx.arc(
      cone.origin.x,
      cone.origin.z,
      cone.rangeMeters,
      yaw - cone.halfAngleRad,
      yaw + cone.halfAngleRad
    );
    ctx.closePath();
    ctx.fillStyle = cone.hasLineOfSightToPlayer
      ? 'rgba(255, 46, 99, 0.36)'
      : 'rgba(0, 175, 255, 0.22)';
    ctx.fill();
    ctx.strokeStyle = cone.hasLineOfSightToPlayer
      ? 'rgba(255, 46, 99, 0.8)'
      : 'rgba(0, 210, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}

export function drawMarkerGlyph(
  ctx: CanvasRenderingContext2D,
  marker: MinimapMarker,
  scale: number
): void {
  const color = MARKER_COLORS[marker.type];
  const r = 4.5 / scale;
  ctx.save();
  ctx.translate(marker.position.x, marker.position.z);

  if (marker.type === 'police_helicopter') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / scale;
    ctx.beginPath();
    ctx.moveTo(-r * 1.4, -r * 1.4);
    ctx.lineTo(r * 1.4, r * 1.4);
    ctx.moveTo(r * 1.4, -r * 1.4);
    ctx.lineTo(-r * 1.4, r * 1.4);
    ctx.stroke();
  } else if (marker.type === 'waypoint') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6 / scale;
    ctx.stroke();
  } else if (marker.type === 'mission') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#180c2e';
    ctx.lineWidth = 1.4 / scale;
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#070b1a';
    ctx.lineWidth = 1.2 / scale;
    ctx.stroke();
  }

  ctx.restore();
}
