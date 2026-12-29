import * as THREE from 'three';
import { VehicleSpec } from './types';

export interface EngineBayRegisterFn {
  (mesh: THREE.Mesh, hasVertexColors?: boolean, isHood?: boolean): void;
}

export interface EngineBayMaterials {
  darkTrimMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  chassisMetalMat: THREE.MeshStandardMaterial;
  engineIronMat: THREE.MeshStandardMaterial;
  aluMat: THREE.MeshStandardMaterial;
  radiatorMat: THREE.MeshStandardMaterial;
  batteryRedMat: THREE.MeshStandardMaterial;
  amberMat: THREE.MeshStandardMaterial;
  brassMat?: THREE.MeshStandardMaterial;
}

export type EngineBayVariant = 'vaz2105' | 'porsche930' | 'fordF150' | 'herbst1934' | 'hypercar';

function bake(geo: THREE.BufferGeometry, ox = 0, oy = 0, oz = 0): THREE.BufferGeometry {
  if (ox !== 0 || oy !== 0 || oz !== 0) geo.translate(ox, oy, oz);
  return geo;
}

function addPart(
  group: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  register: EngineBayRegisterFn,
  disposables: Array<{ dispose: () => void }>,
  castShadow = false,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  group.add(m);
  register(m);
  disposables.push(geo);
  return m;
}

function addTubePath(
  group: THREE.Group,
  pts: Array<[number, number, number]>,
  radius: number,
  mat: THREE.Material,
  register: EngineBayRegisterFn,
  disposables: Array<{ dispose: () => void }>,
  tubularSegs = 12,
  radialSegs = 7,
): void {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
  addPart(group, geo, mat, register, disposables);
}

/**
 * Shared detailed accessories added around front-engine bays:
 * battery, coolant tank, washer fluid bottle, brake booster + master cylinder,
 * fuse box, ignition coil, radiator core + shroud + fan + hoses, alternator + belt,
 * dual strut towers, hood latch, and yellow oil dipstick!
 */
