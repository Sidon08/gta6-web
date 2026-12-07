import type { Vec2 } from '../core/contracts/types.js';
import type { HudStateSnapshot, MinimapMarker } from '../core/contracts/ui.js';
import { WORLD_BOUNDS } from '../core/contracts/world.js';
import {
  drawGpsRoute,
  drawMarkerGlyph,
  drawPoliceCones,
  drawViceCityTerrainAndRoads,
} from './map-geometry.js';

export interface PauseMapHandlers {
  onSetWaypoint(worldPos: Vec2 | null): void;
}

/**
 * Interactive full-world Pause Map (1536m x 1536m Vice City / Ocean Beach):
 * - Zoom & pan with mouse wheel / drag
 * - Left-click places GPS waypoint ({ x: worldX, y: worldZ })
 * - Right-click clears GPS waypoint
 */
export class PauseMapRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly handlers: PauseMapHandlers;

  private zoom = 1.0;
  private panX = 0;
  private panZ = 0;
  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private panStartX = 0;
  private panStartZ = 0;

  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;

  public constructor(canvas: HTMLCanvasElement, handlers: PauseMapHandlers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.handlers = handlers;

    this.onWheelBound = (e) => this.handleWheel(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onContextMenuBound = (e) => {
      e.preventDefault();
      this.handlers.onSetWaypoint(null);
    };

    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.addEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.addEventListener('pointerup', this.onPointerUpBound);
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
  }

  public resetView(): void {
    this.zoom = 1.0;
    this.panX = 0;
    this.panZ = 0;
  }

  public render(snapshot: HudStateSnapshot | null, waypoint: Vec2 | null): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const width = this.canvas.clientWidth || 840;
    const height = this.canvas.clientHeight || 460;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#060a18';
    ctx.fillRect(0, 0, width, height);

    const baseScale = Math.min(width, height) / WORLD_BOUNDS.SIZE_METERS;
    const scale = baseScale * this.zoom;

    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(scale, scale);
    ctx.translate(-this.panX, -this.panZ);

    drawViceCityTerrainAndRoads(ctx);

    // District labels
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.font = `bold ${Math.round(28 / Math.max(0.7, this.zoom * 0.6))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('DOWNTOWN VICE', -430, -40);
    ctx.fillText('CAUSEWAY', -40, 45);
    ctx.fillText('VICE STRIP', 180, -180);
    ctx.fillText('OCEAN BEACH', 315, 240);
    ctx.fillStyle = 'rgba(0, 240, 255, 0.35)';
    ctx.fillText('ATLANTIC OCEAN', 540, 20);

    if (snapshot) {
      drawPoliceCones(ctx, snapshot.policeCones);
      drawGpsRoute(ctx, snapshot.gpsRoute, waypoint, snapshot.playerPosition, 4 / scale);

      for (const marker of snapshot.minimapMarkers) {
        if (marker.type === 'player') continue;
        drawMarkerGlyph(ctx, marker, scale);
      }

      // Player marker
      ctx.save();
      ctx.translate(snapshot.playerPosition.x, snapshot.playerPosition.z);
      ctx.rotate(snapshot.playerHeadingRad);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      ctx.moveTo(0, -10 / scale);
      ctx.lineTo(7 / scale, 8 / scale);
      ctx.lineTo(-7 / scale, 8 / scale);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (waypoint) {
      const wpMarker: MinimapMarker = {
        id: 'pause_waypoint',
        type: 'waypoint',
        position: { x: waypoint.x, y: 0, z: waypoint.y },
        headingRad: 0,
      };
      drawMarkerGlyph(ctx, wpMarker, scale);
    }

    ctx.restore();
    ctx.restore();
  }

  public dispose(): void {
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
  }

  private screenToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || 840;
    const height = rect.height || 460;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;

    const baseScale = Math.min(width, height) / WORLD_BOUNDS.SIZE_METERS;
    const scale = baseScale * this.zoom;

    const worldX = (sx - width * 0.5) / scale + this.panX;
    const worldZ = (sy - height * 0.5) / scale + this.panZ;

    const half = WORLD_BOUNDS.HALF_SIZE_METERS;
    return {
      x: Math.min(half, Math.max(-half, worldX)),
      y: Math.min(half, Math.max(-half, worldZ)),
    };
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    this.zoom = Math.min(4.5, Math.max(0.75, this.zoom * factor));
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.isDragging = true;
    this.dragMoved = false;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.panStartX = this.panX;
    this.panStartZ = this.panZ;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isDragging) return;
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (Math.hypot(dx, dy) > 5) {
      this.dragMoved = true;
    }
    if (!this.dragMoved) return;

    const width = this.canvas.clientWidth || 840;
    const height = this.canvas.clientHeight || 460;
    const baseScale = Math.min(width, height) / WORLD_BOUNDS.SIZE_METERS;
    const scale = baseScale * this.zoom;

    const half = WORLD_BOUNDS.HALF_SIZE_METERS;
    this.panX = Math.min(half, Math.max(-half, this.panStartX - dx / scale));
    this.panZ = Math.min(half, Math.max(-half, this.panStartZ - dy / scale));
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button !== 0 || !this.isDragging) return;
    this.isDragging = false;
    if (!this.dragMoved) {
      const worldPos = this.screenToWorld(e.clientX, e.clientY);
      this.handlers.onSetWaypoint(worldPos);
    }
  }
}
