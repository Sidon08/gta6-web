import type { Vec2 } from '../core/contracts/types.js';
import type { HudStateSnapshot, MinimapMarker } from '../core/contracts/ui.js';
import {
  drawGpsRoute,
  drawMarkerGlyph,
  drawPoliceCones,
  drawViceCityTerrainAndRoads,
} from './map-geometry.js';

/**
 * Rotatable 2D Canvas2D HUD Minimap (wide Rockstar-style rectangular radar):
 * Displays Vice City geography, dynamic A* GPS path, live police vision cones,
 * LKP search zone, and edge-clamped waypoint/mission indicators.
 */
export class MinimapRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly widthCss = 240;
  private readonly heightCss = 182;
  private readonly viewRadiusMeters = 195;

  public constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.canvas.width = Math.round(this.widthCss * dpr);
    this.canvas.height = Math.round(this.heightCss * dpr);
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx && dpr !== 1) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public render(snapshot: HudStateSnapshot, waypoint: Vec2 | null): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const cx = this.widthCss * 0.5;
    const cy = this.heightCss * 0.52;
    const scale = (this.widthCss * 0.5) / this.viewRadiusMeters;
    const px = snapshot.playerPosition.x;
    const pz = snapshot.playerPosition.z;
    const yaw = snapshot.cameraYawRad;

    ctx.save();
    ctx.clearRect(0, 0, this.widthCss, this.heightCss);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.rotate(-yaw);
    ctx.translate(-px, -pz);

    drawViceCityTerrainAndRoads(ctx);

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
      ctx.fillStyle = 'rgba(254, 180, 123, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(254, 180, 123, 0.65)';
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

    this.drawEdgeClampedMarkers(ctx, snapshot, waypoint, cx, cy, scale);

    // Player chevron
    const relHeading = snapshot.playerHeadingRad - yaw;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(relHeading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ff7e5f';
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

    // North compass indicator clamped near rim
    const northAngle = -yaw - Math.PI * 0.5;
    const rx = this.widthCss * 0.5 - 12;
    const ry = this.heightCss * 0.5 - 12;
    const nx = cx + Math.cos(northAngle) * rx;
    const ny = this.heightCss * 0.5 + Math.sin(northAngle) * ry;
    ctx.fillStyle = '#0a0d14';
    ctx.beginPath();
    ctx.arc(nx, ny, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#feb47b';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#feb47b';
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
    cx: number,
    cy: number,
    scale: number
  ): void {
    const cosY = Math.cos(-snapshot.cameraYawRad);
    const sinY = Math.sin(-snapshot.cameraYawRad);
    const maxX = this.widthCss * 0.5 - 9;
    const maxY = this.heightCss * 0.5 - 9;

    const checkPoint = (wx: number, wz: number, color: string): void => {
      const dx = (wx - snapshot.playerPosition.x) * scale;
      const dz = (wz - snapshot.playerPosition.z) * scale;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      if (Math.abs(rx) <= maxX && Math.abs(rz) <= maxY) return;
      const factor = Math.max(Math.abs(rx) / maxX, Math.abs(rz) / maxY, 1e-4);
      const ex = cx + rx / factor;
      const ey = cy + rz / factor;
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
        checkPoint(m.position.x, m.position.z, '#ff7e5f');
      } else if (m.type === 'mission') {
        checkPoint(m.position.x, m.position.z, '#fbbf24');
      }
    }
    if (waypoint) {
      checkPoint(waypoint.x, waypoint.y, '#ff7e5f');
    }
  }
}
