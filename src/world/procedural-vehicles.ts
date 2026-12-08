/**
 * Procedural-First 3D Mesh Factories for Vehicles (Sports, Muscle, Police, Helicopter),
 * Weapons (all 8 WeaponId variants), and Articulated Characters (Lucia, Jason, Pedestrians, Police).
 */

import * as THREE from 'three';
import type {
  IProceduralAssetFactory,
  ProtagonistId,
  VehicleClass,
  VehicleDamageState,
  VehiclePartId,
  WeaponId,
} from '../core/contracts/index.js';
import { mergeSimpleBufferGeometries } from './procedural-buildings.js';
import { createSeededRng } from './procedural-textures.js';

export type CharacterArchetype = ProtagonistId | 'pedestrian' | 'police_officer';

const VEHICLE_BODY_COLORS: Record<VehicleClass, number> = {
  supercar: 0xff1e78,
  muscle: 0xff7700,
  sports_classic: 0x00d9e8,
  sedan: 0xd8dfe6,
  suv: 0x2a323b,
  police_cruiser: 0x11161f,
  police_interceptor: 0x0e1420,
  helicopter: 0x1a2639,
};

/** Builds a beveled ExtrudeGeometry side-profile body shell oriented with +Z forward. */
function createExtrudedBodyShell(
  vehicleClass: VehicleClass,
  bodyWidth: number,
  bodyHeight: number,
  bodyLen: number
): THREE.BufferGeometry {
  const halfL = bodyLen * 0.47;
  const baseH = 0.28;
  const beltH = baseH + bodyHeight * 0.72;
  const noseH =
    vehicleClass === 'supercar' || vehicleClass === 'sports_classic' ? beltH - 0.14 : beltH - 0.04;
  const tailH = vehicleClass === 'suv' ? beltH + 0.48 : beltH + 0.04;
  const roofH =
    vehicleClass === 'suv'
      ? beltH + 0.58
      : vehicleClass === 'supercar'
        ? beltH + 0.36
        : beltH + 0.46;

  // Profile drawn in (z_forward, y_up) — after rotateY(-PI/2), X becomes +Z forward
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, baseH);
  shape.lineTo(halfL, baseH);
  shape.lineTo(halfL, noseH);
  shape.lineTo(halfL * 0.46, beltH);
  shape.lineTo(halfL * 0.14, roofH);
  shape.lineTo(-halfL * 0.48, roofH);
  shape.lineTo(-halfL * 0.88, tailH);
  shape.lineTo(-halfL, beltH * 0.92);
  shape.closePath();

  const depth = bodyWidth * 0.84;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.055,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a detailed procedural Three.js vehicle mesh with beveled ExtrudeGeometry body, 5-spoke wheels, headlights/taillights, and detachable parts. */
