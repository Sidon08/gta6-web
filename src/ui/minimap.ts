import type { Vec2 } from '../core/contracts/types.js';
import type { HudStateSnapshot, MinimapMarker } from '../core/contracts/ui.js';
import {
  drawGpsRoute,
  drawMarkerGlyph,
  drawPoliceCones,
  drawViceCityTerrainAndRoads,
} from './map-geometry.js';

/**
 * Rotatable 2D Canvas2D HUD Minimap:
 * Displays Vice City geography, dynamic A* GPS path, live police vision cones,
 * LKP search zone, and edge-clamped waypoint/mission indicators.
 */
export class MinimapRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly sizeCss = 220;
  private readonly viewRadiusMeters = 190;

  public constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.canvas.width = Math.round(this.sizeCss * dpr);
    this.canvas.height = Math.round(this.sizeCss * dpr);
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx && dpr !== 1) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public render(snapshot: HudStateSnapshot, waypoint: Vec2 | null): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const half = this.sizeCss * 0.5;
    const scale = half / this.viewRadiusMeters;
    const px = snapshot.playerPosition.x;
    const pz = snapshot.playerPosition.z;
    const yaw = snapshot.cameraYawRad;

    ctx.save();
    ctx.clearRect(0, 0, this.sizeCss, this.sizeCss);

    // Clip to rounded radar viewport
    ctx.beginPath();
    ctx.roundRect(0, 0, this.sizeCss, this.sizeCss, 10);
    ctx.clip();

    // Rotate world around center so camera forward points UP (-Y on canvas)
    ctx.save();
    ctx.translate(half, half);
    ctx.scale(scale, scale);
    ctx.rotate(-yaw);
    ctx.translate(-px, -pz);

    drawViceCityTerrainAndRoads(ctx);

    // LKP search circle during wanted search phase
    if (snapshot.wantedLevel > 0 && snapshot.wantedSearching) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        snapshot.lastKnownPosition.x,
        snapshot.lastKnownPosition.z,
        85 * (1 - snapshot.wantedCooldownProgress * 0.5),
        0,
        Math.PI * 2
      );
      ctx.fillStyle = 'rgba(255, 184, 77, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 184, 77, 0.65)';
      ctx.lineWidth = 2 / scale;
      ctx.stroke();
      ctx.restore();
    }

    drawPoliceCones(ctx, snapshot.policeCones);
    drawGpsRoute(ctx, snapshot.gpsRoute, waypoint, snapshot.playerPosition, 3.6 / scale);

    for (const marker of snapshot.minimapMarkers) {
      if (marker.type === 'player') continue;
      drawMarkerGlyph(ctx, marker, scale);
    }

    // Also render locally placed waypoint if not already in minimapMarkers
    if (waypoint && !snapshot.minimapMarkers.some((m) => m.type === 'waypoint')) {
      const syntheticWaypoint: MinimapMarker = {
        id: 'local_waypoint',
        type: 'waypoint',
        position: { x: waypoint.x, y: 0, z: waypoint.y },
        headingRad: 0,
      };
      drawMarkerGlyph(ctx, syntheticWaypoint, scale);
    }

    ctx.restore();

    // Edge-clamp important markers (waypoint / mission) onto radar perimeter
    this.drawEdgeClampedMarkers(ctx, snapshot, waypoint, half, scale);

    // Player chevron in radar center (rotated relative to camera)
    const relHeading = snapshot.playerHeadingRad - yaw;
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(relHeading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ff2e93';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // North compass indicator on rim
    const northAngle = -yaw - Math.PI * 0.5;
    const rimR = half - 11;
    const nx = half + Math.cos(northAngle) * rimR;
    const ny = half + Math.sin(northAngle) * rimR;
    ctx.fillStyle = '#070b1a';
    ctx.beginPath();
    ctx.arc(nx, ny, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#00f0ff';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5);

    ctx.restore();
  }

  private drawEdgeClampedMarkers(
    ctx: CanvasRenderingContext2D,
    snapshot: HudStateSnapshot,
    waypoint: Vec2 | null,
    half: number,
    scale: number
  ): void {
    const cosY = Math.cos(-snapshot.cameraYawRad);
    const sinY = Math.sin(-snapshot.cameraYawRad);
    const maxRim = half - 10;

    const checkPoint = (wx: number, wz: number, color: string): void => {
      const dx = (wx - snapshot.playerPosition.x) * scale;
      const dz = (wz - snapshot.playerPosition.z) * scale;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      const dist = Math.hypot(rx, rz);
      if (dist <= maxRim) return;
      const ex = half + (rx / dist) * maxRim;
      const ey = half + (rz / dist) * maxRim;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    };

    for (const m of snapshot.minimapMarkers) {
      if (m.type === 'waypoint') {
        checkPoint(m.position.x, m.position.z, '#ff2e93');
      } else if (m.type === 'mission') {
        checkPoint(m.position.x, m.position.z, '#ffe66d');
      }
    }
    if (waypoint) {
      checkPoint(waypoint.x, waypoint.y, '#ff2e93');
    }
  }
}