function buildSharedEngineAccessories(
  group: THREE.Group,
  cfg: {
    bayHalfW: number;
    firewallZ: number;
    radZ: number;
    floorY: number;
    topY: number;
    engZ: number;
    engW: number;
    engTopY: number;
    radW: number;
    radH: number;
    radY: number;
    classic?: boolean;
  },
  mats: EngineBayMaterials,
  localMats: {
    hoseMat: THREE.MeshStandardMaterial;
    coolantMat: THREE.MeshStandardMaterial;
    washerMat: THREE.MeshStandardMaterial;
    yellowMat: THREE.MeshStandardMaterial;
    blueMat: THREE.MeshStandardMaterial;
    redWireMat: THREE.MeshStandardMaterial;
    copperMat: THREE.MeshStandardMaterial;
    bayWallMat: THREE.MeshStandardMaterial;
    fuseLidMat: THREE.MeshStandardMaterial;
  },
  register: EngineBayRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): void {
  const { bayHalfW, firewallZ, radZ, floorY, topY, engZ, engW, engTopY, radW, radH, radY, classic } = cfg;
  const bayLen = Math.max(0.5, radZ - firewallZ);

  // 1. Engine bay tub floor, firewall bulkhead, inner fender aprons & front radiator core support
  addPart(group, bake(new THREE.BoxGeometry(bayHalfW * 2, 0.028, bayLen), 0, floorY, (firewallZ + radZ) * 0.5), localMats.bayWallMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(bayHalfW * 2, topY - floorY, 0.04), 0, (floorY + topY) * 0.5, firewallZ), localMats.bayWallMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(bayHalfW * 2 + 0.04, 0.04, 0.075), 0, radY + radH * 0.5 + 0.01, radZ), mats.chassisMetalMat, register, disposables);
  // Hood latch mechanism on core support
  addPart(group, bake(new THREE.BoxGeometry(0.11, 0.045, 0.08), 0, radY + radH * 0.5 + 0.025, radZ - 0.01), mats.chromeMat, register, disposables);

  for (const side of [-1, 1]) {
    addPart(
      group,
      bake(new THREE.BoxGeometry(0.03, (topY - floorY) * 0.85, bayLen * 0.96), side * bayHalfW, floorY + (topY - floorY) * 0.42, (firewallZ + radZ) * 0.5),
      localMats.bayWallMat,
      register,
      disposables,
    );
    // Strut / shock tower domes with 3 top mount studs
    const stX = side * (bayHalfW - 0.09);
    const stZ = engZ + 0.04;
    const stH = Math.min(topY - floorY - 0.04, 0.28);
    if (!classic) {
      addPart(group, bake(new THREE.CylinderGeometry(0.105, 0.145, stH, 12), stX, floorY + stH * 0.5, stZ), localMats.bayWallMat, register, disposables);
      addPart(group, bake(new THREE.CylinderGeometry(0.042, 0.042, 0.022, 10), stX, floorY + stH + 0.008, stZ), mats.darkTrimMat, register, disposables);
      for (let b = 0; b < 3; b++) {
        const ang = (b * Math.PI * 2) / 3;
        addPart(
          group,
          bake(new THREE.CylinderGeometry(0.008, 0.008, 0.022, 6), stX + Math.cos(ang) * 0.068, floorY + stH + 0.01, stZ + Math.sin(ang) * 0.068),
          mats.chromeMat,
          register,
          disposables,
        );
      }
    }
  }

  // 2. Radiator assembly: finned core, top & bottom tanks, pressure cap, cooling fan shroud & blades
  addPart(group, bake(new THREE.BoxGeometry(radW, radH, 0.055), 0, radY, radZ - 0.03), classic ? localMats.copperMat : mats.radiatorMat, register, disposables);
  // Horizontal aluminum cooling fin ribs across radiator core
  for (let fi = -2; fi <= 2; fi++) {
    addPart(group, bake(new THREE.BoxGeometry(radW * 0.94, 0.008, 0.062), 0, radY + fi * (radH * 0.17), radZ - 0.03), mats.aluMat, register, disposables);
  }
  // Top & bottom tanks + brass/chrome radiator cap
  addPart(group, bake(new THREE.BoxGeometry(radW + 0.02, 0.052, 0.08), 0, radY + radH * 0.5 - 0.015, radZ - 0.03), mats.darkTrimMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(radW + 0.02, 0.048, 0.08), 0, radY - radH * 0.5 + 0.015, radZ - 0.03), mats.darkTrimMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.028, 0.03, 0.026, 12), radW * 0.28, radY + radH * 0.5 + 0.02, radZ - 0.03), mats.brassMat ?? mats.chromeMat, register, disposables);

  // Fan shroud ring & multi-blade mechanical cooling fan
  const fanR = Math.min(radH * 0.42, 0.135);
  const shroudGeo = new THREE.TorusGeometry(fanR + 0.012, 0.018, 6, 18);
  shroudGeo.translate(0, radY, radZ - 0.08);
  addPart(group, shroudGeo, mats.darkTrimMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.032, 0.032, 0.04, 10).rotateX(Math.PI / 2), 0, radY, radZ - 0.085), mats.aluMat, register, disposables);
  const bladeCount = classic ? 4 : 6;
  for (let bi = 0; bi < bladeCount; bi++) {
    const bGeo = new THREE.BoxGeometry(0.028, fanR * 0.9, 0.008);
    bGeo.rotateY(0.28);
    bGeo.translate(0, fanR * 0.48, 0);
    bGeo.rotateZ((bi * Math.PI * 2) / bladeCount);
    bGeo.translate(0, radY, radZ - 0.085);
    addPart(group, bGeo, classic ? localMats.yellowMat : mats.darkTrimMat, register, disposables);
  }

  // Upper & lower curved rubber radiator hoses connecting radiator <-> engine!
  addTubePath(
    group,
    [
      [-radW * 0.24, radY + radH * 0.34, radZ - 0.06],
      [-radW * 0.18, engTopY - 0.04, (radZ + engZ) * 0.52],
      [-engW * 0.18, engTopY - 0.06, engZ + 0.18],
    ],
    0.022,
    localMats.hoseMat,
    register,
    disposables,
  );
  addTubePath(
    group,
    [
      [radW * 0.26, radY - radH * 0.3, radZ - 0.06],
      [radW * 0.22, floorY + 0.09, (radZ + engZ) * 0.5],
      [engW * 0.25, floorY + 0.12, engZ + 0.16],
    ],
    0.021,
    localMats.hoseMat,
    register,
    disposables,
  );

  // 3. Alternator, pulleys & drive belt loop at front of engine
  const frontEngZ = radZ - 0.16;
  const altX = -engW * 0.62 - 0.02;
  const altY = engTopY - 0.15;
  addPart(group, bake(new THREE.CylinderGeometry(0.062, 0.062, 0.11, 12).rotateX(Math.PI / 2), altX, altY, frontEngZ - 0.06), mats.aluMat, register, disposables);
  const crankPulleyGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.028, 14);
  crankPulleyGeo.rotateX(Math.PI / 2);
  crankPulleyGeo.translate(0, floorY + 0.11, frontEngZ);
  addPart(group, crankPulleyGeo, mats.chassisMetalMat, register, disposables);
  const wpPulleyGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.024, 12);
  wpPulleyGeo.rotateX(Math.PI / 2);
  wpPulleyGeo.translate(0, radY, frontEngZ);
  addPart(group, wpPulleyGeo, mats.chassisMetalMat, register, disposables);
  const altPulleyGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.022, 10);
  altPulleyGeo.rotateX(Math.PI / 2);
  altPulleyGeo.translate(altX, altY, frontEngZ);
  addPart(group, altPulleyGeo, mats.chromeMat, register, disposables);
  // Rubber serpentine / V-belt loop connecting crank -> water pump -> alternator -> crank
  addTubePath(
    group,
    [
      [0, floorY + 0.045, frontEngZ],
      [0.065, radY, frontEngZ],
      [0, radY + 0.048, frontEngZ],
      [altX - 0.025, altY + 0.028, frontEngZ],
      [altX - 0.025, altY - 0.028, frontEngZ],
      [-0.062, floorY + 0.09, frontEngZ],
      [0, floorY + 0.045, frontEngZ],
    ],
    0.009,
    localMats.hoseMat,
    register,
    disposables,
    20,
    5,
  );

  // 4. Oil dipstick with bright yellow pull-ring
  addTubePath(
    group,
    [
      [engW * 0.48, floorY + 0.08, engZ + 0.06],
      [engW * 0.56, engTopY - 0.05, engZ + 0.08],
    ],
    0.007,
    mats.chromeMat,
    register,
    disposables,
    6,
    5,
  );
  const ringGeo = new THREE.TorusGeometry(0.018, 0.0055, 6, 12);
  ringGeo.translate(engW * 0.56, engTopY - 0.03, engZ + 0.08);
  addPart(group, ringGeo, localMats.yellowMat, register, disposables);

  // 5. 12V Battery (left front corner) with red (+) & black (-) terminal posts + cables
  const batX = Math.min(bayHalfW - 0.12, engW * 0.8 + 0.16);
  const batZ = radZ - 0.28;
  const batY = floorY + 0.09;
  addPart(group, bake(new THREE.BoxGeometry(0.18, 0.165, 0.23), batX, batY, batZ), mats.darkTrimMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(0.185, 0.025, 0.235), batX, batY + 0.082, batZ), mats.batteryRedMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(0.2, 0.012, 0.03), batX, batY + 0.095, batZ), mats.chromeMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.012, 0.012, 0.028, 8), batX - 0.05, batY + 0.105, batZ - 0.06), mats.batteryRedMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.012, 0.012, 0.028, 8), batX + 0.05, batY + 0.105, batZ - 0.06), mats.chassisMetalMat, register, disposables);
  addTubePath(
    group,
    [
      [batX - 0.05, batY + 0.108, batZ - 0.06],
      [batX - 0.14, batY + 0.06, batZ - 0.2],
      [engW * 0.35, floorY + 0.15, engZ],
    ],
    0.008,
    localMats.redWireMat,
    register,
    disposables,
    8,
    5,
  );

  // 6. Translucent coolant expansion reservoir & blue windshield washer fluid bottle
  const coolX = -Math.min(bayHalfW - 0.11, engW * 0.8 + 0.15);
  const coolZ = firewallZ + 0.28;
  addPart(group, bake(new THREE.BoxGeometry(0.14, 0.14, 0.15), coolX, floorY + 0.12, coolZ), localMats.coolantMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.024, 0.024, 0.022, 10), coolX, floorY + 0.2, coolZ), mats.darkTrimMat, register, disposables);
  // Overflow hose from coolant bottle to radiator neck
  addTubePath(
    group,
    [
      [coolX, floorY + 0.19, coolZ + 0.06],
      [coolX + 0.04, radY + radH * 0.32, (coolZ + radZ) * 0.5],
      [-radW * 0.38, radY + radH * 0.45, radZ - 0.04],
    ],
    0.006,
    localMats.hoseMat,
    register,
    disposables,
  );

  if (!classic) {
    // Blue washer fluid tank
    const wZ = Math.min(radZ - 0.2, coolZ + 0.28);
    addPart(group, bake(new THREE.BoxGeometry(0.12, 0.13, 0.14), coolX, floorY + 0.1, wZ), localMats.washerMat, register, disposables);
    addPart(group, bake(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 8), coolX, floorY + 0.175, wZ), localMats.blueMat, register, disposables);
  }

  // 7. Vacuum brake booster drum + master cylinder & fluid cup on driver-side firewall
  const bbX = Math.min(bayHalfW - 0.14, 0.32);
  const bbY = floorY + 0.22;
  const bbZ = firewallZ + 0.075;
  addPart(group, bake(new THREE.CylinderGeometry(0.115, 0.115, 0.078, 16).rotateX(Math.PI / 2), bbX, bbY, bbZ), mats.darkTrimMat, register, disposables);
  addPart(group, bake(new THREE.CylinderGeometry(0.028, 0.028, 0.12, 10).rotateX(Math.PI / 2), bbX, bbY - 0.01, bbZ + 0.095), mats.aluMat, register, disposables);
  addPart(group, bake(new THREE.BoxGeometry(0.055, 0.055, 0.08), bbX, bbY + 0.042, bbZ + 0.09), localMats.coolantMat, register, disposables);

  // 8. Fuse & relay box with colored mini-fuse strip + ignition coil canister
  const fx = batX;
  const fz = Math.max(firewallZ + 0.16, batZ - 0.28);
  if (Math.abs(fz - bbZ) > 0.14 || Math.abs(fx - bbX) > 0.14) {
    addPart(group, bake(new THREE.BoxGeometry(0.13, 0.085, 0.17), fx, floorY + 0.085, fz), localMats.fuseLidMat, register, disposables);
    addPart(group, bake(new THREE.BoxGeometry(0.09, 0.016, 0.028), fx, floorY + 0.132, fz - 0.03), localMats.yellowMat, register, disposables);
    addPart(group, bake(new THREE.BoxGeometry(0.09, 0.016, 0.028), fx, floorY + 0.132, fz + 0.03), localMats.redWireMat, register, disposables);
  }
  addPart(group, bake(new THREE.CylinderGeometry(0.028, 0.028, 0.11, 10), -bbX * 0.72, floorY + 0.16, firewallZ + 0.12), mats.chromeMat, register, disposables);

  // Subtle heater hoses running from firewall to engine block
  for (const dx of [-0.03, 0.03]) {
    addTubePath(
      group,
      [
        [dx - 0.08, floorY + 0.2, firewallZ + 0.02],
        [dx - 0.06, engTopY - 0.08, (firewallZ + engZ) * 0.5],
        [dx, engTopY - 0.09, engZ - 0.12],
      ],
      0.009,
      localMats.hoseMat,
      register,
      disposables,
      8,
      5,
    );
  }
}