export function createProceduralVehicleMesh(
  vehicleClass: VehicleClass,
  seed = 1
): THREE.Group {
  const rng = createSeededRng(seed);
  const group = new THREE.Group();
  group.name = `vehicle_${vehicleClass}_${seed}`;

  if (vehicleClass === 'helicopter') {
    return buildHelicopterMesh(group);
  }

  const isPolice = vehicleClass === 'police_cruiser' || vehicleClass === 'police_interceptor';
  const isSuv = vehicleClass === 'suv';
  const isMuscle = vehicleClass === 'muscle';
  const isSupercar = vehicleClass === 'supercar' || vehicleClass === 'sports_classic';

  const bodyLen = isSuv ? 4.8 : isMuscle ? 4.65 : 4.45;
  const bodyWidth = isSupercar ? 2.02 : 1.92;
  const bodyHeight = isSuv ? 0.88 : isSupercar ? 0.58 : 0.7;

  const paintPalette = [0xff1e78, 0x00e5ff, 0xffaa00, 0x8a2be2, 0xf2f4f8, 0x20d68c];
  const color = isPolice
    ? VEHICLE_BODY_COLORS[vehicleClass]
    : (paintPalette[Math.floor(rng() * paintPalette.length)] ?? VEHICLE_BODY_COLORS[vehicleClass]);

  const paintMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.24,
    metalness: 0.42,
    emissive: new THREE.Color(color).multiplyScalar(0.12),
  });
  group.userData.paintMaterial = paintMat;

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x181a1e,
    roughness: 0.65,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x152536,
    roughness: 0.08,
    metalness: 0.9,
    transparent: true,
    opacity: 0.78,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6eef6,
    roughness: 0.14,
    metalness: 0.94,
  });

  // Beveled ExtrudeGeometry aerodynamic chassis shell
  const bodyShell = new THREE.Mesh(
    createExtrudedBodyShell(vehicleClass, bodyWidth, bodyHeight, bodyLen),
    paintMat
  );
  bodyShell.name = 'body_shell';
  bodyShell.castShadow = true;
  bodyShell.receiveShadow = true;
  group.add(bodyShell);

  // Subtle Vice City neon underglow strip on sports/supercars
  if (isSupercar || isMuscle) {
    const underglow = new THREE.Mesh(
      new THREE.BoxGeometry(bodyWidth * 0.72, 0.03, bodyLen * 0.66),
      new THREE.MeshBasicMaterial({
        color: isSupercar ? 0x00f0ff : 0xff2e97,
        transparent: true,
        opacity: 0.55,
      })
    );
    underglow.position.set(0, 0.22, 0);
    group.add(underglow);
  }

  // Tapered front hood (detachable 'hood')
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.84, bodyHeight * 0.16, bodyLen * 0.32),
    paintMat
  );
  hood.name = 'hood';
  hood.position.set(0, 0.64 + bodyHeight * 0.42, bodyLen * 0.28);
  hood.rotation.x = 0.08;
  hood.castShadow = true;
  group.add(hood);

  // Rear deck / trunk (detachable 'trunk')
  const trunk = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.84, bodyHeight * 0.16, bodyLen * 0.22),
    paintMat
  );
  trunk.name = 'trunk';
  trunk.position.set(0, 0.64 + bodyHeight * 0.42, -bodyLen * 0.34);
  trunk.rotation.x = -0.05;
  group.add(trunk);

  // Left & Right front doors (detachable 'door_fl', 'door_fr')
  const doorColor = isPolice
    ? new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.24, metalness: 0.35 })
    : paintMat;
  const doorFl = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, bodyHeight * 0.72, bodyLen * 0.36),
    doorColor
  );
  doorFl.name = 'door_fl';
  doorFl.position.set(-bodyWidth * 0.48, 0.64, 0.02);
  group.add(doorFl);

  const doorFr = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, bodyHeight * 0.72, bodyLen * 0.36),
    doorColor
  );
  doorFr.name = 'door_fr';
  doorFr.position.set(bodyWidth * 0.48, 0.64, 0.02);
  group.add(doorFr);

  // Merged wheel arches + side mirrors + rear wing pylons
  const trimParts: THREE.BufferGeometry[] = [];
  for (const ax of [-bodyWidth * 0.48, bodyWidth * 0.48]) {
    for (const az of [bodyLen * 0.32, -bodyLen * 0.32]) {
      const arch = new THREE.BoxGeometry(0.14, 0.24, 0.86);
      arch.translate(ax, 0.6, az);
      trimParts.push(arch);
    }
    const mirror = new THREE.BoxGeometry(0.14, 0.08, 0.12);
    mirror.translate(ax * 1.08, 0.76 + bodyHeight * 0.45, bodyLen * 0.12);
    trimParts.push(mirror);
  }
  if (isSupercar) {
    for (const px of [-bodyWidth * 0.28, bodyWidth * 0.28]) {
      const pylon = new THREE.BoxGeometry(0.06, 0.22, 0.16);
      pylon.translate(px, 0.66 + bodyHeight * 0.5 + 0.1, -bodyLen * 0.44);
      trimParts.push(pylon);
    }
  }
  const mergedTrim = new THREE.Mesh(mergeSimpleBufferGeometries(trimParts), trimMat);
  for (const g of trimParts) g.dispose();
  group.add(mergedTrim);

  // Sloped cabin glass + windshield ('windshield')
  const cabinLen = isSuv ? bodyLen * 0.54 : bodyLen * 0.4;
  const cabinHeight = isSuv ? 0.56 : 0.4;
  const cabinY = 0.66 + bodyHeight * 0.45 + cabinHeight * 0.36;

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.82, cabinHeight, cabinLen * 0.72),
    glassMat
  );
  cabin.position.set(0, cabinY, -0.22);
  group.add(cabin);

  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.78, cabinHeight * 1.12, 0.08),
    glassMat
  );
  windshield.name = 'windshield';
  windshield.position.set(0, cabinY - 0.02, -0.22 + cabinLen * 0.42);
  windshield.rotation.x = -0.62;
  group.add(windshield);

  // Muscle blower / Rear window louvers / Supercar rear wing
  if (isMuscle) {
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.2, 0.65), chromeMat);
    scoop.position.set(0, 0.64 + bodyHeight * 0.52 + 0.08, bodyLen * 0.26);
    group.add(scoop);

    const louver = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth * 0.72, 0.06, 0.68), trimMat);
    louver.position.set(0, cabinY + 0.12, -bodyLen * 0.28);
    louver.rotation.x = 0.32;
    group.add(louver);
  } else if (isSupercar) {
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth * 0.94, 0.07, 0.34), paintMat);
    spoiler.position.set(0, 0.66 + bodyHeight * 0.5 + 0.22, -bodyLen * 0.45);
    group.add(spoiler);
  }

  // Front & rear detachable bumpers ('bumper_front', 'bumper_rear') + merged dual chrome exhausts
  const bumperGeo = new THREE.BoxGeometry(bodyWidth + 0.06, 0.22, 0.22);
  const frontBumper = new THREE.Mesh(bumperGeo, trimMat);
  frontBumper.name = 'bumper_front';
  frontBumper.position.set(0, 0.4, bodyLen * 0.5);
  group.add(frontBumper);

  const rearBumper = new THREE.Mesh(bumperGeo, trimMat);
  rearBumper.name = 'bumper_rear';
  rearBumper.position.set(0, 0.4, -bodyLen * 0.5);
  group.add(rearBumper);

  const exhaustParts: THREE.BufferGeometry[] = [];
  for (const ex of [-bodyWidth * 0.26, bodyWidth * 0.26]) {
    const pipe = new THREE.CylinderGeometry(0.055, 0.055, 0.18, 8);
    pipe.rotateX(Math.PI * 0.5);
    pipe.translate(ex, 0.32, -bodyLen * 0.52);
    exhaustParts.push(pipe);
  }
  const exhaustMesh = new THREE.Mesh(mergeSimpleBufferGeometries(exhaustParts), chromeMat);
  for (const g of exhaustParts) g.dispose();
  group.add(exhaustMesh);

  // Separate left/right headlights ('headlight_l', 'headlight_r') + full-width taillight bar ('taillights')
  const hlLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.14, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.5 })
  );
  hlLeft.name = 'headlight_l';
  hlLeft.position.set(-bodyWidth * 0.33, 0.64, bodyLen * 0.49);
  group.add(hlLeft);

  const hlRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.14, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.5 })
  );
  hlRight.name = 'headlight_r';
  hlRight.position.set(bodyWidth * 0.33, 0.64, bodyLen * 0.49);
  group.add(hlRight);

  const taillights = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.86, 0.12, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xff1122, emissive: 0xff1122, emissiveIntensity: 1.8 })
  );
  taillights.name = 'taillights';
  taillights.position.set(0, 0.66, -bodyLen * 0.49);
  group.add(taillights);

  // Police roof lightbar (Red / Blue)
  if (isPolice) {
    const barY = cabinY + cabinHeight * 0.56;
    const redPod = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.14, 0.24),
      new THREE.MeshStandardMaterial({ color: 0xff1133, emissive: 0xff1133, emissiveIntensity: 2.8 })
    );
    redPod.name = 'siren_red';
    redPod.position.set(-0.32, barY, -0.15);
    group.add(redPod);

    const bluePod = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.14, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x0088ff, emissive: 0x0088ff, emissiveIntensity: 2.8 })
    );
    bluePod.name = 'siren_blue';
    bluePod.position.set(0.32, barY, -0.15);
    group.add(bluePod);
  }

  // 4 Distinct 5-Spoke Alloy Wheel Groups (wheel_0..wheel_3) for runtime spin animation
  const wheelRadius = isSuv ? 0.42 : 0.36;
  const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.28, 14);
  wheelGeo.rotateZ(Math.PI * 0.5);

  const rimParts: THREE.BufferGeometry[] = [];
  const hubGeo = new THREE.CylinderGeometry(wheelRadius * 0.56, wheelRadius * 0.56, 0.29, 10);
  hubGeo.rotateZ(Math.PI * 0.5);
  rimParts.push(hubGeo);
  for (let s = 0; s < 5; s++) {
    const ang = (s / 5) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.32, wheelRadius * 0.92, 0.055);
    spoke.rotateX(ang);
    rimParts.push(spoke);
  }
  const alloyGeo = mergeSimpleBufferGeometries(rimParts);
  for (const g of rimParts) g.dispose();

  const wheelOffsets: readonly [number, number][] = [
    [-bodyWidth * 0.48, bodyLen * 0.32],
    [bodyWidth * 0.48, bodyLen * 0.32],
    [-bodyWidth * 0.48, -bodyLen * 0.32],
    [bodyWidth * 0.48, -bodyLen * 0.32],
  ];
  for (let i = 0; i < wheelOffsets.length; i++) {
    const offset = wheelOffsets[i];
    if (!offset) continue;
    const [wx, wz] = offset;
    const wheelGroup = new THREE.Group();
    wheelGroup.name = `wheel_${i}`;
    wheelGroup.position.set(wx, wheelRadius, wz);

    const tire = new THREE.Mesh(wheelGeo, trimMat);
    tire.castShadow = true;
    wheelGroup.add(tire);

    const rim = new THREE.Mesh(alloyGeo, chromeMat);
    wheelGroup.add(rim);

    group.add(wheelGroup);
  }

  return group;
}

