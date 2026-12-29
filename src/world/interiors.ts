/**
 * Seamless Zero-Loading Interiors on Vice Strip / Ocean Drive:
 * 1. Ocean View Safehouse (Hotel suite with save bed, wardrobe, portal onto Ocean Drive)
 * 2. Club Malibu (Neon lounge, pulsing dancefloor, DJ booth, transparent storefront)
 * 3. Ammu-Vice & Pay'n'Spray (Weapon shop rack + neon garage repair bay)
 */

import * as THREE from 'three';
import type {
  AABB,
  EntityId,
  IEventBus,
  InteriorDescriptor,
  InteriorId,
  Vec3,
} from '../core/contracts/index.js';
import { createNeonSignMesh, mergeSimpleBufferGeometries } from './procedural-buildings.js';
import { ProceduralMaterialPalette } from './procedural-textures.js';
import { LAND_ELEVATION_Y, SIDEWALK_STEP_Y } from './terrain.js';

const PORTAL_LOAD_RADIUS_METERS = 75;
const FLOOR_Y = LAND_ELEVATION_Y + SIDEWALK_STEP_Y;

interface ManagedInterior {
  descriptor: InteriorDescriptor;
  group: THREE.Group;
  animatedLights: THREE.PointLight[];
  danceFloorMat?: THREE.MeshStandardMaterial;
}

function pointInAABB(p: Vec3, box: AABB): boolean {
  return (
    p.x >= box.min.x &&
    p.x <= box.max.x &&
    p.y >= box.min.y &&
    p.y <= box.max.y &&
    p.z >= box.min.z &&
    p.z <= box.max.z
  );
}

function distanceSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export class SeamlessInteriorManager {
  readonly rootGroup = new THREE.Group();
  private readonly interiors: ManagedInterior[] = [];
  private readonly eventBus: IEventBus | null;
  private readonly playerEntityId: EntityId;
  private elapsedTime = 0;

  constructor(
    palette: ProceduralMaterialPalette,
    eventBus: IEventBus | null = null,
    playerEntityId: EntityId = 1 as EntityId
  ) {
    this.rootGroup.name = 'vice_seamless_interiors';
    this.eventBus = eventBus;
    this.playerEntityId = playerEntityId;

    this.interiors.push(this.buildOceanViewSafehouse(palette));
    this.interiors.push(this.buildClubMalibu(palette));
    this.interiors.push(this.buildAmmuViceShop(palette));

    for (const entry of this.interiors) {
      entry.group.visible = false;
      this.rootGroup.add(entry.group);
    }
  }

  private buildOceanViewSafehouse(palette: ProceduralMaterialPalette): ManagedInterior {
    const id = 'ocean_view_safehouse' as InteriorId;
    const entrancePosition: Vec3 = { x: 245, y: FLOOR_Y, z: 48 };
    const exitPosition: Vec3 = { x: 247, y: FLOOR_Y, z: 48 };
    const bounds: AABB = {
      min: { x: 218, y: FLOOR_Y - 0.5, z: 36 },
      max: { x: 244.5, y: FLOOR_Y + 4.8, z: 60 },
    };

    const group = new THREE.Group();
    group.name = 'interior_ocean_view_safehouse';

    const cx = (bounds.min.x + bounds.max.x) * 0.5;
    const cz = (bounds.min.z + bounds.max.z) * 0.5;
    const w = bounds.max.x - bounds.min.x; // 26.5m
    const d = bounds.max.z - bounds.min.z; // 24m
    const h = 4.6;

    const floorMat = palette.getStandardMaterial('sidewalk_terrazzo', 501);
    const wallMat = palette.getStandardMaterial('art_deco_cream', 502);
    const accentMat = palette.getStandardMaterial('art_deco_pink', 503);

    // Floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), floorMat);
    floor.position.set(cx, FLOOR_Y - 0.1, cz);
    floor.receiveShadow = true;
    group.add(floor);

    // Merged ceiling + Back (-X), North (-Z), South (+Z) walls (1 draw call)
    const ceilingGeo = new THREE.BoxGeometry(w, 0.25, d);
    ceilingGeo.translate(cx, FLOOR_Y + h, cz);
    const backGeo = new THREE.BoxGeometry(0.35, h, d);
    backGeo.translate(bounds.min.x, FLOOR_Y + h * 0.5, cz);
    const northGeo = new THREE.BoxGeometry(w, h, 0.35);
    northGeo.translate(cx, FLOOR_Y + h * 0.5, bounds.min.z);
    const southGeo = new THREE.BoxGeometry(w, h, 0.35);
    southGeo.translate(cx, FLOOR_Y + h * 0.5, bounds.max.z);
    const wallsMesh = new THREE.Mesh(
      mergeSimpleBufferGeometries([ceilingGeo, backGeo, northGeo, southGeo]),
      wallMat
    );
    ceilingGeo.dispose();
    backGeo.dispose();
    northGeo.dispose();
    southGeo.dispose();
    group.add(wallsMesh);

    // Front (+X) split walls leaving wide 5m seamless walk-in portal at Z=48 (merged 1 draw call)
    const portalZ = entrancePosition.z;
    const wingLen = (d - 5) * 0.5;
    const frontLGeo = new THREE.BoxGeometry(0.35, h, wingLen);
    frontLGeo.translate(bounds.max.x, FLOOR_Y + h * 0.5, portalZ - 2.5 - wingLen * 0.5);
    const frontRGeo = new THREE.BoxGeometry(0.35, h, wingLen);
    frontRGeo.translate(bounds.max.x, FLOOR_Y + h * 0.5, portalZ + 2.5 + wingLen * 0.5);
    const frontWalls = new THREE.Mesh(
      mergeSimpleBufferGeometries([frontLGeo, frontRGeo]),
      accentMat
    );
    frontLGeo.dispose();
    frontRGeo.dispose();
    group.add(frontWalls);

    // Save Bed
    const bedFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.55, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x3b261d, roughness: 0.6 })
    );
    bedFrame.position.set(224, FLOOR_Y + 0.28, 42);
    group.add(bedFrame);

    const mattress = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.3, 2.0),
      new THREE.MeshStandardMaterial({ color: 0xf9e6ee, roughness: 0.85 })
    );
    mattress.position.set(224, FLOOR_Y + 0.68, 42);
    group.add(mattress);

    // Wardrobe (Protagonist switch / outfit closet)
    const wardrobe = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 2.4, 2.8),
      new THREE.MeshStandardMaterial({ color: 0x262e3d, roughness: 0.4, metalness: 0.3 })
    );
    wardrobe.position.set(222, FLOOR_Y + 1.2, 54);
    group.add(wardrobe);

    // Lounge table & sofa
    const sofa = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.85, 3.4),
      new THREE.MeshStandardMaterial({ color: 0x00a8a8, roughness: 0.7 })
    );
    sofa.position.set(234, FLOOR_Y + 0.42, 48);
    group.add(sofa);

    // Exterior Portal Neon Sign
    const sign = createNeonSignMesh({
      title: 'OCEAN VIEW',
      subtitle: 'SAFEHOUSE',
      primaryHex: '#ff2e97',
      secondaryHex: '#00f0ff',
      width: 4.8,
      height: 1.5,
    });
    sign.position.set(bounds.max.x + 0.35, FLOOR_Y + 3.8, portalZ);
    sign.rotation.y = Math.PI * 0.5;
    group.add(sign);

    // Warm Art Deco interior cove light
    const warmLight = new THREE.PointLight(0xffb4d6, 1.8, 28);
    warmLight.position.set(cx, FLOOR_Y + 3.8, cz);
    group.add(warmLight);

    return {
      descriptor: {
        id,
        name: 'Ocean View Safehouse',
        type: 'safehouse',
        entrancePosition,
        exitPosition,
        bounds,
        portalNormal: { x: 1, y: 0, z: 0 },
        isLoaded: false,
        isPlayerInside: false,
      },
      group,
      animatedLights: [warmLight],
    };
  }

  private buildClubMalibu(palette: ProceduralMaterialPalette): ManagedInterior {
    const id = 'club_malibu' as InteriorId;
    const entrancePosition: Vec3 = { x: 245, y: FLOOR_Y, z: -96 };
    const exitPosition: Vec3 = { x: 247, y: FLOOR_Y, z: -96 };
    const bounds: AABB = {
      min: { x: 212, y: FLOOR_Y - 0.5, z: -114 },
      max: { x: 244.5, y: FLOOR_Y + 6.4, z: -78 },
    };

    const group = new THREE.Group();
    group.name = 'interior_club_malibu';

    const cx = (bounds.min.x + bounds.max.x) * 0.5;
    const cz = (bounds.min.z + bounds.max.z) * 0.5;
    const w = bounds.max.x - bounds.min.x; // 32.5m
    const d = bounds.max.z - bounds.min.z; // 36m
    const h = 6.2;

    const darkWall = new THREE.MeshStandardMaterial({
      color: 0x120d22,
      roughness: 0.45,
      metalness: 0.3,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x163850,
      roughness: 0.08,
      metalness: 0.9,
      transparent: true,
      opacity: 0.35,
    });

    // Floor & ceiling
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.2, d),
      palette.getStandardMaterial('wet_asphalt', 601)
    );
    floor.position.set(cx, FLOOR_Y - 0.1, cz);
    group.add(floor);

    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), darkWall);
    ceiling.position.set(cx, FLOOR_Y + h, cz);
    group.add(ceiling);

    // Glowing neon dancefloor
    const danceFloorMat = new THREE.MeshStandardMaterial({
      color: 0x1f0c3a,
      emissive: 0xff2e97,
      emissiveIntensity: 1.4,
      roughness: 0.18,
      metalness: 0.4,
    });
    const danceFloor = new THREE.Mesh(new THREE.BoxGeometry(12, 0.08, 14), danceFloorMat);
    danceFloor.position.set(cx - 2, FLOOR_Y + 0.04, cz);
    group.add(danceFloor);

    // Back & side walls
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, h, d), darkWall);
    backWall.position.set(bounds.min.x, FLOOR_Y + h * 0.5, cz);
    group.add(backWall);

    const northWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), darkWall);
    northWall.position.set(cx, FLOOR_Y + h * 0.5, bounds.min.z);
    group.add(northWall);

    const southWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), darkWall);
    southWall.position.set(cx, FLOOR_Y + h * 0.5, bounds.max.z);
    group.add(southWall);

    // Transparent storefront windows flanking 6m seamless entrance portal
    const wingLen = (d - 6) * 0.5;
    const glassL = new THREE.Mesh(new THREE.BoxGeometry(0.18, h - 0.6, wingLen), glassMat);
    glassL.position.set(bounds.max.x, FLOOR_Y + h * 0.5, entrancePosition.z - 3 - wingLen * 0.5);
    group.add(glassL);

    const glassR = new THREE.Mesh(new THREE.BoxGeometry(0.18, h - 0.6, wingLen), glassMat);
    glassR.position.set(bounds.max.x, FLOOR_Y + h * 0.5, entrancePosition.z + 3 + wingLen * 0.5);
    group.add(glassR);

    // DJ Booth & Bar counter
    const djBooth = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.35, 5.2),
      new THREE.MeshStandardMaterial({
        color: 0x090b12,
        emissive: 0x00f0ff,
        emissiveIntensity: 1.2,
      })
    );
    djBooth.position.set(bounds.min.x + 3.2, FLOOR_Y + 0.68, cz);
    group.add(djBooth);

    const barCounter = new THREE.Mesh(
      new THREE.BoxGeometry(10, 1.15, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x261b33, roughness: 0.25, metalness: 0.5 })
    );
    barCounter.position.set(cx + 3, FLOOR_Y + 0.58, bounds.min.z + 4.5);
    group.add(barCounter);

    // Neon Club Malibu marquee facing Vice Strip
    const marquee = createNeonSignMesh({
      title: 'CLUB MALIBU',
      subtitle: 'NEON LOUNGE',
      primaryHex: '#00f0ff',
      secondaryHex: '#ff2e97',
      width: 6.4,
      height: 2.0,
    });
    marquee.position.set(bounds.max.x + 0.4, FLOOR_Y + 4.7, entrancePosition.z);
    marquee.rotation.y = Math.PI * 0.5;
    group.add(marquee);

    const magentaSpot = new THREE.PointLight(0xff2e97, 2.5, 36);
    magentaSpot.position.set(cx - 2, FLOOR_Y + 4.8, cz - 4);
    group.add(magentaSpot);

    const cyanSpot = new THREE.PointLight(0x00f0ff, 2.5, 36);
    cyanSpot.position.set(cx - 2, FLOOR_Y + 4.8, cz + 4);
    group.add(cyanSpot);

    return {
      descriptor: {
        id,
        name: 'Club Malibu',
        type: 'club_lounge',
        entrancePosition,
        exitPosition,
        bounds,
        portalNormal: { x: 1, y: 0, z: 0 },
        isLoaded: false,
        isPlayerInside: false,
      },
      group,
      animatedLights: [magentaSpot, cyanSpot],
      danceFloorMat,
    };
  }

  private buildAmmuViceShop(palette: ProceduralMaterialPalette): ManagedInterior {
    const id = 'ammu_vice_shop' as InteriorId;
    const entrancePosition: Vec3 = { x: 245, y: FLOOR_Y, z: 124 };
    const exitPosition: Vec3 = { x: 247, y: FLOOR_Y, z: 124 };
    const bounds: AABB = {
      min: { x: 214, y: FLOOR_Y - 0.5, z: 108 },
      max: { x: 244.5, y: FLOOR_Y + 5.6, z: 140 },
    };

    const group = new THREE.Group();
    group.name = 'interior_ammu_vice_shop';

    const cx = (bounds.min.x + bounds.max.x) * 0.5;
    const cz = (bounds.min.z + bounds.max.z) * 0.5;
    const w = bounds.max.x - bounds.min.x; // 30.5m
    const d = bounds.max.z - bounds.min.z; // 32m
    const h = 5.4;

    const concreteMat = palette.getStandardMaterial('bridge_concrete', 701);
    const wallMat = palette.getStandardMaterial('art_deco_turquoise', 702);
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x222a34,
      roughness: 0.35,
      metalness: 0.85,
    });

    // Garage + shop floor & roof
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.2, d),
      palette.getStandardMaterial('wet_asphalt', 703)
    );
    floor.position.set(cx, FLOOR_Y - 0.1, cz);
    group.add(floor);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), concreteMat);
    roof.position.set(cx, FLOOR_Y + h, cz);
    group.add(roof);

    // Back & side walls
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, h, d), concreteMat);
    backWall.position.set(bounds.min.x, FLOOR_Y + h * 0.5, cz);
    group.add(backWall);

    const northWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), wallMat);
    northWall.position.set(cx, FLOOR_Y + h * 0.5, bounds.min.z);
    group.add(northWall);

    const southWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), wallMat);
    southWall.position.set(cx, FLOOR_Y + h * 0.5, bounds.max.z);
    group.add(southWall);

    // Wide open drive-in / walk-in storefront portal (8m wide)
    const wingLen = (d - 8) * 0.5;
    const frontL = new THREE.Mesh(new THREE.BoxGeometry(0.4, h, wingLen), wallMat);
    frontL.position.set(bounds.max.x, FLOOR_Y + h * 0.5, entrancePosition.z - 4 - wingLen * 0.5);
    group.add(frontL);

    const frontR = new THREE.Mesh(new THREE.BoxGeometry(0.4, h, wingLen), wallMat);
    frontR.position.set(bounds.max.x, FLOOR_Y + h * 0.5, entrancePosition.z + 4 + wingLen * 0.5);
    group.add(frontR);

    // Glowing Weapon Rack display along north interior wall
    const rackBacking = new THREE.Mesh(
      new THREE.BoxGeometry(10, 2.8, 0.3),
      new THREE.MeshStandardMaterial({
        color: 0x161224,
        emissive: 0xff2e97,
        emissiveIntensity: 0.45,
      })
    );
    rackBacking.position.set(cx - 2, FLOOR_Y + 2.0, bounds.min.z + 1.2);
    group.add(rackBacking);

    const gunMat = new THREE.MeshStandardMaterial({
      color: 0xd0dae6,
      emissive: 0x00f0ff,
      emissiveIntensity: 0.9,
      metalness: 0.9,
      roughness: 0.2,
    });
    for (let i = 0; i < 4; i++) {
      const gunDisplay = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.24, 0.16), gunMat);
      gunDisplay.position.set(cx - 5.5 + i * 2.4, FLOOR_Y + 2.1, bounds.min.z + 1.45);
      group.add(gunDisplay);
    }

    const counter = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.1, 1.4), steelMat);
    counter.position.set(cx - 2, FLOOR_Y + 0.55, bounds.min.z + 4.4);
    group.add(counter);

    // Pay'n'Spray Garage Repair Bay (south half) with neon spray arch
    const sprayArchMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 2.0,
    });
    const liftL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 0.35), sprayArchMat);
    liftL.position.set(cx + 2, FLOOR_Y + 1.8, cz + 6);
    const liftR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 0.35), sprayArchMat);
    liftR.position.set(cx + 2, FLOOR_Y + 1.8, cz + 11.5);
    const liftTop = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 5.8), sprayArchMat);
    liftTop.position.set(cx + 2, FLOOR_Y + 3.6, cz + 8.75);
    group.add(liftL, liftR, liftTop);

    // Storefront neon sign facing Ocean Drive
    const sign = createNeonSignMesh({
      title: 'AMMU-VICE',
      subtitle: "PAY'N'SPRAY",
      primaryHex: '#ffaa00',
      secondaryHex: '#00f0ff',
      width: 6.8,
      height: 2.1,
    });
    sign.position.set(bounds.max.x + 0.4, FLOOR_Y + 4.4, entrancePosition.z);
    sign.rotation.y = Math.PI * 0.5;
    group.add(sign);

    const shopLight = new THREE.PointLight(0xffe0a8, 2.2, 34);
    shopLight.position.set(cx, FLOOR_Y + 4.2, cz);
    group.add(shopLight);

    return {
      descriptor: {
        id,
        name: "Ammu-Vice & Pay'n'Spray",
        type: 'weapon_shop',
        entrancePosition,
        exitPosition,
        bounds,
        portalNormal: { x: 1, y: 0, z: 0 },
        isLoaded: false,
        isPlayerInside: false,
      },
      group,
      animatedLights: [shopLight],
    };
  }

  /** Evaluates proximity portal activation and seamless player entry/exit without loading screens. */
  updateProximity(anchorPosition: Vec3): void {
    const loadRadiusSq = PORTAL_LOAD_RADIUS_METERS * PORTAL_LOAD_RADIUS_METERS;

    for (const entry of this.interiors) {
      const distSq = distanceSq(anchorPosition, entry.descriptor.entrancePosition);
      const isInside = pointInAABB(anchorPosition, entry.descriptor.bounds);
      const shouldLoad = isInside || distSq <= loadRadiusSq;

      const wasInside = entry.descriptor.isPlayerInside;

      if (shouldLoad !== entry.descriptor.isLoaded || isInside !== wasInside) {
        entry.group.visible = shouldLoad;
        entry.descriptor = {
          ...entry.descriptor,
          isLoaded: shouldLoad,
          isPlayerInside: isInside,
        };
      }

      if (!wasInside && isInside) {
        this.eventBus?.emit('interior:entered', {
          interiorId: entry.descriptor.id,
          entityId: this.playerEntityId,
        });
      } else if (wasInside && !isInside) {
        this.eventBus?.emit('interior:exited', {
          interiorId: entry.descriptor.id,
          entityId: this.playerEntityId,
        });
      }
    }
  }

  /** Updates dynamic neon club lighting when loaded. */
  update(frameDt: number): void {
    this.elapsedTime += frameDt;
    for (const entry of this.interiors) {
      if (!entry.descriptor.isLoaded) continue;
      if (entry.danceFloorMat) {
        const beat = 0.5 + 0.5 * Math.sin(this.elapsedTime * 6.5);
        entry.danceFloorMat.emissiveIntensity = 0.9 + beat * 1.1;
        for (let i = 0; i < entry.animatedLights.length; i++) {
          const light = entry.animatedLights[i];
          if (light) {
            light.intensity = 1.6 + 1.4 * Math.sin(this.elapsedTime * 5.0 + i * Math.PI);
          }
        }
      }
    }
  }

  getDescriptors(): readonly InteriorDescriptor[] {
    return this.interiors.map((i) => i.descriptor);
  }

  getActiveInterior(): InteriorDescriptor | null {
    const found = this.interiors.find((i) => i.descriptor.isPlayerInside);
    return found ? found.descriptor : null;
  }

  dispose(): void {
    for (const entry of this.interiors) {
      entry.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    }
    this.rootGroup.clear();
  }
}