/**
 * Builds rich, era-accurate 3D under-hood engine bays for ALL 4 vehicles!
 * Porsche 930 Turbo gets BOTH a detailed front frunk (spare wheel, battery, booster, tanks)
 * AND a rear air-cooled Flat-6 Turbo engine bay (intercooler, big 11-blade fan, turbo piping)!
 */
export function buildEngineBay(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  variant: EngineBayVariant,
  sillY: number,
  mats: EngineBayMaterials,
  register: EngineBayRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): void {
  const hoseMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.9, metalness: 0.06 });
  const coolantMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.35, metalness: 0.04, transparent: true, opacity: 0.85 });
  const washerMat = new THREE.MeshStandardMaterial({ color: 0x60a5fa, roughness: 0.32, metalness: 0.05, transparent: true, opacity: 0.82 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4, metalness: 0.15 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.42, metalness: 0.35 });
  const redWireMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.1 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0xb4693a, roughness: 0.42, metalness: 0.82 });
  const bayWallMat = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.82, metalness: 0.25 });
  const fuseLidMat = new THREE.MeshStandardMaterial({ color: 0x23272f, roughness: 0.65, metalness: 0.18 });
  const valveBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.36, metalness: 0.55 });
  disposables.push(hoseMat, coolantMat, washerMat, yellowMat, blueMat, redWireMat, copperMat, bayWallMat, fuseLidMat, valveBlueMat);

  const localMats = { hoseMat, coolantMat, washerMat, yellowMat, blueMat, redWireMat, copperMat, bayWallMat, fuseLidMat };
  const hl = spec.length * 0.5;

  if (variant === 'vaz2105') {
    const floorY = sillY + 0.12; // 0.0
    const engZ = 1.24;
    const radZ = 1.82;
    const engTopY = 0.38;

    buildSharedEngineAccessories(
      bodyGroup,
      {
        bayHalfW: 0.62,
        firewallZ: 0.72,
        radZ,
        floorY,
        topY: 0.44,
        engZ,
        engW: 0.28,
        engTopY,
        radW: 0.62,
        radH: 0.31,
        radY: 0.2,
      },
      mats,
      localMats,
      register,
      disposables,
    );

    // Classic VAZ-2105 Longitudinal Inline-4 Engine Block & Aluminum Cylinder Head
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.28, 0.24, 0.58), 0, floorY + 0.14, engZ), mats.engineIronMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.24, 0.095, 0.56), 0, floorY + 0.29, engZ), mats.aluMat, register, disposables);
    // Ribbed Valve Cover + oil filler cap
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.21, 0.055, 0.52), 0, engTopY - 0.02, engZ), mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.028, 0.028, 0.026, 10), 0, engTopY + 0.018, engZ + 0.16), mats.darkTrimMat, register, disposables);

    // Iconic round Lada "air-cleaner pan" housing with snorkel tube!
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.155, 0.155, 0.068, 18), 0.16, engTopY + 0.025, engZ - 0.04), blueMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.016, 0.016, 0.022, 8), 0.16, engTopY + 0.062, engZ - 0.04), mats.chromeMat, register, disposables);
    addTubePath(
      bodyGroup,
      [
        [0.16, engTopY + 0.02, engZ + 0.11],
        [0.24, engTopY - 0.02, engZ + 0.26],
        [0.3, 0.31, radZ - 0.08],
      ],
      0.024,
      hoseMat,
      register,
      disposables,
    );

    // 4-into-1 tubular steel exhaust manifold (right side -X) + 4 red spark plug wires (left side +X)
    for (let cy = 0; cy < 4; cy++) {
      const cz = engZ - 0.19 + cy * 0.126;
      addTubePath(
        bodyGroup,
        [
          [-0.12, engTopY - 0.06, cz],
          [-0.22, engTopY - 0.08, cz],
          [-0.22, floorY + 0.05, engZ - 0.12],
        ],
        0.017,
        copperMat,
        register,
        disposables,
        8,
        6,
      );
      addTubePath(
        bodyGroup,
        [
          [0.18, engTopY - 0.09, engZ + 0.16],
          [0.16, engTopY - 0.01, cz],
          [0.08, engTopY + 0.005, cz],
        ],
        0.0055,
        redWireMat,
        register,
        disposables,
        7,
        5,
      );
    }
    // Distributor cap
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.036, 0.038, 0.065, 10), 0.18, engTopY - 0.09, engZ + 0.16), amberMatFallback(mats), register, disposables);
  } else if (variant === 'fordF150') {
    const floorY = sillY + 0.14; // 0.12
    const engZ = 1.66;
    const radZ = 2.26;
    const engTopY = 0.62;

    buildSharedEngineAccessories(
      bodyGroup,
      {
        bayHalfW: 0.78,
        firewallZ: 1.06,
        radZ,
        floorY,
        topY: 0.66,
        engZ,
        engW: 0.48,
        engTopY,
        radW: 0.86,
        radH: 0.42,
        radY: 0.36,
      },
      mats,
      localMats,
      register,
      disposables,
    );

    // Big-block Ford 351 V8: iron block + twin angled blue valve covers + intake manifold
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.46, 0.3, 0.68), 0, floorY + 0.17, engZ), mats.engineIronMat, register, disposables);
    for (const side of [-1, 1]) {
      const vcGeo = new THREE.BoxGeometry(0.16, 0.095, 0.6);
      vcGeo.rotateZ(side * -0.45);
      vcGeo.translate(side * 0.21, floorY + 0.35, engZ);
      addPart(bodyGroup, vcGeo, valveBlueMat, register, disposables);

      // 4 exhaust manifold header pipes per side!
      for (let cy = 0; cy < 4; cy++) {
        const cz = engZ - 0.21 + cy * 0.14;
        addTubePath(
          bodyGroup,
          [
            [side * 0.24, floorY + 0.28, cz],
            [side * 0.34, floorY + 0.22, cz],
            [side * 0.32, floorY + 0.06, engZ - 0.18],
          ],
          0.02,
          copperMat,
          register,
          disposables,
          7,
          6,
        );
      }
    }
    // High-rise intake manifold + big chrome V8 round air cleaner + cold-air snorkel
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.28, 0.1, 0.56), 0, floorY + 0.36, engZ), mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.2, 0.2, 0.088, 20), 0, engTopY - 0.01, engZ), mats.chromeMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.185, 0.185, 0.045, 18), 0, engTopY - 0.01, engZ), mats.darkTrimMat, register, disposables);
    addTubePath(
      bodyGroup,
      [
        [0.14, engTopY - 0.015, engZ + 0.12],
        [0.32, engTopY - 0.04, engZ + 0.28],
        [0.42, 0.48, radZ - 0.08],
      ],
      0.032,
      hoseMat,
      register,
      disposables,
    );
    // Front distributor & dual spark-wire looms
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.042, 0.044, 0.08, 12), 0, floorY + 0.44, engZ + 0.24), mats.batteryRedMat, register, disposables);
    // Strut / shock tower reinforcement cross-brace
    addPart(bodyGroup, bake(new THREE.BoxGeometry(1.38, 0.03, 0.04), 0, 0.54, engZ - 0.34), mats.chassisMetalMat, register, disposables);
  } else if (variant === 'herbst1934') {
    const floorY = 0.06;
    const engZ = 1.06;
    const radZ = 1.72;
    const engTopY = 0.58;
    const brass = mats.brassMat ?? copperMat;

    buildSharedEngineAccessories(
      bodyGroup,
      {
        bayHalfW: 0.32,
        firewallZ: 0.42,
        radZ,
        floorY,
        topY: 0.58,
        engZ,
        engW: 0.26,
        engTopY,
        radW: 0.44,
        radH: 0.44,
        radY: 0.32,
        classic: true,
      },
      mats,
      localMats,
      register,
      disposables,
    );

    // Long sculpted 1934 Straight-8 Engine Block + polished brass/aluminum finned valve cover!
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.24, 0.28, 0.96), 0, floorY + 0.17, engZ), mats.engineIronMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.21, 0.11, 0.92), 0, floorY + 0.36, engZ), mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.18, 0.075, 0.88), 0, engTopY - 0.1, engZ), brass, register, disposables);
    // Oil filler cap on top of valve cover
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.025, 0.025, 0.032, 10), 0, engTopY - 0.05, engZ + 0.32), mats.chromeMat, register, disposables);

    // Twin vintage side-draft carburetors with mesh velocity stacks
    for (const cz of [engZ - 0.18, engZ + 0.18]) {
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.042, 0.042, 0.09, 12).rotateZ(Math.PI / 2), 0.15, engTopY - 0.14, cz), brass, register, disposables);
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.052, 0.032, 0.05, 12).rotateZ(Math.PI / 2), 0.2, engTopY - 0.14, cz), mats.chromeMat, register, disposables);
    }
    // Iconic 8-pipe sweeping vintage exhaust header!
    for (let cy = 0; cy < 6; cy++) {
      const cz = engZ - 0.36 + cy * 0.144;
      addTubePath(
        bodyGroup,
        [
          [-0.12, engTopY - 0.14, cz],
          [-0.22, engTopY - 0.16, cz],
          [-0.22, floorY + 0.06, engZ - 0.35],
        ],
        0.017,
        copperMat,
        register,
        disposables,
        7,
        6,
      );
    }
  } else if (variant === 'porsche930') {
    // ------------------------------------------------------------------
    // A. FRONT "FRUNK" COMPARTMENT (visible whenever the front hood pops!)
    // ------------------------------------------------------------------
    const fFloorY = sillY + 0.14; // -0.08
    const fRearZ = 0.72;
    const fFrontZ = hl - 0.24; // 1.90
    const fLen = fFrontZ - fRearZ;
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.84, 0.03, fLen), 0, fFloorY, (fRearZ + fFrontZ) * 0.5), bayWallMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.84, 0.36, 0.04), 0, fFloorY + 0.18, fRearZ), bayWallMat, register, disposables);
    for (const side of [-1, 1]) {
      addPart(bodyGroup, bake(new THREE.BoxGeometry(0.035, 0.32, fLen * 0.94), side * 0.42, fFloorY + 0.16, (fRearZ + fFrontZ) * 0.5), bayWallMat, register, disposables);
      // Front strut towers + camber plate bolts
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.09, 0.12, 0.26, 12), side * 0.34, fFloorY + 0.13, 1.12), bayWallMat, register, disposables);
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.04, 0.04, 0.02, 10), side * 0.34, fFloorY + 0.27, 1.12), mats.aluMat, register, disposables);
      // Gas hood support struts angled forward!
      addTubePath(
        bodyGroup,
        [
          [side * 0.4, fFloorY + 0.24, fRearZ + 0.12],
          [side * 0.4, fFloorY + 0.32, fRearZ + 0.38],
        ],
        0.008,
        mats.chromeMat,
        register,
        disposables,
        6,
        5,
      );
    }
    // Classic red front strut tower bar
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.7, 0.024, 0.03), 0, fFloorY + 0.275, 1.12), redWireMat, register, disposables);

    // Compact space-saver spare wheel angled cleanly inside the front nose well!
    const spGeo = new THREE.CylinderGeometry(0.205, 0.205, 0.115, 20);
    spGeo.rotateX(0.34);
    spGeo.translate(0, fFloorY + 0.085, 1.44);
    addPart(bodyGroup, spGeo, hoseMat, register, disposables);
    const spRimGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.122, 16);
    spRimGeo.rotateX(0.34);
    spRimGeo.translate(0, fFloorY + 0.085, 1.44);
    addPart(bodyGroup, spRimGeo, mats.batteryRedMat, register, disposables);

    // Fuel tank top filler, battery, brake booster, blue washer reservoir & fuse box!
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.19, 0.15, 0.22), 0.24, fFloorY + 0.1, 1.72), mats.darkTrimMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.195, 0.02, 0.225), 0.24, fFloorY + 0.18, 1.72), mats.batteryRedMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.105, 0.105, 0.068, 16).rotateX(Math.PI / 2), 0.24, fFloorY + 0.19, fRearZ + 0.08), mats.darkTrimMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.025, 0.025, 0.11, 10).rotateX(Math.PI / 2), 0.24, fFloorY + 0.18, fRearZ + 0.16), mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.13, 0.12, 0.15), -0.25, fFloorY + 0.09, 0.94), washerMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 8), -0.25, fFloorY + 0.16, 0.94), blueMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.12, 0.08, 0.18), -0.26, fFloorY + 0.075, 1.66), fuseLidMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.08, 0.015, 0.03), -0.26, fFloorY + 0.12, 1.64), yellowMat, register, disposables);

    // ------------------------------------------------------------------
    // B. REAR ENGINE BAY: AIR-COOLED FLAT-6 + MASSIVE INTERCOOLER + TURBO!
    // ------------------------------------------------------------------
    const rFloorY = sillY + 0.14; // -0.08
    const rZ = -1.56;
    // Wide aluminum Flat-6 boxer engine crankcase + dual opposed cylinder banks
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.84, 0.24, 0.56), 0, rFloorY + 0.16, rZ), mats.aluMat, register, disposables);
    for (const side of [-1, 1]) {
      addPart(bodyGroup, bake(new THREE.BoxGeometry(0.12, 0.18, 0.52), side * 0.44, rFloorY + 0.17, rZ), mats.darkTrimMat, register, disposables);
    }
    // Iconic big circular 911 cooling fan shroud & 11-blade fan!
    const shroud911 = new THREE.TorusGeometry(0.135, 0.028, 8, 22);
    shroud911.translate(0, rFloorY + 0.34, rZ - 0.16);
    addPart(bodyGroup, shroud911, mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 12).rotateX(Math.PI / 2), 0, rFloorY + 0.34, rZ - 0.16), redWireMat, register, disposables);
    for (let bi = 0; bi < 9; bi++) {
      const bGeo = new THREE.BoxGeometry(0.022, 0.115, 0.012);
      bGeo.rotateY(0.32);
      bGeo.translate(0, 0.068, 0);
      bGeo.rotateZ((bi * Math.PI * 2) / 9);
      bGeo.translate(0, rFloorY + 0.34, rZ - 0.16);
      addPart(bodyGroup, bGeo, yellowMat, register, disposables);
    }
    // Massive finned Turbo Intercooler core under the whale-tail decklid + red boost couplers!
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.56, 0.085, 0.34), 0, rFloorY + 0.44, rZ + 0.04), mats.aluMat, register, disposables);
    for (let ri = -3; ri <= 3; ri++) {
      addPart(bodyGroup, bake(new THREE.BoxGeometry(0.54, 0.09, 0.01), 0, rFloorY + 0.44, rZ + 0.04 + ri * 0.044), mats.radiatorMat, register, disposables);
    }
    // Turbo snail housing & curved boost pipe
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.085, 0.085, 0.1, 14).rotateX(Math.PI / 2), 0.34, rFloorY + 0.12, rZ - 0.3), copperMat, register, disposables);
    addTubePath(
      bodyGroup,
      [
        [0.34, rFloorY + 0.18, rZ - 0.3],
        [0.38, rFloorY + 0.38, rZ - 0.16],
        [0.29, rFloorY + 0.44, rZ + 0.02],
      ],
      0.032,
      mats.chromeMat,
      register,
      disposables,
    );
    // Oil tank (left) & air filter box (right) + red silicone coupler sleeves
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.095, 0.095, 0.24, 14), -0.44, rFloorY + 0.26, rZ - 0.12), mats.darkTrimMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.22, 0.15, 0.2), 0.34, rFloorY + 0.34, rZ + 0.2), bayWallMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.04, 0.04, 0.055, 10).rotateZ(Math.PI / 2), 0.28, rFloorY + 0.44, rZ + 0.02), redWireMat, register, disposables);
  } else if (variant === 'hypercar') {
    // A. FRONT CARBON MONOCOQUE SERVICE BAY: radiator duct, pushrod dampers & brake fluid reservoirs
    const fFloorY = sillY + 0.08;
    const fRearZ = 0.86;
    const fFrontZ = hl - 0.24;
    const fLen = fFrontZ - fRearZ;
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.96, 0.025, fLen), 0, fFloorY, (fRearZ + fFrontZ) * 0.5), bayWallMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.96, 0.26, 0.04), 0, fFloorY + 0.13, fRearZ), bayWallMat, register, disposables);
    // Angled front carbon radiator core + twin cooling ducts
    const radGeo = new THREE.BoxGeometry(0.76, 0.04, 0.42);
    radGeo.rotateX(0.45);
    radGeo.translate(0, fFloorY + 0.12, fFrontZ - 0.28);
    addPart(bodyGroup, radGeo, mats.radiatorMat, register, disposables);
    // Horizontal F1-style inboard pushrod coilover dampers + titanium sway link!
    for (const side of [-1, 1]) {
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.036, 0.036, 0.22, 10).rotateZ(Math.PI / 2), side * 0.19, fFloorY + 0.18, 1.32), redWireMat, register, disposables);
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.018, 0.018, 0.28, 8).rotateZ(Math.PI / 2), side * 0.19, fFloorY + 0.18, 1.32), mats.aluMat, register, disposables);
      addPart(bodyGroup, bake(new THREE.BoxGeometry(0.03, 0.24, fLen * 0.92), side * 0.48, fFloorY + 0.12, (fRearZ + fFrontZ) * 0.5), bayWallMat, register, disposables);
    }
    // Carbon X-brace across front bulkhead + lithium battery
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.86, 0.02, 0.032), 0, fFloorY + 0.22, 1.18), mats.aluMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.16, 0.11, 0.18), 0.28, fFloorY + 0.08, 1.02), mats.darkTrimMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.165, 0.018, 0.185), 0.28, fFloorY + 0.14, 1.02), yellowMat, register, disposables);

    // B. MID-REAR ENGINE BAY: TWIN-TURBO 5.2L V10 + CARBON AIRBOX + TITANIUM EXHAUSTS!
    const mFloorY = sillY + 0.1;
    const mZ = -1.04;
    // Mid-engine bay tub walls & rear bulkhead
    addPart(bodyGroup, bake(new THREE.BoxGeometry(1.04, 0.03, 1.24), 0, mFloorY, mZ), bayWallMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(1.04, 0.38, 0.045), 0, mFloorY + 0.19, -0.38), bayWallMat, register, disposables);
    // Dry-sump V10 aluminum crankcase
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.56, 0.22, 0.78), 0, mFloorY + 0.13, mZ + 0.05), mats.aluMat, register, disposables);
    // Angled left & right 5-cylinder banks with anodized red/crimson magnesium cam covers!
    for (const side of [-1, 1]) {
      const bankGeo = new THREE.BoxGeometry(0.18, 0.14, 0.74);
      bankGeo.rotateZ(side * -0.42);
      bankGeo.translate(side * 0.25, mFloorY + 0.27, mZ + 0.05);
      addPart(bodyGroup, bankGeo, mats.engineIronMat, register, disposables);

      const coverGeo = new THREE.BoxGeometry(0.17, 0.045, 0.72);
      coverGeo.rotateZ(side * -0.42);
      coverGeo.translate(side * 0.28, mFloorY + 0.335, mZ + 0.05);
      addPart(bodyGroup, coverGeo, redWireMat, register, disposables);

      // 5 individual velocity stacks / intake runners + carbon twin-plenum airbox
      for (let c = 0; c < 5; c++) {
        const cz = mZ - 0.22 + c * 0.135;
        addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.028, 0.024, 0.11, 8), side * 0.14, mFloorY + 0.34, cz), mats.aluMat, register, disposables);
      }
      // Side intercooler cores + twin turbo snails!
      addPart(bodyGroup, bake(new THREE.BoxGeometry(0.14, 0.2, 0.44), side * 0.44, mFloorY + 0.24, mZ - 0.02), mats.radiatorMat, register, disposables);
      addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.085, 0.085, 0.11, 14).rotateX(Math.PI / 2), side * 0.28, mFloorY + 0.2, mZ - 0.48), copperMat, register, disposables);
      // Carbon X-brace struts framing the glass engine view
      addTubePath(
        bodyGroup,
        [
          [side * 0.46, mFloorY + 0.4, -0.42],
          [0, mFloorY + 0.43, mZ - 0.04],
          [-side * 0.46, mFloorY + 0.4, -1.62],
        ],
        0.015,
        mats.aluMat,
        register,
        disposables,
        8,
        6,
      );
      // Boost pipes from turbos to carbon plenum
      addTubePath(
        bodyGroup,
        [
          [side * 0.3, mFloorY + 0.24, mZ - 0.46],
          [side * 0.34, mFloorY + 0.36, mZ - 0.2],
          [side * 0.18, mFloorY + 0.4, mZ + 0.08],
        ],
        0.026,
        mats.chromeMat,
        register,
        disposables,
      );
    }
    // Central sculpted carbon-fiber V10 intake plenum + billet oil cap
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.32, 0.1, 0.68), 0, mFloorY + 0.39, mZ + 0.08), mats.darkTrimMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.BoxGeometry(0.08, 0.02, 0.56), 0, mFloorY + 0.445, mZ + 0.08), yellowMat, register, disposables);
    addPart(bodyGroup, bake(new THREE.CylinderGeometry(0.032, 0.032, 0.025, 12), 0.11, mFloorY + 0.445, mZ + 0.32), mats.aluMat, register, disposables);
  }
}

function amberMatFallback(mats: EngineBayMaterials): THREE.Material {
  return mats.amberMat;
}