function buildHelicopterMesh(group: THREE.Group): THREE.Group {
  const bodyMat = new THREE.MeshStandardMaterial({
    color: VEHICLE_BODY_COLORS.helicopter,
    roughness: 0.28,
    metalness: 0.5,
    emissive: new THREE.Color(VEHICLE_BODY_COLORS.helicopter).multiplyScalar(0.14),
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1a3852,
    roughness: 0.1,
    metalness: 0.9,
    transparent: true,
    opacity: 0.75,
  });

  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.8, 5.2), bodyMat);
  fuselage.position.y = 1.6;
  group.add(fuselage);

  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), glassMat);
  cockpit.position.set(0, 1.5, 2.2);
  group.add(cockpit);

  const tailBoom = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 5.2), bodyMat);
  tailBoom.position.set(0, 1.8, -4.8);
  group.add(tailBoom);

  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.5 });

  // Main overhead rotor group
  const rotorMain = new THREE.Group();
  rotorMain.name = 'rotor_main';
  rotorMain.position.set(0, 2.9, 0);
  const bladeA = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.06, 0.35), rotorMat);
  const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.06, 10.5), rotorMat);
  rotorMain.add(bladeA, bladeB);
  group.add(rotorMain);

  // Tail rotor group
  const rotorTail = new THREE.Group();
  rotorTail.name = 'rotor_tail';
  rotorTail.position.set(0.32, 1.85, -7.2);
  const tailBladeA = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.8, 0.16), rotorMat);
  const tailBladeB = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 1.8), rotorMat);
  rotorTail.add(tailBladeA, tailBladeB);
  group.add(rotorTail);

  const spotlight = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef8ff, emissiveIntensity: 3.0 })
  );
  spotlight.position.set(0, 0.7, 2.5);
  group.add(spotlight);

  // Semi-transparent aerial searchlight beam cone
  const coneGeo = new THREE.ConeGeometry(4.2, 22, 16, 1, true);
  coneGeo.translate(0, -11, 0);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const searchlightCone = new THREE.Mesh(coneGeo, coneMat);
  searchlightCone.name = 'searchlight_cone';
  searchlightCone.position.set(0, 0.65, 2.5);
  group.add(searchlightCone);

  return group;
}

/** Builds a procedural 3D weapon mesh for any of the 8 WeaponId slots. */
export function createProceduralWeaponMesh(weaponId: WeaponId): THREE.Group {
  const group = new THREE.Group();
  group.name = `weapon_${weaponId}`;

  if (weaponId === 'unarmed') {
    return group;
  }

  const gunmetal = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.35, metalness: 0.85 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.75, metalness: 0.15 });

  switch (weaponId) {
    case 'pistol_vice9': {
      const slide = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.22), gunmetal);
      slide.position.set(0, 0.06, 0.04);
      group.add(slide);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.05), polymer);
      grip.position.set(0, 0, -0.04);
      grip.rotation.x = 0.2;
      group.add(grip);
      break;
    }
    case 'smg_mp5': {
      const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.38), gunmetal);
      receiver.position.set(0, 0.06, 0.05);
      group.add(receiver);
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.045), polymer);
      mag.position.set(0, -0.04, 0.08);
      mag.rotation.x = -0.15;
      group.add(mag);
      break;
    }
    case 'shotgun_pump': {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.65, 8), gunmetal);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(0, 0.07, 0.2);
      group.add(barrel);
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.08, 0.34), polymer);
      stock.position.set(0, 0.04, -0.14);
      group.add(stock);
      break;
    }
    case 'rifle_carbine':
    case 'sniper_bolt': {
      const len = weaponId === 'sniper_bolt' ? 0.92 : 0.62;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.08, len), gunmetal);
      body.position.set(0, 0.06, 0.14);
      group.add(body);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, len * 0.6, 8), gunmetal);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(0, 0.07, 0.14 + len * 0.6);
      group.add(barrel);
      if (weaponId === 'sniper_bolt') {
        const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 8), polymer);
        scope.rotation.x = Math.PI * 0.5;
        scope.position.set(0, 0.13, 0.1);
        group.add(scope);
      }
      break;
    }
    case 'bat_neon': {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.02, 0.85, 8), polymer);
      shaft.position.y = 0.42;
      group.add(shaft);
      const neonTip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.034, 0.42, 8),
        new THREE.MeshStandardMaterial({ color: 0xff2e97, emissive: 0xff2e97, emissiveIntensity: 2.5 })
      );
      neonTip.position.y = 0.64;
      group.add(neonTip);
      break;
    }
    case 'grenade_frag': {
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x3b4d36, roughness: 0.6, metalness: 0.3 })
      );
      group.add(body);
      break;
    }
  }

  return group;
}

/** Builds an articulated smooth-capsule Vice City character mesh (Lucia, Jason, Pedestrians, Police). */
export function createProceduralCharacterMesh(
  archetype: CharacterArchetype,
  seed = 1
): THREE.Group {
  const rng = createSeededRng(seed);
  const group = new THREE.Group();
  group.name = `character_${archetype}_${seed}`;

  const shirtColors = [0xff4f9a, 0x00d9e8, 0xf7f9fc, 0xffb347, 0x7b68ee, 0x2de09c];
  const shirtHex =
    archetype === 'lucia'
      ? 0xff2e97
      : archetype === 'jason'
        ? 0x1ad1e6
        : archetype === 'police_officer'
          ? 0x1b2b44
          : (shirtColors[Math.floor(rng() * shirtColors.length)] ?? 0xffffff);

  const pantsHex =
    archetype === 'police_officer'
      ? 0x111926
      : archetype === 'lucia'
        ? 0x26344d
        : 0x334054;
  const skinHex = archetype === 'lucia' ? 0xd99b78 : archetype === 'jason' ? 0xe5b293 : 0xd69a76;

  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtHex,
    roughness: 0.58,
    emissive: new THREE.Color(shirtHex).multiplyScalar(0.08),
  });
  const jacketMat = new THREE.MeshStandardMaterial({
    color: archetype === 'jason' ? 0x1d2636 : archetype === 'lucia' ? 0x291a2e : 0x242a34,
    roughness: 0.66,
  });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.78 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: 0.55 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.62 });
  const hairMat = new THREE.MeshStandardMaterial({
    color: archetype === 'lucia' ? 0x231614 : 0x3b2a1e,
    roughness: 0.78,
  });

  // Smooth Capsule Legs pivoted at hip (y = 0.82)
  const legSpecs: readonly [string, number][] = [
    ['leg_l', -0.11],
    ['leg_r', 0.11],
  ];
  for (const [legName, lx] of legSpecs) {
    const legPivot = new THREE.Group();
    legPivot.name = legName;
    legPivot.position.set(lx, 0.82, 0);

    const legMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.52, 4, 8), pantsMat);
    legMesh.position.y = -0.36;
    legMesh.castShadow = true;
    legPivot.add(legMesh);

    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.1, 4, 8), shoeMat);
    shoe.rotation.x = Math.PI * 0.5;
    shoe.position.set(0, -0.76, 0.04);
    legPivot.add(shoe);

    group.add(legPivot);
  }

  // Smooth Capsule Torso + Jacket Collar Accent
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.3, 4, 10), shirtMat);
  torso.scale.set(1.08, 1.0, 0.72);
  torso.position.set(0, 1.1, 0);
  torso.castShadow = true;
  group.add(torso);

  if (archetype === 'jason' || archetype === 'lucia') {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 6, 12), jacketMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.set(0, 1.36, 0);
    group.add(collar);
  }

  // Smooth Capsule Arms pivoted at shoulder (y = 1.34) + weapon_mount on arm_r
  const armSpecs: readonly [string, number][] = [
    ['arm_l', -0.26],
    ['arm_r', 0.26],
  ];
  for (const [armName, ax] of armSpecs) {
    const armPivot = new THREE.Group();
    armPivot.name = armName;
    armPivot.position.set(ax, 1.34, 0);

    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.1, 4, 8), shirtMat);
    sleeve.position.y = -0.1;
    armPivot.add(sleeve);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.28, 4, 8), skinMat);
    forearm.position.y = -0.32;
    forearm.castShadow = true;
    armPivot.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), skinMat);
    hand.position.y = -0.5;
    armPivot.add(hand);

    if (armName === 'arm_r') {
      const weaponMount = new THREE.Group();
      weaponMount.name = 'weapon_mount';
      weaponMount.position.set(0, -0.5, 0.08);
      armPivot.add(weaponMount);
    }

    group.add(armPivot);
  }

  // Smooth Head & sculpted hair / ponytail / police cap + Vice City aviator sunglasses
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.142, 12, 10), skinMat);
  head.position.set(0, 1.54, 0);
  head.castShadow = true;
  group.add(head);

  if (archetype === 'police_officer') {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.1, 10), shirtMat);
    cap.position.set(0, 1.65, 0);
    group.add(cap);
  } else {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.152, 12, 10), hairMat);
    hair.position.set(0, 1.58, -0.02);
    group.add(hair);

    if (archetype === 'lucia') {
      const ponytail = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.18, 4, 8), hairMat);
      ponytail.position.set(0, 1.48, -0.16);
      ponytail.rotation.x = 0.45;
      group.add(ponytail);
    }

    const glasses = new THREE.Mesh(
      new THREE.BoxGeometry(0.21, 0.05, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.12, metalness: 0.9 })
    );
    glasses.position.set(0, 1.55, 0.12);
    group.add(glasses);
  }

  return group;
}

const WEAPON_PROTOTYPE_CACHE = new Map<WeaponId, THREE.Group>();

/** Attaches a procedural 3D weapon mesh to a character's `weapon_mount` node (or clears when unarmed). */
export function attachWeaponToCharacter(charMesh: THREE.Object3D, weaponId: WeaponId): void {
  const mount = charMesh.getObjectByName('weapon_mount');
  if (!mount) return;
  if (mount.userData.equippedWeaponId === weaponId) return;

  mount.clear();
  mount.userData.equippedWeaponId = weaponId;
  if (weaponId === 'unarmed') return;

  let proto = WEAPON_PROTOTYPE_CACHE.get(weaponId);
  if (!proto) {
    proto = createProceduralWeaponMesh(weaponId);
    WEAPON_PROTOTYPE_CACHE.set(weaponId, proto);
  }
  const clone = proto.clone();
  clone.rotation.x = Math.PI * 0.35;
  mount.add(clone);
}

/**
 * Smoothly swings articulated character arms & legs proportional to ground speedMs
 * and resets cleanly to an idle stance when speedMs < 0.1.
 */
export function animateCharacterMesh(
  mesh: THREE.Object3D,
  speedMs: number,
  timeSec: number
): void {
  const armL = mesh.getObjectByName('arm_l');
  const armR = mesh.getObjectByName('arm_r');
  const legL = mesh.getObjectByName('leg_l');
  const legR = mesh.getObjectByName('leg_r');

  if (speedMs < 0.1) {
    if (armL) armL.rotation.x = 0;
    if (armR) armR.rotation.x = 0;
    if (legL) legL.rotation.x = 0;
    if (legR) legR.rotation.x = 0;
    return;
  }

  const freq = Math.min(13.0, 5.5 + speedMs * 1.15);
  const amp = Math.min(0.75, 0.18 + speedMs * 0.11);
  const swing = Math.sin(timeSec * freq) * amp;

  if (legL) legL.rotation.x = swing;
  if (legR) legR.rotation.x = -swing;
  if (armL) armL.rotation.x = -swing * 0.85;
  if (armR) armR.rotation.x = swing * 0.85;
}

const DETACHABLE_PART_NAMES: readonly VehiclePartId[] = [
  'hood',
  'trunk',
  'bumper_front',
  'bumper_rear',
  'door_fl',
  'door_fr',
  'windshield',
];

/**
 * Updates detachable vehicle panels, broken headlight states, and braking taillight glow
 * with zero allocations.
 */
export function applyVehicleDamageVisuals(
  mesh: THREE.Object3D,
  damage: VehicleDamageState,
  isBraking: boolean
): void {
  for (const partName of DETACHABLE_PART_NAMES) {
    const part = mesh.getObjectByName(partName);
    if (part) {
      part.visible = !damage.detachedParts.includes(partName);
    }
  }

  const hlLeft = mesh.getObjectByName('headlight_l');
  if (hlLeft instanceof THREE.Mesh && hlLeft.material instanceof THREE.MeshStandardMaterial) {
    hlLeft.material.emissiveIntensity = damage.headlightLeftBroken ? 0.05 : 2.5;
  }

  const hlRight = mesh.getObjectByName('headlight_r');
  if (hlRight instanceof THREE.Mesh && hlRight.material instanceof THREE.MeshStandardMaterial) {
    hlRight.material.emissiveIntensity = damage.headlightRightBroken ? 0.05 : 2.5;
  }

  const taillights = mesh.getObjectByName('taillights');
  if (
    taillights instanceof THREE.Mesh &&
    taillights.material instanceof THREE.MeshStandardMaterial
  ) {
    taillights.material.emissiveIntensity = isBraking ? 4.2 : 1.6;
  }
}

/** Resprays a procedural vehicle's metallic body paint color in-place (used by Pay'n'Spray). */
export function setVehiclePaintColor(mesh: THREE.Object3D, hexColor: number): void {
  const userPaint = mesh.userData.paintMaterial;
  if (userPaint instanceof THREE.MeshStandardMaterial) {
    userPaint.color.setHex(hexColor);
    userPaint.emissive.setHex(hexColor).multiplyScalar(0.12);
    return;
  }

  const paintPartNames = new Set(['body_shell', 'hood', 'trunk', 'door_fl', 'door_fr']);
  mesh.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh &&
      paintPartNames.has(obj.name) &&
      obj.material instanceof THREE.MeshStandardMaterial
    ) {
      obj.material.color.setHex(hexColor);
      obj.material.emissive.setHex(hexColor).multiplyScalar(0.12);
    }
  });
}

export class ProceduralVehicleFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly vehicleClass: VehicleClass;

  constructor(factoryId: string, vehicleClass: VehicleClass) {
    this.factoryId = factoryId;
    this.vehicleClass = vehicleClass;
  }

  createProcedural(seed: number): THREE.Group {
    return createProceduralVehicleMesh(this.vehicleClass, seed);
  }
}

export class ProceduralWeaponFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly weaponId: WeaponId;

  constructor(factoryId: string, weaponId: WeaponId) {
    this.factoryId = factoryId;
    this.weaponId = weaponId;
  }

  createProcedural(_seed: number): THREE.Group {
    return createProceduralWeaponMesh(this.weaponId);
  }
}

export class ProceduralCharacterFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly archetype: CharacterArchetype;

  constructor(factoryId: string, archetype: CharacterArchetype) {
    this.factoryId = factoryId;
    this.archetype = archetype;
  }

  createProcedural(seed: number): THREE.Group {
    return createProceduralCharacterMesh(this.archetype, seed);
  }
}
