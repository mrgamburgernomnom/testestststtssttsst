import * as THREE from 'three';
import {
  buildDetailedInterior,
  buildRoofShell,
  makeGlassQuad,
  makePillar,
  makeTrimBar,
} from './cabinBuilder';
import { buildEngineBay } from './engineBayBuilder';
import {
  applyHullCornerWrap,
  createAirfoilWingGeo,
  createFenderFlareGeo,
  createRoundedBoxGeo,
  createRoundedBumperGeo,
  createRoundedMirrorGeo,
  createSmoothTubeGeo,
  sculptRoundedBox,
  smoothCarBodyNormals,
  softRoundEdgeDrop,
} from './modelGeometry';
import { SoftBodyLattice } from './softBody';
import { VehicleSpec } from './types';
import { buildDetailedUnderbody } from './underbodyBuilder';

export type BlueprintPartTag = 'hood' | 'door0' | 'door1' | 'door2' | 'door3';

export interface BlueprintRegisterFn {
  (mesh: THREE.Mesh, hasVertexColors?: boolean, partTag?: boolean | BlueprintPartTag): void;
}

export interface BlueprintMaterials {
  paintMaterial: THREE.MeshPhysicalMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  chassisMetalMat: THREE.MeshStandardMaterial;
  engineIronMat: THREE.MeshStandardMaterial;
  aluMat: THREE.MeshStandardMaterial;
  radiatorMat: THREE.MeshStandardMaterial;
  batteryRedMat: THREE.MeshStandardMaterial;
  amberMat: THREE.MeshStandardMaterial;
  interiorMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  glassCrackMat: THREE.MeshBasicMaterial;
  plateMat: THREE.MeshStandardMaterial;
}

export interface BlueprintBuildResult {
  frontBumperGroup: THREE.Group;
  rearBumperGroup: THREE.Group;
  hoodGroup: THREE.Group;
  doorGroups: THREE.Group[];
  steeringWheelPivot: THREE.Group;
  headlightMaterials: THREE.MeshStandardMaterial[];
  brakeLightMaterials: THREE.MeshStandardMaterial[];
  reverseLightMaterials: THREE.MeshStandardMaterial[];
}

function bake(geo: THREE.BufferGeometry, ox = 0, oy = 0, oz = 0): THREE.BufferGeometry {
  if (ox !== 0 || oy !== 0 || oz !== 0) geo.translate(ox, oy, oz);
  return geo;
}

function ensureWhiteColors(geo: THREE.BufferGeometry): void {
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// Cabin builders live in ./cabinBuilder.ts

// ============================================================================
// 1. VAZ-2105 (Lada Riva 1980) — 4.130 × 1.620 × 1.446 m, WB 2.424 m
// ============================================================================
export function buildVaz2105Body(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 0.81
  const hl = spec.length * 0.5; // 2.065
  const sillY = -0.12;
  const beltY = spec.beltHeight; // 0.57
  const hoodY = spec.hoodHeight; // 0.49
  const trunkY = spec.trunkHeight; // 0.52
  const wb = spec.wheelBaseHalf; // 1.212
  const rArch = spec.wheelRadius + 0.068;

  const isWagon = !!spec.isWagon;

  // 1. Sculpted lower body hull with rounded corners, shoulder tumblehome, crowned panels & curved wheel arches
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY, spec.length - 0.14, 24, 12, 46);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5;
    const z = hp.getZ(i) - 0.02; // slight longer rear overhang per factory blueprint
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
    const ux = Math.abs(x) / hw;
    const uz = Math.abs(z) / hl;

    // Rich curved automotive cross-section: deeper rocker tuck, crowned doors & softly rolled shoulders
    const rockerTuck = (1 - ny) * (1 - ny) * 0.115;
    const upperTumble = ny > 0.58 ? Math.pow((ny - 0.58) / 0.42, 2) * 0.088 : 0;
    const sideCrown = Math.sin(ny * Math.PI) * 0.068;
    x *= 1 - rockerTuck - upperTumble + sideCrown;
    if (Math.abs(x) > hw * 0.72) {
      const crease = Math.exp(-Math.pow((ny - 0.70) * 10, 2)) * 0.026;
      x += Math.sign(x) * crease;
    }

    // Compound 3D plan-view & vertical lip wrap so nose/tail curve organically around corners
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, isWagon ? 0.14 : 0.17, isWagon ? 0.11 : 0.15, 0.58, 0.58, 0.062);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;

    // Gently crowned upper shoulder bevel along outer body flanks
    const shoulderDrop = softRoundEdgeDrop(ux, 0.68, 0.072) * ny;
    y -= shoulderDrop;

    // Smoothly sloped hood & trunk deck (or flat cargo deck for wagon!) — carve deep hollow engine bay under hood
    if (z > spec.cabinEndZ) {
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
      const hoodProfile = THREE.MathUtils.lerp(beltY, hoodY, Math.pow(t, 1.05));
      y -= (beltY - hoodProfile) * ny;
      y -= softRoundEdgeDrop(uz, 0.88, 0.032) * ny;
      if (Math.abs(x) < hw * 0.74 && ny > 0.72 && z > spec.cabinEndZ + 0.08 && z < hl - 0.18) {
        y = sillY + 0.12;
      }
    } else if (!isWagon && z < spec.cabinStartZ) {
      const t = THREE.MathUtils.clamp((spec.cabinStartZ - z) / (hl + spec.cabinStartZ), 0, 1);
      const trunkProfile = THREE.MathUtils.lerp(beltY, trunkY, Math.pow(t, 1.15));
      y -= (beltY - trunkProfile) * ny;
      y -= softRoundEdgeDrop(uz, 0.88, 0.028) * ny;
    } else if (
      ny > 0.24 &&
      (spec.isMuscle
        ? z >= -0.64 && z <= 0.44
        : (z >= -0.17 && z <= 0.56) || (z >= -0.96 && z <= -0.23))
    ) {
      // Open doorway cutouts down to rocker sill so detaching doors reveals the cabin!
      y = sillY + 0.14;
    } else if (
      z > (isWagon ? spec.cabinStartZ + 0.18 : spec.cabinStartZ + 0.12) &&
      z < spec.cabinEndZ - 0.06 &&
      Math.abs(x) < hw * 0.78 &&
      ny > 0.72
    ) {
      // Carve deep hollow cabin floor basin so seats, console, shifter & carpet are truly visible!
      y = sillY + 0.14;
    }

    // Smooth curved wheel arch cutouts
    if (Math.abs(x) > hw * 0.62) {
      for (const wz of [wb, -wb]) {
        const dz = Math.abs(z - wz);
        if (dz < rArch) {
          const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.86;
          const archTop = -0.02 + archH;
          if (y < archTop) y = archTop;
        }
      }
    }
    hp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(hullGeo);
  smoothCarBodyNormals(hullGeo, 66);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Subtle curved stamped wheel-arch flares around all 4 wheels
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.005, 0.032, 0.026, side, Math.PI * 0.9, 0.86, 14);
      flareGeo.translate(side * (hw - 0.018), -0.02, wz);
      ensureWhiteColors(flareGeo);
      const flare = new THREE.Mesh(flareGeo, isWagon ? mats.darkTrimMat : mats.paintMaterial);
      flare.castShadow = true;
      bodyGroup.add(flare);
      register(flare, !isWagon);
      disposables.push(flareGeo);
    }
  }

  // Dark rocker sill skirts & fender/quarter side molding strips (door segments attached to doorGroups!)
  const sillGeo = bake(new THREE.BoxGeometry(spec.width * 0.94, 0.055, spec.length * 0.56, 2, 1, 10), 0, sillY + 0.025, 0);
  const sill = new THREE.Mesh(sillGeo, mats.darkTrimMat);
  bodyGroup.add(sill);
  register(sill);
  disposables.push(sillGeo);

  const isTwoDoorMuscle = !!spec.isMuscle;
  const doorGroups = isTwoDoorMuscle
    ? [new THREE.Group(), new THREE.Group()]
    : [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()];
  for (const dg of doorGroups) bodyGroup.add(dg);

  const addLadaDoorPanel = (side: -1 | 1, z0: number, z1: number, target: THREE.Group, tag: BlueprintPartTag) => {
    const dLen = z1 - z0;
    const dMidZ = (z0 + z1) * 0.5;
    const dBotY = sillY + 0.12;
    const dGeo = new THREE.BoxGeometry(0.08, beltY - dBotY, dLen, 2, 8, 10);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5;
      const z = dp.getZ(i) + dMidZ;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
      const rockerTuck = (1 - ny) * (1 - ny) * 0.032;
      const crease = Math.exp(-Math.pow((ny - 0.74) * 14, 2)) * 0.02;
      const outerX = side * (hw * (1 - rockerTuck) + crease);
      const x = outerX - side * (0.04 - side * lx);
      dp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 68);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    const mGeo = bake(new THREE.BoxGeometry(0.022, 0.032, dLen - 0.02, 1, 1, 4), side * (hw + 0.006), 0.25, dMidZ);
    const mMesh = new THREE.Mesh(mGeo, mats.darkTrimMat);
    const hGeo = bake(new THREE.BoxGeometry(0.028, 0.022, 0.13), side * (hw + 0.008), 0.44, z0 + 0.16);
    const hMesh = new THREE.Mesh(hGeo, mats.darkTrimMat);
    target.add(dMesh, mMesh, hMesh);
    register(dMesh, true, tag);
    register(mMesh, false, tag);
    register(hMesh, false, tag);
    disposables.push(dGeo, mGeo, hGeo);
  };

  for (const side of [-1, 1] as const) {
    const fEndZ = hl - 0.24;
    const rStartZ = -hl + 0.18;
    const fDoorMaxZ = isTwoDoorMuscle ? 0.44 : 0.56;
    const rDoorMinZ = isTwoDoorMuscle ? -0.64 : -0.96;
    const fmLen = Math.max(0.2, fEndZ - (fDoorMaxZ + 0.03));
    const rmLen = Math.max(0.2, rDoorMinZ - 0.03 - rStartZ);
    const fmGeo = bake(new THREE.BoxGeometry(0.022, 0.032, fmLen, 1, 1, 4), side * (hw + 0.006), 0.25, (fEndZ + fDoorMaxZ + 0.03) * 0.5);
    const rmGeo = bake(new THREE.BoxGeometry(0.022, 0.032, rmLen, 1, 1, 4), side * (hw + 0.006), 0.25, (rDoorMinZ - 0.03 + rStartZ) * 0.5);
    const fm = new THREE.Mesh(fmGeo, mats.darkTrimMat);
    const rm = new THREE.Mesh(rmGeo, mats.darkTrimMat);
    bodyGroup.add(fm, rm);
    register(fm);
    register(rm);
    disposables.push(fmGeo, rmGeo);

    if (isTwoDoorMuscle) {
      const idx = side > 0 ? 0 : 1;
      addLadaDoorPanel(side, -0.64, 0.44, doorGroups[idx], idx === 0 ? 'door0' : 'door1');
    } else {
      const fIdx = side > 0 ? 0 : 1;
      const rIdx = side > 0 ? 2 : 3;
      addLadaDoorPanel(side, -0.17, 0.56, doorGroups[fIdx], fIdx === 0 ? 'door0' : 'door1');
      addLadaDoorPanel(side, -0.96, -0.23, doorGroups[rIdx], rIdx === 2 ? 'door2' : 'door3');
      const seamGeo = bake(new THREE.BoxGeometry(0.012, 0.62, 0.012), side * (hw + 0.005), 0.24, -0.2);
      const seam = new THREE.Mesh(seamGeo, mats.darkTrimMat);
      bodyGroup.add(seam);
      register(seam);
      disposables.push(seamGeo);
    }
  }

  // 2. Smoothly crowned & rounded hood panel inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodLen = hl - 0.1 - spec.cabinEndZ;
  const hoodGeo = new THREE.BoxGeometry(spec.width * 0.88, 0.032, hoodLen, 16, 2, 20);
  const hdP = hoodGeo.attributes.position;
  for (let i = 0; i < hdP.count; i++) {
    let hx = hdP.getX(i);
    const localY = hdP.getY(i);
    const hz = hdP.getZ(i) + spec.cabinEndZ + hoodLen * 0.5;
    const ux = hx / Math.max(0.01, spec.width * 0.44);
    const t = THREE.MathUtils.clamp((hz - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
    const dy = THREE.MathUtils.lerp(beltY, hoodY, Math.pow(t, 1.05));
    const crown = Math.max(0, 1 - ux * ux * 0.85) * 0.026;
    const sideRoll = softRoundEdgeDrop(Math.abs(ux), 0.78, 0.022);
    const frontLip = t > 0.86 ? Math.pow((t - 0.86) / 0.14, 2) * 0.028 : 0;
    const subtleEdge = Math.exp(-Math.pow((Math.abs(hx) - 0.48) * 14, 2)) * 0.012;
    hx *= 1 - t * t * 0.045;
    hdP.setXYZ(i, hx, localY + dy + 0.014 + crown + subtleEdge - sideRoll - frontLip, hz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 72);
  const hood = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hood.castShadow = true;
  hood.receiveShadow = true;
  hoodGroup.add(hood);
  bodyGroup.add(hoodGroup);
  register(hood, true, 'hood');
  disposables.push(hoodGeo);

  // Dual black cowl vent slots right ahead of windshield
  for (const sx of [-0.22, 0.22]) {
    const vGeo = bake(new THREE.BoxGeometry(0.28, 0.016, 0.08), sx, beltY + 0.018, spec.cabinEndZ + 0.1);
    const v = new THREE.Mesh(vGeo, mats.darkTrimMat);
    bodyGroup.add(v);
    register(v);
    disposables.push(vGeo);
  }

  // Full detailed VAZ-2105 engine bay (I4 block, aluminum head, round Lada air cleaner, radiator + fan + hoses, alternator + belt, battery, coolant & washer tanks, brake booster, fuse box, dipstick, plug wires!)
  buildEngineBay(
    bodyGroup,
    spec,
    'vaz2105',
    sillY,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
    },
    register,
    disposables,
  );

  // 3. True hollow greenhouse: sculpted roof, headliner, rounded A/B/C(/D) pillars, drip rails & clear flush glass!
  const bx = hw * 0.88;
  const rx = hw * 0.75;
  const roofEdgeY = spec.cabinHeight - 0.04;
  const rearBeltZ = isWagon ? spec.cabinStartZ : -1.09;
  const cabinMats = {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: isWagon ? 0.048 : 0.042,
      crownZ: 0.018,
      thickness: 0.046,
      cornerRound: isWagon ? 0.036 : 0.042,
      headlinerColor: 0x3b3832,
    },
    cabinMats,
    register,
    disposables,
  );

  // Subtle front cowl base bar & rear hatch/parcel frame
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, spec.cabinEndZ - 0.005), new THREE.Vector3(bx, beltY + 0.01, spec.cabinEndZ - 0.005), 0.03, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.032, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx * (isWagon ? 0.94 : 1), beltY + 0.01, rearBeltZ), new THREE.Vector3(bx * (isWagon ? 0.94 : 1), beltY + 0.01, rearBeltZ), 0.03, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofStartZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofStartZ), 0.032, mats.darkTrimMat, register, disposables);

  // Exact-fit clear double-sided front windshield + crack overlay
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.035, beltY + 0.01, spec.cabinEndZ - 0.008),
    new THREE.Vector3(bx - 0.035, beltY + 0.01, spec.cabinEndZ - 0.008),
    new THREE.Vector3(rx - 0.035, roofEdgeY - 0.012, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.035, roofEdgeY - 0.012, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: 0.018, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  // Exact-fit clear rear window (hatchback/tailgate glass for wagon!)
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(bx * (isWagon ? 0.92 : 1) - 0.04, beltY + 0.01, rearBeltZ),
    new THREE.Vector3(-bx * (isWagon ? 0.92 : 1) + 0.04, beltY + 0.01, rearBeltZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.012, spec.roofStartZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.012, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: isWagon ? 0.02 : 0.014, curveDir: new THREE.Vector3(0, 0, -1) },
  );

  if (isWagon) {
    // Sleek contoured wagon rear hatch spoiler lip + rear wiper blade
    const wSpoilerGeo = createAirfoilWingGeo(rx * 1.9, 0.2, 0.042, 0.008, 0.04, -0.01);
    wSpoilerGeo.translate(0, roofEdgeY + 0.02, spec.roofStartZ - 0.04);
    ensureWhiteColors(wSpoilerGeo);
    const wSpoiler = new THREE.Mesh(wSpoilerGeo, mats.paintMaterial);
    wSpoiler.castShadow = true;
    bodyGroup.add(wSpoiler);
    register(wSpoiler, true);
    disposables.push(wSpoilerGeo);

    const wWiperGeo = createRoundedBoxGeo(0.36, 0.024, 0.024, 0.009, 4, 2, 2);
    wWiperGeo.translate(-0.12, beltY + 0.14, rearBeltZ - 0.02);
    const wWiper = new THREE.Mesh(wWiperGeo, mats.darkTrimMat);
    bodyGroup.add(wWiper);
    register(wWiper);
    disposables.push(wWiperGeo);
  }

  for (const side of [-1, 1] as const) {
    const fDoorIdx = side > 0 ? 0 : 1;
    const rDoorIdx = isTwoDoorMuscle ? fDoorIdx : side > 0 ? 2 : 3;
    const fDoorGroup = doorGroups[fDoorIdx];
    const rDoorGroup = doorGroups[rDoorIdx];
    const outHint = new THREE.Vector3(side, 0, 0);
    // Rounded painted A-pillar, black-trimmed upright B-pillar, and C(/D)-pillars
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, spec.cabinEndZ - 0.008), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.056, 0.064, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.2), new THREE.Vector3(side * rx, roofEdgeY, -0.2), 0.046, 0.072, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    if (isWagon) {
      // Slim C-pillar + wide sculpted D-pillar framing flush rear cargo window!
      makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -1.0), new THREE.Vector3(side * rx, roofEdgeY, -1.02), 0.044, 0.076, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
      makePillar(bodyGroup, new THREE.Vector3(side * bx * 0.94, beltY - 0.02, rearBeltZ + 0.03), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.068, 0.14, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
      const cBL = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -1.02);
      const cBR = new THREE.Vector3(side * (bx * 0.94 - 0.008), beltY + 0.015, rearBeltZ + 0.05);
      const cTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, spec.roofStartZ + 0.04);
      const cTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, -1.03);
      if (side > 0) {
        makeGlassQuad(bodyGroup, cBL, cBR, cTR, cTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
      } else {
        makeGlassQuad(bodyGroup, cBR, cBL, cTL, cTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
      }
      // Sculpted tubular wagon roof rails
      const railPts = [
        new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.03, spec.roofEndZ - 0.16),
        new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.088, spec.roofEndZ - 0.28),
        new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.095, -0.7),
        new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.088, spec.roofStartZ + 0.28),
        new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.03, spec.roofStartZ + 0.14),
      ];
      const railGeo = createSmoothTubeGeo(railPts, 0.022, 16, 8);
      const railMesh = new THREE.Mesh(railGeo, mats.darkTrimMat);
      railMesh.castShadow = true;
      bodyGroup.add(railMesh);
      register(railMesh);
      disposables.push(railGeo);
    } else {
      makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -1.06), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.064, 0.18, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    }

    // Front door vent-window divider & lower door window seal (mounted on front door!)
    makeTrimBar(fDoorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.36), new THREE.Vector3(side * rx, roofEdgeY - 0.01, 0.2), 0.018, mats.darkTrimMat, register, disposables, outHint);
    makeTrimBar(fDoorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.56), new THREE.Vector3(side * bx, beltY + 0.01, -0.17), 0.028, mats.darkTrimMat, register, disposables, outHint);
    makeTrimBar(rDoorGroup, new THREE.Vector3(side * bx, beltY + 0.01, -0.22), new THREE.Vector3(side * bx, beltY + 0.01, -0.96), 0.028, mats.darkTrimMat, register, disposables, outHint);
    // Chrome roof rain-gutter drip rail
    makeTrimBar(bodyGroup, new THREE.Vector3(side * (rx + 0.014), roofEdgeY - 0.008, spec.roofEndZ + 0.02), new THREE.Vector3(side * (rx + 0.014), roofEdgeY - 0.008, spec.roofStartZ - 0.02), 0.022, mats.chromeMat, register, disposables, outHint);

    // Front door clear glass
    const fBL = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, 0.59);
    const fBR = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -0.18);
    const fTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, -0.18);
    const fTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, spec.roofEndZ - 0.01);
    if (side > 0) {
      makeGlassQuad(fDoorGroup, fBL, fBR, fTR, fTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(fDoorGroup, fBR, fBL, fTL, fTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    }

    // Rear door clear glass
    const rBL = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -0.22);
    const rBR = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -0.97);
    const rTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, isWagon ? -1.0 : spec.roofStartZ + 0.08);
    const rTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, -0.22);
    if (side > 0) {
      makeGlassQuad(rDoorGroup, rBL, rBR, rTR, rTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(rDoorGroup, rBR, rBL, rTL, rTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    }

    // Sculpted teardrop side mirror + stalk mounted on front door
    const mirGeo = createRoundedMirrorGeo(0.15, 0.09, 0.095, side);
    mirGeo.translate(side * (hw + 0.055), beltY + 0.08, 0.42);
    const mirArmGeo = createRoundedBoxGeo(0.09, 0.024, 0.036, 0.009, 3, 2, 2);
    mirArmGeo.translate(side * (bx + 0.04), beltY + 0.04, 0.42);
    ensureWhiteColors(mirGeo);
    const mir = new THREE.Mesh(mirGeo, isWagon ? mats.paintMaterial : mats.darkTrimMat);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    fDoorGroup.add(mir, mirArm);
    register(mir, isWagon, fDoorIdx === 0 ? 'door0' : 'door1');
    register(mirArm, false, fDoorIdx === 0 ? 'door0' : 'door1');
    disposables.push(mirGeo, mirArmGeo);
  }

  // 4. Iconic VAZ-2105 black slatted grille + large rectangular headlights + amber corners
  const grilleGeo = bake(new THREE.BoxGeometry(0.84, 0.24, 0.06, 8, 2, 1), 0, hoodY - 0.16, hl - 0.12);
  const grille = new THREE.Mesh(grilleGeo, mats.darkTrimMat);
  bodyGroup.add(grille);
  register(grille);
  disposables.push(grilleGeo);
  for (let s = 0; s < 5; s++) {
    const sg = bake(new THREE.BoxGeometry(0.8, 0.015, 0.07), 0, hoodY - 0.24 + s * 0.04, hl - 0.11);
    const sl = new THREE.Mesh(sg, mats.chassisMetalMat);
    bodyGroup.add(sl);
    register(sl);
    disposables.push(sg);
  }
  const badgeGeo = bake(new THREE.BoxGeometry(0.075, 0.11, 0.075), 0, hoodY - 0.16, hl - 0.105);
  const badge = new THREE.Mesh(badgeGeo, mats.chromeMat);
  bodyGroup.add(badge);
  register(badge);
  disposables.push(badgeGeo);

  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.5, roughness: 0.12, metalness: 0.08 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const hlGeo = bake(new THREE.BoxGeometry(0.28, 0.19, 0.07, 4, 2, 1), side * 0.57, hoodY - 0.15, hl - 0.12);
    const turnGeo = bake(new THREE.BoxGeometry(0.09, 0.19, 0.08), side * 0.74, hoodY - 0.15, hl - 0.12);
    const lamp = new THREE.Mesh(hlGeo, hMat);
    const turn = new THREE.Mesh(turnGeo, mats.amberMat);
    bodyGroup.add(lamp, turn);
    register(lamp);
    register(turn);
    disposables.push(hlGeo, turnGeo);
  }

  // 5. Classic multi-section horizontal rear taillights (red / amber / white)
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const tMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.55, roughness: 0.22 });
    const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
    brakeLightMaterials.push(tMat);
    reverseLightMaterials.push(rMat);
    disposables.push(tMat, rMat);

    const redGeo = bake(new THREE.BoxGeometry(0.26, 0.16, 0.06, 4, 1, 1), side * 0.54, trunkY - 0.16, -hl + 0.07);
    const ambGeo = bake(new THREE.BoxGeometry(0.1, 0.16, 0.06), side * 0.71, trunkY - 0.16, -hl + 0.07);
    const revGeo = bake(new THREE.BoxGeometry(0.12, 0.075, 0.06), side * 0.36, trunkY - 0.2, -hl + 0.07);
    const redM = new THREE.Mesh(redGeo, tMat);
    const ambM = new THREE.Mesh(ambGeo, mats.amberMat);
    const revM = new THREE.Mesh(revGeo, rMat);
    bodyGroup.add(redM, ambM, revM);
    register(redM);
    register(ambM);
    register(revM);
    disposables.push(redGeo, ambGeo, revGeo);
  }

  // 6. Curved wrap-around aluminum-faced bumpers with rounded black rubber trim caps
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const buildLadaBumper = (zPos: number, isFront: boolean, target: THREE.Group) => {
    const faceGeo = createRoundedBumperGeo(spec.width * 0.99, 0.145, 0.14, 0.11, isFront, 20, 4, 4);
    faceGeo.translate(0, 0.06, zPos);
    const stripGeo = createRoundedBumperGeo(spec.width * 1.005, 0.055, 0.155, 0.11, isFront, 20, 3, 3);
    stripGeo.translate(0, 0.06, zPos + (isFront ? 0.01 : -0.01));
    const face = new THREE.Mesh(faceGeo, mats.aluMat);
    face.castShadow = true;
    const strip = new THREE.Mesh(stripGeo, mats.darkTrimMat);
    const plateGeo = new THREE.PlaneGeometry(0.46, 0.11, 4, 1);
    if (!isFront) plateGeo.rotateY(Math.PI);
    plateGeo.translate(0, 0.06, zPos + (isFront ? 0.088 : -0.088));
    const plate = new THREE.Mesh(plateGeo, mats.plateMat);
    target.add(face, strip, plate);
    register(face);
    register(strip);
    register(plate);
    disposables.push(faceGeo, stripGeo, plateGeo);
  };
  buildLadaBumper(hl - 0.04, true, frontBumperGroup);
  buildLadaBumper(-hl + 0.02, false, rearBumperGroup);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);

  // Classic left-side thin exhaust pipe
  const exhGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.3, 10);
  exhGeo.rotateX(Math.PI * 0.5);
  exhGeo.translate(0.46, -0.08, -hl + 0.04);
  const exh = new THREE.Mesh(exhGeo, mats.chromeMat);
  bodyGroup.add(exh);
  register(exh);
  disposables.push(exhGeo);

  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.04,
      beltY,
      innerHalfWidth: 0.69,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: spec.cabinStartZ + 0.08,
      dashZ: spec.cabinEndZ - 0.24,
      dashTopY: beltY + 0.04,
      seatFrontZ: -0.02,
      seatType: 'bucket',
      hasRearBench: true,
      rearBenchZ: -0.82,
      hasParcelShelf: !isWagon,
      hasConsole: true,
      steerX: 0.32,
      steerY: beltY + 0.07,
      steerZ: spec.cabinEndZ - 0.48,
      steerRadius: 0.155,
      steerTilt: 0.38,
      steerSpokes: 2,
      gaugeCount: 2,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.08,
      upholsteryHex: 0x7c4e2d,
      dashHex: 0x1c1f24,
      carpetHex: 0x1f1c18,
      gaugeGlowHex: 0x4ade80,
      doorCardTargets: isTwoDoorMuscle
        ? [
            { side: 1, zMin: -0.64, zMax: 0.44, target: doorGroups[0] },
            { side: -1, zMin: -0.64, zMax: 0.44, target: doorGroups[1] },
          ]
        : [
            { side: 1, zMin: -0.17, zMax: 0.56, target: doorGroups[0] },
            { side: -1, zMin: -0.17, zMax: 0.56, target: doorGroups[1] },
            { side: 1, zMin: -0.96, zMax: -0.23, target: doorGroups[2] },
            { side: -1, zMin: -0.96, zMax: -0.23, target: doorGroups[3] },
          ],
    },
    cabinMats,
    register,
    disposables,
  );

  // Full detailed underbody: stamped ribbed floor pan, live rear axle, prop shaft, wishbones, exhaust & fuel tank
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'vaz2105',
    sillY,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
    },
    register,
    disposables,
  );

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}

// ============================================================================
// 2. Porsche 911 Turbo (Type 930, 1978) — 4.291 × 1.775 × 1.310 m, WB 2.272 m
// ============================================================================
export function buildPorsche930Body(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 0.888
  const hl = spec.length * 0.5; // 2.145
  const sillY = -0.22;
  const beltY = spec.beltHeight; // 0.43
  const wb = spec.wheelBaseHalf; // 1.136
  const rArch = spec.wheelRadius + 0.068;

  // 1. Sculpted wide-body 930 Turbo hull (narrower front, dramatically flared rear hips, dipped center frunk!)
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY + 0.08, spec.length - 0.12, 26, 12, 48);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5 + 0.02;
    const z = hp.getZ(i) - 0.04;
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.08), 0, 1);
    const ux = Math.abs(x) / hw;

    // Iconic 930 wide-hips width taper: front ~0.82m, waist ~0.78m, HUGE flared rear haunches 0.89m!
    let widthScale = 0.92;
    if (z < -0.35) {
      const rt = Math.exp(-Math.pow((z + wb) / 0.68, 2));
      widthScale = 0.9 + rt * 0.115;
    } else if (z > 0.35) {
      const ft = Math.exp(-Math.pow((z - wb) / 0.62, 2));
      widthScale = 0.88 + ft * 0.065;
    }
    // Smooth compound corner rounding at nose & tail
    if (z > 1.66) {
      const t = (z - 1.66) / 0.48;
      widthScale *= 1 - t * t * 0.16;
    } else if (z < -1.72) {
      const t = (-1.72 - z) / 0.44;
      widthScale *= 1 - t * t * 0.18;
    }
    // Deeper barrel cross-section & 3D compound wrap on wide-body 930 Turbo haunches
    const rockerRound = (1 - ny) * (1 - ny) * 0.105;
    x *= widthScale * (0.93 + Math.sin(ny * Math.PI) * 0.145 - rockerRound);
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.19, 0.21, 0.56, 0.56, 0.072);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    // Softly round outer upper fender shoulders
    y -= softRoundEdgeDrop(ux, 0.66, 0.082) * ny;

    // Classic Porsche "frog-eye" profile: smooth rounded front fender barrels framing LOW sloping frunk!
    if (z > spec.cabinEndZ - 0.05) {
      const t = THREE.MathUtils.clamp((z - (spec.cabinEndZ - 0.05)) / (hl - spec.cabinEndZ), 0, 1);
      if (ux < 0.58) {
        if (z > spec.cabinEndZ + 0.08 && z < hl - 0.24 && ux < 0.48 && ny > 0.72) {
          y = sillY + 0.13;
        } else {
          const hoodTop = THREE.MathUtils.lerp(beltY - 0.02, 0.15, Math.pow(t, 0.88));
          y -= Math.max(0, beltY + 0.04 - hoodTop) * ny;
        }
      } else {
        const barrelTop = THREE.MathUtils.lerp(beltY + 0.04, 0.34, Math.pow(t, 1.35));
        const barrelCrown = Math.sin(THREE.MathUtils.clamp((ux - 0.58) / 0.42, 0, 1) * Math.PI) * 0.024;
        y = THREE.MathUtils.lerp(sillY, barrelTop + barrelCrown, ny);
      }
    } else if (z < -1.05) {
      const t = THREE.MathUtils.clamp((-1.05 - z) / (hl - 1.05), 0, 1);
      const rearTop = THREE.MathUtils.lerp(beltY + 0.06, 0.23, Math.pow(t, 1.25));
      y -= Math.max(0, beltY + 0.06 - rearTop) * ny;
    } else if (z >= -0.30 && z <= 0.54 && ny > 0.24) {
      y = sillY + 0.14;
    } else if (z > -0.96 && z < spec.cabinEndZ - 0.08 && ux < 0.72 && ny > 0.7) {
      y = sillY + 0.14;
    }

    // Tight curved wheel arch cutouts
    if (ux > 0.62) {
      for (const wz of [wb, -wb]) {
        const dz = Math.abs(z - wz);
        if (dz < rArch) {
          const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.86;
          const archTop = -0.04 + archH;
          if (y < archTop) y = archTop;
        }
      }
    }
    hp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(hullGeo);
  smoothCarBodyNormals(hullGeo, 72);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Flared sculpted wheel-arch lips hugging the 930 wide fenders
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.004, wz < 0 ? 0.055 : 0.036, 0.028, side, Math.PI * 0.92, 0.87, 16);
      flareGeo.translate(side * (wz < 0 ? hw * 0.97 : hw * 0.9), -0.03, wz);
      ensureWhiteColors(flareGeo);
      const flare = new THREE.Mesh(flareGeo, mats.paintMaterial);
      flare.castShadow = true;
      bodyGroup.add(flare);
      register(flare, true);
      disposables.push(flareGeo);
    }
  }

  // Separate low front frunk hood panel inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const frunkLen = hl - 0.18 - spec.cabinEndZ;
  const frunkGeo = new THREE.BoxGeometry(0.92, 0.026, frunkLen, 16, 1, 20);
  const fp = frunkGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const fx = fp.getX(i);
    const fz = fp.getZ(i) + spec.cabinEndZ + frunkLen * 0.5;
    const t = THREE.MathUtils.clamp((fz - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
    const dy = THREE.MathUtils.lerp(beltY - 0.01, 0.16, Math.pow(t, 0.88));
    const crown = Math.max(0, 1 - Math.pow(fx / 0.48, 2)) * 0.032;
    fp.setY(i, fp.getY(i) + dy + 0.015 + crown);
    fp.setZ(i, fz);
  }
  ensureWhiteColors(frunkGeo);
  smoothCarBodyNormals(frunkGeo, 74);
  const frunk = new THREE.Mesh(frunkGeo, mats.paintMaterial);
  frunk.castShadow = true;
  hoodGroup.add(frunk);
  bodyGroup.add(hoodGroup);
  register(frunk, true, 'hood');
  disposables.push(frunkGeo);

  // 2. True hollow teardrop 911 fastback greenhouse!
  const bx = 0.67;
  const rx = 0.555;
  const roofEdgeY = spec.cabinHeight - 0.04;
  const cabinMats = {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.042,
      crownZ: 0.022,
      thickness: 0.04,
      cornerRound: 0.06,
      headlinerColor: 0x1a1d22,
    },
    cabinMats,
    register,
    disposables,
  );

  // Dark rubber windshield & fastback headers
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, 0.59), new THREE.Vector3(bx, beltY + 0.01, 0.59), 0.028, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.028, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx * 0.96, beltY + 0.04, -1.08), new THREE.Vector3(bx * 0.96, beltY + 0.04, -1.08), 0.03, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofStartZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofStartZ), 0.028, mats.darkTrimMat, register, disposables);

  // Curved clear double-sided Porsche 911 windshield + crack overlay
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.03, beltY + 0.01, 0.59),
    new THREE.Vector3(bx - 0.03, beltY + 0.01, 0.59),
    new THREE.Vector3(rx - 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 8, segV: 4, renderOrder: 2, curveOut: 0.026, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  // Sweeping clear fastback rear window
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(bx * 0.9 - 0.02, beltY + 0.035, -1.07),
    new THREE.Vector3(-bx * 0.9 + 0.02, beltY + 0.035, -1.07),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.01, spec.roofStartZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.01, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 8, segV: 5, renderOrder: 2, curveOut: 0.024, curveDir: new THREE.Vector3(0, 0.5, -0.86) },
  );

  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);
    // Sleek A-pillar, thin black B-pillar, and iconic wide sweeping fastback C-pillar!
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, 0.59), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.048, 0.056, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.34), new THREE.Vector3(side * rx, roofEdgeY, -0.32), 0.04, 0.048, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    makePillar(bodyGroup, new THREE.Vector3(side * bx * 0.95, beltY + 0.02, -1.04), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.055, 0.14, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.54), new THREE.Vector3(side * bx, beltY + 0.015, -0.30), 0.026, mats.darkTrimMat, register, disposables, outHint);
    makeTrimBar(bodyGroup, new THREE.Vector3(side * bx, beltY + 0.015, -0.32), new THREE.Vector3(side * bx * 0.95, beltY + 0.02, -1.02), 0.026, mats.darkTrimMat, register, disposables, outHint);

    // Sculpted 930 curved outer door skin
    const dBotY = sillY + 0.12;
    const dGeo = new THREE.BoxGeometry(0.08, beltY - dBotY + 0.04, 0.86, 2, 8, 10);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5 + 0.01;
      const z = dp.getZ(i) + 0.12;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.08), 0, 1);
      let widthScale = 0.92;
      if (z < -0.35) {
        widthScale = 0.9 + Math.exp(-Math.pow((z + wb) / 0.68, 2)) * 0.115;
      } else if (z > 0.35) {
        widthScale = 0.88 + Math.exp(-Math.pow((z - wb) / 0.62, 2)) * 0.065;
      }
      const outerX = side * hw * widthScale * (0.94 + Math.sin(ny * Math.PI) * 0.07);
      const x = outerX - side * (0.04 - side * lx);
      dp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 72);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    doorGroup.add(dMesh);
    register(dMesh, true, doorTag);

    // Front door glass
    const fBL = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, 0.57);
    const fBR = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -0.32);
    const fTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, -0.3);
    const fTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, spec.roofEndZ - 0.01);
    if (side > 0) {
      makeGlassQuad(doorGroup, fBL, fBR, fTR, fTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, fBR, fBL, fTL, fTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    }

    // Iconic 911 triangular rear quarter window
    const qBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -0.36);
    const qBR = new THREE.Vector3(side * (bx * 0.95 - 0.01), beltY + 0.03, -0.94);
    const qTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, spec.roofStartZ + 0.02);
    const qTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.014, -0.34);
    if (side > 0) {
      makeGlassQuad(bodyGroup, qBL, qBR, qTR, qTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(bodyGroup, qBR, qBL, qTL, qTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    }

    // Sculpted body-colored teardrop "flag" side mirror & rounded door handle inside doorGroup
    const mirGeo = createRoundedMirrorGeo(0.165, 0.086, 0.11, side);
    mirGeo.translate(side * 0.825, beltY + 0.09, 0.44);
    const mirArmGeo = createRoundedBoxGeo(0.12, 0.028, 0.04, 0.01, 3, 2, 2);
    mirArmGeo.translate(side * 0.72, beltY + 0.05, 0.44);
    const handleGeo = createRoundedBoxGeo(0.032, 0.026, 0.14, 0.01, 2, 2, 4);
    handleGeo.translate(side * (hw * 0.92), beltY - 0.09, -0.16);
    ensureWhiteColors(mirGeo);
    const mir = new THREE.Mesh(mirGeo, mats.paintMaterial);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    const handle = new THREE.Mesh(handleGeo, mats.darkTrimMat);
    doorGroup.add(mir, mirArm, handle);
    register(mir, true, doorTag);
    register(mirArm, false, doorTag);
    register(handle, false, doorTag);
    disposables.push(dGeo, mirGeo, mirArmGeo, handleGeo);
  }

  // 3. Signature ROUND "frog-eye" chrome headlights capping the sculpted fender barrels!
  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff9eb, emissive: 0xffe4b5, emissiveIntensity: 1.6, roughness: 0.1, metalness: 0.08 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const podGeo = new THREE.CylinderGeometry(0.135, 0.145, 0.18, 18);
    podGeo.rotateX(Math.PI * 0.5 - 0.18);
    podGeo.translate(side * 0.62, 0.28, hl - 0.2);
    const rimGeo = new THREE.TorusGeometry(0.136, 0.016, 8, 22);
    rimGeo.rotateX(-0.18);
    rimGeo.translate(side * 0.62, 0.29, hl - 0.11);
    const lensGeo = new THREE.SphereGeometry(0.13, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.4);
    lensGeo.rotateX(Math.PI * 0.5 - 0.18);
    lensGeo.scale(1, 1, 0.38);
    lensGeo.translate(side * 0.62, 0.29, hl - 0.12);
    const turnGeo = bake(new THREE.BoxGeometry(0.22, 0.068, 0.07), side * 0.62, 0.04, hl - 0.04);
    const pod = new THREE.Mesh(podGeo, mats.chromeMat);
    const rim = new THREE.Mesh(rimGeo, mats.chromeMat);
    const lens = new THREE.Mesh(lensGeo, hMat);
    const turn = new THREE.Mesh(turnGeo, mats.amberMat);
    bodyGroup.add(pod, rim, lens, turn);
    register(pod);
    register(rim);
    register(lens);
    register(turn);
    disposables.push(podGeo, rimGeo, lensGeo, turnGeo);
  }

  // 4. Sculpted curved Porsche 930 Turbo whale-tail intercooler spoiler!
  const tailBaseGeo = sculptRoundedBox(
    new THREE.BoxGeometry(1.18, 0.1, 0.56, 12, 3, 6),
    1.18, 0.1, 0.56,
    { rx: 0.045, ry: 0.038, rz: 0.05, frontTaperX: 0.12, crownY: 0.018 },
  );
  tailBaseGeo.translate(0, 0.45, -1.62);
  const tailLipGeo = createAirfoilWingGeo(1.26, 0.56, 0.068, 0.026, 0.05, 0.012);
  tailLipGeo.translate(0, 0.5, -1.64);
  // Iconic curved black rubber rim hugging the whale-tail edge!
  const rubberPts = [
    new THREE.Vector3(-0.65, 0.51, -1.42),
    new THREE.Vector3(-0.67, 0.52, -1.86),
    new THREE.Vector3(0, 0.535, -1.96),
    new THREE.Vector3(0.67, 0.52, -1.86),
    new THREE.Vector3(0.65, 0.51, -1.42),
  ];
  const rubberEdgeGeo = createSmoothTubeGeo(rubberPts, 0.038, 20, 8);
  const grillDeckGeo = createRoundedBoxGeo(0.9, 0.042, 0.34, 0.016, 8, 2, 4);
  grillDeckGeo.translate(0, 0.52, -1.58);
  ensureWhiteColors(tailBaseGeo);
  ensureWhiteColors(tailLipGeo);
  const tailBase = new THREE.Mesh(tailBaseGeo, mats.paintMaterial);
  const tailLip = new THREE.Mesh(tailLipGeo, mats.paintMaterial);
  tailLip.castShadow = true;
  const rEdge = new THREE.Mesh(rubberEdgeGeo, mats.darkTrimMat);
  const gDeck = new THREE.Mesh(grillDeckGeo, mats.darkTrimMat);
  bodyGroup.add(tailBase, tailLip, rEdge, gDeck);
  register(tailBase, true);
  register(tailLip, true);
  register(rEdge);
  register(gDeck);
  disposables.push(tailBaseGeo, tailLipGeo, rubberEdgeGeo, grillDeckGeo);

  // 5. Signature full-width glowing RED rear reflector light bar!
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  const barMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xef4444, emissiveIntensity: 0.62, roughness: 0.16 });
  const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
  brakeLightMaterials.push(barMat, barMat);
  reverseLightMaterials.push(rMat, rMat);
  disposables.push(barMat, rMat);
  const barGeo = bake(new THREE.BoxGeometry(1.34, 0.11, 0.06, 12, 1, 1), 0, 0.18, -hl + 0.08);
  const bar = new THREE.Mesh(barGeo, barMat);
  bodyGroup.add(bar);
  register(bar);
  disposables.push(barGeo);
  for (const side of [-1, 1]) {
    const revGeo = bake(new THREE.BoxGeometry(0.18, 0.055, 0.065), side * 0.56, 0.18, -hl + 0.075);
    const rev = new THREE.Mesh(revGeo, rMat);
    bodyGroup.add(rev);
    register(rev);
    disposables.push(revGeo);
  }

  // 6. Sculpted wrap-around G-series impact bumpers + curved chin spoiler
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const fBumpGeo = createRoundedBumperGeo(spec.width * 0.9, 0.165, 0.18, 0.16, true, 20, 4, 4);
  fBumpGeo.translate(0, 0.03, hl - 0.04);
  const fChinGeo = createRoundedBumperGeo(spec.width * 0.88, 0.105, 0.2, 0.15, true, 18, 3, 3);
  fChinGeo.translate(0, -0.095, hl - 0.075);
  const fPlateGeo = bake(new THREE.PlaneGeometry(0.42, 0.1), 0, 0.02, hl + 0.055);
  const fB = new THREE.Mesh(fBumpGeo, mats.paintMaterial);
  ensureWhiteColors(fBumpGeo);
  const fC = new THREE.Mesh(fChinGeo, mats.darkTrimMat);
  const fPlateMesh = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fB, fC, fPlateMesh);
  register(fB, true);
  register(fC);
  register(fPlateMesh);

  const rBumpGeo = createRoundedBumperGeo(spec.width * 0.98, 0.185, 0.19, 0.16, false, 20, 4, 4);
  rBumpGeo.translate(0, 0.02, -hl + 0.035);
  const rPlateGeo = new THREE.PlaneGeometry(0.42, 0.1);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.02, -hl - 0.068);
  const rB = new THREE.Mesh(rBumpGeo, mats.darkTrimMat);
  const rPlateMesh = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rB, rPlateMesh);
  register(rB);
  register(rPlateMesh);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(fBumpGeo, fChinGeo, fPlateGeo, rBumpGeo, rPlateGeo);

  // Twin oval left-side Turbo exhaust pipes (baked per side & registered to soft-body!)
  for (const dx of [0.36, 0.48]) {
    const exhGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.3, 12);
    exhGeo.rotateX(Math.PI * 0.5);
    exhGeo.translate(dx, -0.12, -hl + 0.03);
    const exh = new THREE.Mesh(exhGeo, mats.chromeMat);
    bodyGroup.add(exh);
    register(exh);
    disposables.push(exhGeo);
  }

  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: -0.08,
      beltY,
      innerHalfWidth: 0.63,
      frontZ: spec.cabinEndZ - 0.1,
      rearZ: -0.96,
      dashZ: 0.36,
      dashTopY: beltY + 0.03,
      seatFrontZ: -0.14,
      seatType: 'bucket',
      hasRearBench: true,
      rearBenchZ: -0.76,
      hasParcelShelf: false,
      hasConsole: true,
      steerX: 0.28,
      steerY: beltY + 0.04,
      steerZ: 0.14,
      steerRadius: 0.145,
      steerTilt: 0.3,
      steerSpokes: 3,
      gaugeCount: 5,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.075,
      upholsteryHex: 0x3b2320,
      dashHex: 0x16181d,
      carpetHex: 0x141519,
      accentHex: 0xdc2626,
      gaugeGlowHex: 0xfbbf24,
      doorCardTargets: [
        { side: 1, zMin: -0.30, zMax: 0.54, target: doorGroups[0] },
        { side: -1, zMin: -0.30, zMax: 0.54, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  // Full detailed 930 underbody: rear flat-6 finned sump, transaxle, CV half-shafts, turbo muffler & front fuel tank
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'porsche930',
    sillY,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
    },
    register,
    disposables,
  );

  // Iconic dual-bay Porsche 930 Turbo internals: front frunk (spare wheel, strut brace, battery, brake booster, washer tank, fuse box) + rear air-cooled Flat-6, 9-blade fan & turbo intercooler!
  buildEngineBay(
    bodyGroup,
    spec,
    'porsche930',
    sillY,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
    },
    register,
    disposables,
  );

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}

// ============================================================================
// 3. 1979 Ford F-150 Regular Cab 4x4 ("Dentside") — 5.020 × 2.010 × 1.830 m
// ============================================================================
export function buildFordF150Body(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 1.005
  const hl = spec.length * 0.5; // 2.51
  const sillY = -0.02;
  const beltY = spec.beltHeight; // 0.74
  const wb = spec.wheelBaseHalf; // 1.486
  const rArch = spec.wheelRadius + 0.085;

  // 1. Sculpted front clip & cab lower body with rounded shoulders, tumblehome & corner bevels
  const frontLen = hl - 0.08 - -0.32;
  const frontGeo = new THREE.BoxGeometry(spec.width, beltY - sillY, frontLen, 22, 12, 28);
  const fp = frontGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    let x = fp.getX(i);
    let y = fp.getY(i) + (beltY + sillY) * 0.5;
    const z = fp.getZ(i) + (-0.32 + hl - 0.08) * 0.5;
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
    const ux = Math.abs(x) / hw;

    // Stronger rounded body curvature + rocker tuck + wrapped front fender corners
    x *= 1 - (1 - ny) * (1 - ny) * 0.088 + Math.sin(ny * Math.PI) * 0.058;
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.16, 0.0, 0.60, 0.99, 0.058);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    y -= softRoundEdgeDrop(ux, 0.70, 0.072) * ny;

    // Signature 1979 Ford "DENTSIDE" concave sculpted horizontal channel along outer sides!
    if (Math.abs(x) > hw * 0.82) {
      const dent = Math.exp(-Math.pow((ny - 0.56) * 8, 2)) * 0.038;
      x -= Math.sign(x) * dent;
    }
    if (Math.abs(x) > hw * 0.62) {
      const dz = Math.abs(z - wb);
      if (dz < rArch) {
        const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.88;
        const archTop = 0.06 + archH;
        if (y < archTop) y = archTop;
      }
    }
    // Deep hollow engine bay under hood + carved cab doorways + deep hollow cab floor basin!
    if (z > spec.cabinEndZ + 0.1 && z < hl - 0.24 && Math.abs(x) < hw * 0.76 && ny > 0.72) {
      y = sillY + 0.14;
    } else if (z >= -0.16 && z <= 0.88 && ny > 0.24) {
      y = sillY + 0.14;
    } else if (z > spec.cabinStartZ + 0.08 && z < spec.cabinEndZ - 0.08 && Math.abs(x) < hw * 0.8 && ny > 0.7) {
      y = sillY + 0.14;
    }
    fp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(frontGeo);
  smoothCarBodyNormals(frontGeo, 64);
  const frontBody = new THREE.Mesh(frontGeo, mats.paintMaterial);
  frontBody.castShadow = true;
  frontBody.receiveShadow = true;
  bodyGroup.add(frontBody);
  register(frontBody, true);
  disposables.push(frontGeo);

  // Sculpted rounded wheel-arch flares on Ford F-150
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.005, 0.045, 0.034, side, Math.PI * 0.9, 0.88, 16);
      flareGeo.translate(side * (hw - 0.02), 0.06, wz);
      const flare = new THREE.Mesh(flareGeo, mats.darkTrimMat);
      flare.castShadow = true;
      bodyGroup.add(flare);
      register(flare);
      disposables.push(flareGeo);
    }
  }

  // Separate smoothly crowned hood panel with power dome inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodLen = hl - 0.14 - spec.cabinEndZ;
  const hoodGeo = new THREE.BoxGeometry(spec.width * 0.94, 0.042, hoodLen, 16, 2, 18);
  const hdp = hoodGeo.attributes.position;
  for (let i = 0; i < hdp.count; i++) {
    let hx = hdp.getX(i);
    const localY = hdp.getY(i);
    const hz = hdp.getZ(i) + spec.cabinEndZ + hoodLen * 0.5;
    const ux = hx / Math.max(0.01, spec.width * 0.47);
    const ht = THREE.MathUtils.clamp((hz - spec.cabinEndZ) / hoodLen, 0, 1);
    const ridge = Math.exp(-Math.pow(hx / 0.42, 4)) * 0.042;
    const crown = Math.max(0, 1 - ux * ux * 0.85) * 0.028;
    const sideRoll = softRoundEdgeDrop(Math.abs(ux), 0.78, 0.032);
    const frontDrop = ht > 0.84 ? Math.pow((ht - 0.84) / 0.16, 2) * 0.048 : 0;
    hx *= 1 - ht * ht * 0.038;
    hdp.setXYZ(i, hx, localY + spec.hoodHeight + 0.018 + ridge + crown - sideRoll - frontDrop, hz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 72);
  const hood = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hood.castShadow = true;
  hoodGroup.add(hood);
  bodyGroup.add(hoodGroup);
  register(hood, true, 'hood');
  disposables.push(hoodGeo);

  // 2. TRUE RECESSED OPEN STYLESIDE CARGO BED (2.06 m long! Separated by realistic gap at z = -0.35!)
  const bedZStart = -hl + 0.08; // -2.43
  const bedZEnd = -0.38;
  const bedLen = bedZEnd - bedZStart; // 2.05 m exact factory short bed!
  const bedZMid = (bedZStart + bedZEnd) * 0.5;

  // Bed floor
  const bedFloorGeo = bake(new THREE.BoxGeometry(spec.width * 0.88, 0.1, bedLen, 8, 1, 16), 0, sillY + 0.14, bedZMid);
  const bedFloor = new THREE.Mesh(bedFloorGeo, mats.darkTrimMat);
  bedFloor.receiveShadow = true;
  bodyGroup.add(bedFloor);
  register(bedFloor);
  disposables.push(bedFloorGeo);

  // Tall flat Styleside left & right bed walls with signature "DENTSIDE" groove & rear wheel arches!
  for (const side of [-1, 1]) {
    const wallGeo = new THREE.BoxGeometry(0.14, beltY - sillY, bedLen, 4, 10, 22);
    const wp = wallGeo.attributes.position;
    for (let i = 0; i < wp.count; i++) {
      let x = wp.getX(i) + side * (hw - 0.07);
      let y = wp.getY(i) + (beltY + sillY) * 0.5;
      const z = wp.getZ(i) + bedZMid;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
      // Softly round outer bed wall crown & rocker tuck + rear corner taper
      if (side * wp.getX(i) > 0) {
        const dent = Math.exp(-Math.pow((ny - 0.56) * 8, 2)) * 0.038;
        const tuck = (1 - ny) * (1 - ny) * 0.042;
        const crown = Math.sin(ny * Math.PI) * 0.02;
        const topRoll = ny > 0.8 ? Math.pow((ny - 0.8) / 0.2, 2) * 0.025 : 0;
        x += side * (crown - dent - tuck - topRoll);
        if (z < -hl + 0.35) {
          const rt = (-hl + 0.35 - z) / 0.35;
          x -= side * rt * rt * 0.048;
        }
      }
      const dz = Math.abs(z - -wb);
      if (dz < rArch && side * wp.getX(i) > -0.02) {
        const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.88;
        const archTop = 0.06 + archH;
        if (y < archTop) y = archTop;
      }
      wp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(wallGeo);
    smoothCarBodyNormals(wallGeo, 64);
    const wall = new THREE.Mesh(wallGeo, mats.paintMaterial);
    wall.castShadow = true;
    wall.receiveShadow = true;
    bodyGroup.add(wall);
    register(wall, true);

    // Inner rear wheel tub box inside open cargo bed
    const tubGeo = bake(new THREE.BoxGeometry(0.24, 0.34, 0.78), side * (hw - 0.25), sillY + 0.35, -wb);
    const tub = new THREE.Mesh(tubGeo, mats.darkTrimMat);
    // Chrome horizontal "Dentside" molding trim bar along outer bed & front fender (door segment built in doorGroup!)
    const fTrimLen = Math.max(0.2, hl * 0.94 - 0.91);
    const rTrimLen = Math.max(0.2, -0.2 - (-hl * 0.94));
    const fTrimGeo = bake(new THREE.BoxGeometry(0.022, 0.036, fTrimLen, 1, 1, 6), side * (hw + 0.008), 0.39, (hl * 0.94 + 0.91) * 0.5);
    const rTrimGeo = bake(new THREE.BoxGeometry(0.022, 0.036, rTrimLen, 1, 1, 10), side * (hw + 0.008), 0.39, (-0.2 + -hl * 0.94) * 0.5);
    const fTrim = new THREE.Mesh(fTrimGeo, mats.chromeMat);
    const rTrim = new THREE.Mesh(rTrimGeo, mats.chromeMat);
    bodyGroup.add(tub, fTrim, rTrim);
    register(tub);
    register(fTrim);
    register(rTrim);
    disposables.push(wallGeo, tubGeo, fTrimGeo, rTrimGeo);
  }
  // Front bed bulkhead & vertical rear tailgate with chrome trim panel
  const bulkGeo = bake(new THREE.BoxGeometry(spec.width * 0.92, beltY - sillY, 0.08), 0, (beltY + sillY) * 0.5, bedZEnd - 0.04);
  const gateGeo = bake(new THREE.BoxGeometry(spec.width * 0.9, beltY - sillY - 0.04, 0.09, 10, 4, 1), 0, (beltY + sillY) * 0.5 + 0.02, bedZStart + 0.045);
  ensureWhiteColors(bulkGeo);
  ensureWhiteColors(gateGeo);
  const bulk = new THREE.Mesh(bulkGeo, mats.paintMaterial);
  const gate = new THREE.Mesh(gateGeo, mats.paintMaterial);
  gate.castShadow = true;
  const gateTrimGeo = bake(new THREE.BoxGeometry(spec.width * 0.84, 0.14, 0.04), 0, 0.44, bedZStart - 0.008);
  const gateTrim = new THREE.Mesh(gateTrimGeo, mats.chromeMat);
  bodyGroup.add(bulk, gate, gateTrim);
  register(bulk, true);
  register(gate, true);
  register(gateTrim);
  disposables.push(bulkGeo, gateGeo, gateTrimGeo);

  // 3. True hollow upright Regular Cab greenhouse + sliding rear window + orange roof marker lights!
  const bx = 0.9;
  const rx = 0.815;
  const roofEdgeY = spec.cabinHeight - 0.04;
  const cabinMats = {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.036,
      crownZ: 0.015,
      thickness: 0.05,
      cornerRound: 0.015,
      headlinerColor: 0x3f362c,
    },
    cabinMats,
    register,
    disposables,
  );

  // 5 Classic amber cab roof marker lights
  for (let m = -2; m <= 2; m++) {
    const mlGeo = bake(new THREE.BoxGeometry(0.065, 0.038, 0.09), m * 0.24, spec.cabinHeight + 0.025, spec.roofEndZ - 0.04);
    const ml = new THREE.Mesh(mlGeo, mats.amberMat);
    bodyGroup.add(ml);
    register(ml);
    disposables.push(mlGeo);
  }

  // Front & rear rubber headers
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, 0.95), new THREE.Vector3(bx, beltY + 0.01, 0.95), 0.035, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.035, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, -0.22), new THREE.Vector3(bx, beltY + 0.01, -0.22), 0.035, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofStartZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofStartZ), 0.035, mats.darkTrimMat, register, disposables);

  // Solid lower rear cab wall below the wide rear window
  const rearWallGeo = bake(new THREE.BoxGeometry(bx * 1.98, 0.56, 0.09), 0, beltY - 0.27, -0.24);
  ensureWhiteColors(rearWallGeo);
  const rearWall = new THREE.Mesh(rearWallGeo, mats.paintMaterial);
  rearWall.castShadow = true;
  rearWall.receiveShadow = true;
  bodyGroup.add(rearWall);
  register(rearWall, true);
  disposables.push(rearWallGeo);

  // Exact-fit clear double-sided windshield + crack overlay
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.04, beltY + 0.01, 0.95),
    new THREE.Vector3(bx - 0.04, beltY + 0.01, 0.95),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: 0.01, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  // Wide clear rear cab window with classic sliding-glass vertical divider bars!
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(bx - 0.08, beltY + 0.03, -0.22),
    new THREE.Vector3(-bx + 0.08, beltY + 0.03, -0.22),
    new THREE.Vector3(-rx + 0.08, roofEdgeY - 0.02, spec.roofStartZ),
    new THREE.Vector3(rx - 0.08, roofEdgeY - 0.02, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 3, renderOrder: 2 },
  );
  for (const dx of [-0.28, 0.28]) {
    makeTrimBar(bodyGroup, new THREE.Vector3(dx, beltY + 0.02, -0.22), new THREE.Vector3(dx * 0.92, roofEdgeY - 0.01, spec.roofStartZ), 0.022, mats.darkTrimMat, register, disposables);
  }

  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);
    // Sturdy A-pillar & chunky 1979 Regular Cab rear corner pillar
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, 0.95), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.068, 0.072, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.2), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.072, 0.135, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    // Front door vent window divider & sill seal mounted on door
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.68), new THREE.Vector3(side * rx, roofEdgeY - 0.01, 0.5), 0.02, mats.chromeMat, register, disposables, outHint);
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.88), new THREE.Vector3(side * bx, beltY + 0.01, -0.16), 0.032, mats.darkTrimMat, register, disposables, outHint);

    // Sculpted painted 1979 Dentside cab door panel
    const dBotY = sillY + 0.12;
    const dGeo = new THREE.BoxGeometry(0.11, beltY - dBotY, 1.04, 2, 8, 12);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5;
      const z = dp.getZ(i) + 0.36;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
      let x = side * hw - side * (0.055 - side * lx);
      if (side * lx > 0) {
        const dent = Math.exp(-Math.pow((ny - 0.56) * 8, 2)) * 0.042;
        x -= side * dent;
      }
      dp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 68);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    const dTrimGeo = bake(new THREE.BoxGeometry(0.022, 0.036, 1.02, 1, 1, 6), side * (hw + 0.008), 0.39, 0.36);
    const dTrim = new THREE.Mesh(dTrimGeo, mats.chromeMat);
    const dHandleGeo = bake(new THREE.BoxGeometry(0.032, 0.028, 0.16), side * (hw + 0.012), beltY - 0.14, -0.02);
    const dHandle = new THREE.Mesh(dHandleGeo, mats.chromeMat);
    doorGroup.add(dMesh, dTrim, dHandle);
    register(dMesh, true, doorTag);
    register(dTrim, false, doorTag);
    register(dHandle, false, doorTag);

    // Clear double-sided side door glass
    const sBL = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, 0.92);
    const sBR = new THREE.Vector3(side * (bx - 0.008), beltY + 0.015, -0.15);
    const sTR = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.016, spec.roofStartZ + 0.04);
    const sTL = new THREE.Vector3(side * (rx - 0.008), roofEdgeY - 0.016, spec.roofEndZ - 0.02);
    if (side > 0) {
      makeGlassQuad(doorGroup, sBL, sBR, sTR, sTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, sBR, sBL, sTL, sTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    }

    // Rounded West Coast chrome tripod tow mirrors mounted on door!
    const mZ = Math.min(0.76, spec.cabinEndZ - 0.24);
    const mFaceGeo = createRoundedBoxGeo(0.056, 0.28, 0.145, 0.022, 4, 5, 4);
    mFaceGeo.translate(side * (hw + 0.16), beltY + 0.22, mZ);
    const mArm1Geo = createSmoothTubeGeo(
      [new THREE.Vector3(side * (hw - 0.04), beltY + 0.34, mZ), new THREE.Vector3(side * (hw + 0.16), beltY + 0.34, mZ)],
      0.011, 6, 6,
    );
    const mArm2Geo = createSmoothTubeGeo(
      [new THREE.Vector3(side * (hw - 0.04), beltY + 0.09, mZ), new THREE.Vector3(side * (hw + 0.16), beltY + 0.09, mZ)],
      0.011, 6, 6,
    );
    const mFace = new THREE.Mesh(mFaceGeo, mats.chromeMat);
    const mArm1 = new THREE.Mesh(mArm1Geo, mats.chromeMat);
    const mArm2 = new THREE.Mesh(mArm2Geo, mats.chromeMat);
    doorGroup.add(mFace, mArm1, mArm2);
    register(mFace, false, doorTag);
    register(mArm1, false, doorTag);
    register(mArm2, false, doorTag);
    disposables.push(dGeo, dTrimGeo, dHandleGeo, mFaceGeo, mArm1Geo, mArm2Geo);
  }

  // 4. Iconic 1979 Ford split rectangular brushed-chrome grille + rectangular headlights
  const gFrameGeo = bake(new THREE.BoxGeometry(spec.width * 0.94, 0.44, 0.075, 14, 4, 1), 0, 0.42, hl - 0.1);
  const gBackGeo = bake(new THREE.BoxGeometry(spec.width * 0.62, 0.32, 0.08, 8, 2, 1), 0, 0.42, hl - 0.095);
  const gCenterBarGeo = bake(new THREE.BoxGeometry(spec.width * 0.62, 0.055, 0.09), 0, 0.42, hl - 0.085);
  const gFrame = new THREE.Mesh(gFrameGeo, mats.chromeMat);
  const gBack = new THREE.Mesh(gBackGeo, mats.darkTrimMat);
  const gBar = new THREE.Mesh(gCenterBarGeo, mats.chromeMat);
  bodyGroup.add(gFrame, gBack, gBar);
  register(gFrame);
  register(gBack);
  register(gBar);
  disposables.push(gFrameGeo, gBackGeo, gCenterBarGeo);

  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.55, roughness: 0.14 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const hlGeo = bake(new THREE.BoxGeometry(0.24, 0.16, 0.08), side * 0.72, 0.46, hl - 0.07);
    const turnGeo = bake(new THREE.BoxGeometry(0.22, 0.07, 0.08), side * 0.72, 0.28, hl - 0.07);
    const hlM = new THREE.Mesh(hlGeo, hMat);
    const turnM = new THREE.Mesh(turnGeo, mats.amberMat);
    bodyGroup.add(hlM, turnM);
    register(hlM);
    register(turnM);
    disposables.push(hlGeo, turnGeo);
  }

  // 5. Classic vertical corner pickup taillights
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const tMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.55, roughness: 0.2 });
    const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
    brakeLightMaterials.push(tMat);
    reverseLightMaterials.push(rMat);
    disposables.push(tMat, rMat);
    const tlGeo = bake(new THREE.BoxGeometry(0.11, 0.34, 0.07), side * (hw - 0.06), 0.38, -hl + 0.07);
    const revGeo = bake(new THREE.BoxGeometry(0.08, 0.075, 0.075), side * (hw - 0.06), 0.26, -hl + 0.068);
    const tlM = new THREE.Mesh(tlGeo, tMat);
    const revM = new THREE.Mesh(revGeo, rMat);
    bodyGroup.add(tlM, revM);
    register(tlM);
    register(revM);
    disposables.push(tlGeo, revGeo);
  }

  // 6. Heavy rounded chrome wrap-around front & rear stepped bumpers
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const fBumpGeo = createRoundedBumperGeo(spec.width * 1.01, 0.23, 0.18, 0.11, true, 20, 4, 4);
  fBumpGeo.translate(0, 0.08, hl - 0.02);
  const fPlateGeo = bake(new THREE.PlaneGeometry(0.42, 0.12), 0, 0.08, hl + 0.075);
  const fB = new THREE.Mesh(fBumpGeo, mats.chromeMat);
  fB.castShadow = true;
  const fPlate = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fB, fPlate);
  register(fB);
  register(fPlate);

  const rBumpGeo = createRoundedBumperGeo(spec.width * 1.0, 0.22, 0.22, 0.1, false, 20, 4, 4);
  rBumpGeo.translate(0, 0.08, -hl + 0.02);
  const rPlateGeo = new THREE.PlaneGeometry(0.42, 0.12);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.08, -hl - 0.098);
  const rB = new THREE.Mesh(rBumpGeo, mats.chromeMat);
  rB.castShadow = true;
  const rPlate = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rB, rPlate);
  register(rB);
  register(rPlate);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(fBumpGeo, fPlateGeo, rBumpGeo, rPlateGeo);

  // Full detailed 4x4 ladder-frame underbody: boxed rails, crossmembers, transfer case, front/rear Dana axles, leaf springs & dual exhaust
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'fordF150',
    sillY,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
    },
    register,
    disposables,
  );
  // Full detailed Ford 351 V8 engine bay (angled blue valve covers, twin headers, chrome round air cleaner, wide radiator + fan + hoses, alternator/belt, battery, booster, tanks, fuse box & shock towers!)
  buildEngineBay(
    bodyGroup,
    spec,
    'fordF150',
    sillY,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
    },
    register,
    disposables,
  );

  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.14,
      beltY,
      innerHalfWidth: 0.87,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: spec.cabinStartZ + 0.06,
      dashZ: spec.cabinEndZ - 0.26,
      dashTopY: beltY + 0.05,
      seatFrontZ: 0.04,
      seatType: 'bench',
      hasRearBench: false,
      hasConsole: false,
      steerX: 0.4,
      steerY: beltY + 0.12,
      steerZ: spec.cabinEndZ - 0.48,
      steerRadius: 0.175,
      steerTilt: 0.36,
      steerSpokes: 2,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.09,
      upholsteryHex: 0x876749,
      dashHex: 0x2f251e,
      carpetHex: 0x25201a,
      gaugeGlowHex: 0x38bdf8,
      tallShifter: true,
      dualTransferLever: true,
      doorCardTargets: [
        { side: 1, zMin: -0.16, zMax: 0.88, target: doorGroups[0] },
        { side: -1, zMin: -0.16, zMax: 0.88, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}

// ============================================================================
// 4. Apex V10 GT (Mid-Engine Hypercar) — 4.54 × 1.98 × 1.08 m, WB 2.68 m
// ============================================================================
export function buildHypercarBody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 0.99
  const hl = spec.length * 0.5; // 2.27
  const sillY = -0.2;
  const beltY = spec.beltHeight; // 0.39
  const wb = spec.wheelBaseHalf; // 1.34
  const rArch = spec.wheelRadius + 0.055; // 0.40

  // 1. Sculpted low-slung mid-engine carbon/alloy wedge hull with side intake channels & open V10 bay
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY + 0.1, spec.length - 0.08, 30, 12, 52);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5 + 0.025;
    const z = hp.getZ(i);
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.1), 0, 1);
    const ux = Math.abs(x) / hw;

    // Aerodynamic hourglass width: sharp nose taper, cinched intake doors, wide flared rear haunches
    let widthScale = 0.95;
    if (z > 1.78) {
      const nt = (z - 1.78) / Math.max(0.2, hl - 1.78);
      widthScale = 0.94 - nt * nt * 0.2;
    } else if (z > 0.72) {
      const ft = Math.exp(-Math.pow((z - wb) / 0.56, 2));
      widthScale = 0.92 + ft * 0.065;
    } else if (z > -0.68) {
      // Sculpted mid-body side air-intake scoop recess
      const waist = Math.exp(-Math.pow((z + 0.12) / 0.48, 2));
      widthScale = 0.94 - waist * 0.095 * (ny > 0.2 ? 1 : 0.3);
    } else if (z > -1.85) {
      const rt = Math.exp(-Math.pow((z + wb) / 0.64, 2));
      widthScale = 0.94 + rt * 0.07;
    } else {
      const tt = (-1.85 - z) / Math.max(0.2, hl - 1.85);
      widthScale = 0.95 - tt * tt * 0.14;
    }
    x *= widthScale * (0.91 + Math.sin(ny * Math.PI) * 0.14 - (1 - ny) * (1 - ny) * 0.088);
    // Compound 3D wedge corner wrap + silky rolled fender shoulders for liquid-metal reflections
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.22, 0.18, 0.56, 0.58, 0.075);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    y -= softRoundEdgeDrop(ux, 0.64, 0.088) * ny;

    // Wedge nose drop + recessed front service bay
    if (z > spec.cabinEndZ - 0.06) {
      const t = THREE.MathUtils.clamp((z - (spec.cabinEndZ - 0.06)) / (hl - spec.cabinEndZ), 0, 1);
      if (ux < 0.52) {
        if (z > spec.cabinEndZ + 0.1 && z < hl - 0.32 && ux < 0.46 && ny > 0.68) {
          y = sillY + 0.08;
        } else {
          const noseTop = THREE.MathUtils.lerp(beltY - 0.02, 0.11, Math.pow(t, 0.82));
          y -= Math.max(0, beltY + 0.05 - noseTop) * ny;
        }
      } else {
        const fenderTop = THREE.MathUtils.lerp(beltY + 0.04, 0.19, Math.pow(t, 1.25));
        const fenderArchCrown = Math.sin(THREE.MathUtils.clamp((ux - 0.52) / 0.48, 0, 1) * Math.PI) * 0.026;
        y = THREE.MathUtils.lerp(sillY, fenderTop + fenderArchCrown, ny);
      }
    } else if (z < -0.42) {
      if (z > -1.72 && ux < 0.5 && ny > 0.66) {
        y = sillY + 0.1;
      } else {
        const rt = THREE.MathUtils.clamp((-0.42 - z) / (hl - 0.42), 0, 1);
        const deckTop = THREE.MathUtils.lerp(beltY + 0.07, 0.36, Math.pow(rt, 1.25));
        y = THREE.MathUtils.lerp(sillY, deckTop, ny);
      }
    } else if (z >= -0.32 && z <= 0.68 && ny > 0.24) {
      y = sillY + 0.12;
    } else if (ux < 0.72 && ny > 0.68) {
      y = sillY + 0.06;
    }

    // Tight hypercar wheel arch cutouts
    if (ux > 0.62) {
      for (const wz of [wb, -wb]) {
        const dz = Math.abs(z - wz);
        if (dz < rArch) {
          const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.9;
          const archTop = -0.02 + archH;
          if (y < archTop) y = archTop;
        }
      }
    }
    hp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(hullGeo);
  smoothCarBodyNormals(hullGeo, 74);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Subtle aero carbon wheel-arch lips
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.004, 0.03, 0.022, side, Math.PI * 0.9, 0.9, 16);
      flareGeo.translate(side * (hw - 0.025), -0.02, wz);
      const flare = new THREE.Mesh(flareGeo, mats.darkTrimMat);
      bodyGroup.add(flare);
      register(flare);
      disposables.push(flareGeo);
    }
  }

  // Separate deformable front aero hood panel + carbon extractor louvers inside hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodStartZ = spec.cabinEndZ + 0.04;
  const hoodLen = hl - 0.2 - hoodStartZ;
  const hoodGeo = new THREE.BoxGeometry(0.96, 0.024, hoodLen, 16, 1, 20);
  const fp = hoodGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const fx = fp.getX(i);
    const fz = fp.getZ(i) + hoodStartZ + hoodLen * 0.5;
    const t = THREE.MathUtils.clamp((fz - hoodStartZ) / (hl - hoodStartZ), 0, 1);
    const dy = THREE.MathUtils.lerp(beltY - 0.01, 0.13, Math.pow(t, 0.86));
    const crown = Math.max(0, 1 - Math.pow(fx / 0.52, 2)) * 0.025;
    fp.setY(i, fp.getY(i) + dy + 0.012 + crown);
    fp.setZ(i, fz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 76);
  const hoodMesh = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hoodMesh.castShadow = true;
  hoodGroup.add(hoodMesh);
  register(hoodMesh, true, 'hood');
  disposables.push(hoodGeo);

  // Twin front hood carbon extractor louvers
  for (const side of [-1, 1]) {
    const vGeo = bake(new THREE.BoxGeometry(0.2, 0.025, 0.3), side * 0.24, 0.25, 1.48);
    vGeo.rotateX(0.22);
    const vMesh = new THREE.Mesh(vGeo, mats.darkTrimMat);
    hoodGroup.add(vMesh);
    register(vMesh, false, 'hood');
    disposables.push(vGeo);
  }
  bodyGroup.add(hoodGroup);

  // 2. Cab-forward teardrop canopy greenhouse + dorsal roof air scoop + flying buttresses!
  const bx = 0.74;
  const rx = 0.57;
  const roofEdgeY = spec.cabinHeight - 0.035;
  const cabinMats = {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.035,
      crownZ: 0.02,
      thickness: 0.034,
      cornerRound: 0.055,
      headlinerColor: 0x14171c,
    },
    cabinMats,
    register,
    disposables,
  );

  // Sleek sculpted carbon F1-style dorsal engine air intake snorkel
  const scoopGeo = sculptRoundedBox(
    new THREE.BoxGeometry(0.28, 0.095, 0.72, 6, 4, 10),
    0.28, 0.095, 0.72,
    { rx: 0.04, ry: 0.042, rz: 0.045, rearTaperX: 0.45, rearTaperY: 0.38 },
  );
  scoopGeo.translate(0, spec.cabinHeight + 0.02, -0.09);
  const scoopInGeo = createRoundedBoxGeo(0.2, 0.052, 0.045, 0.018, 4, 3, 2);
  scoopInGeo.translate(0, spec.cabinHeight + 0.024, 0.25);
  const scoop = new THREE.Mesh(scoopGeo, mats.darkTrimMat);
  const scoopIn = new THREE.Mesh(scoopInGeo, mats.chassisMetalMat);
  scoop.castShadow = true;
  bodyGroup.add(scoop, scoopIn);
  register(scoop);
  register(scoopIn);
  disposables.push(scoopGeo, scoopInGeo);

  // Dark carbon windshield & rear decklid frames
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, spec.cabinEndZ), new THREE.Vector3(bx, beltY + 0.01, spec.cabinEndZ), 0.026, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.024, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofStartZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofStartZ), 0.024, mats.darkTrimMat, register, disposables);

  // Raked aerodynamic panoramic windshield + crack overlay
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.03, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(bx - 0.03, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(rx - 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 10, segV: 5, renderOrder: 2, curveOut: 0.032, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  // Clear sloped polycarbonate engine display window + louvered carbon vents
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(0.46, beltY + 0.03, -1.72),
    new THREE.Vector3(-0.46, beltY + 0.03, -1.72),
    new THREE.Vector3(-rx + 0.06, roofEdgeY - 0.02, spec.roofStartZ),
    new THREE.Vector3(rx - 0.06, roofEdgeY - 0.02, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 8, segV: 6, renderOrder: 2, curveOut: 0.018, curveDir: new THREE.Vector3(0, 0.5, -0.86) },
  );
  for (let lv = 0; lv < 5; lv++) {
    const t = (lv + 0.6) / 6;
    const lz = THREE.MathUtils.lerp(spec.roofStartZ - 0.08, -1.64, t);
    const ly = THREE.MathUtils.lerp(roofEdgeY - 0.03, beltY + 0.04, t);
    const slatGeo = bake(new THREE.BoxGeometry(0.84, 0.016, 0.065), 0, ly, lz);
    const slat = new THREE.Mesh(slatGeo, mats.darkTrimMat);
    bodyGroup.add(slat);
    register(slat);
    disposables.push(slatGeo);
  }

  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);
    // Sleek blacked-out A-pillar & dramatic body-colored flying-buttress C-pillar
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.01, spec.cabinEndZ), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.042, 0.048, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    makePillar(bodyGroup, new THREE.Vector3(side * bx * 0.96, beltY + 0.03, -1.32), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.065, 0.13, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.68), new THREE.Vector3(side * bx, beltY + 0.015, -0.32), 0.024, mats.darkTrimMat, register, disposables, outHint);

    // Sculpted hourglass-contoured hypercar butterfly door skin
    const dBotY = sillY + 0.11;
    const dGeo = new THREE.BoxGeometry(0.085, beltY - dBotY + 0.08, 1.0, 2, 8, 12);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5 + 0.02;
      const z = dp.getZ(i) + 0.18;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.1), 0, 1);
      const waist = Math.exp(-Math.pow((z + 0.12) / 0.48, 2));
      const widthScale = 0.94 - waist * 0.095 * (ny > 0.2 ? 1 : 0.3);
      const outerX = side * hw * widthScale * (0.93 + Math.sin(ny * Math.PI) * 0.075);
      const x = outerX - side * (0.042 - side * lx);
      dp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 74);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    doorGroup.add(dMesh);
    register(dMesh, true, doorTag);

    // Side canopy glass
    const sBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.014, spec.cabinEndZ - 0.02);
    const sBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.02, spec.cabinStartZ - 0.05);
    const sTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.012, spec.roofStartZ + 0.02);
    const sTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.012, spec.roofEndZ - 0.01);
    if (side > 0) {
      makeGlassQuad(doorGroup, sBL, sBR, sTR, sTL, mats.glassMat, register, disposables, { segU: 6, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, sBR, sBL, sTL, sTR, mats.glassMat, register, disposables, { segU: 6, segV: 3, renderOrder: 2 });
    }

    // Sleek sculpted carbon aero wing mirror + side intake blade + carbon sill skirt
    const mirArmGeo = createRoundedBoxGeo(0.125, 0.032, 0.055, 0.012, 3, 2, 2);
    mirArmGeo.translate(side * (hw * 0.94), beltY + 0.07, spec.cabinEndZ - 0.22);
    const mirGeo = createRoundedMirrorGeo(0.155, 0.076, 0.1, side);
    mirGeo.translate(side * (hw + 0.075), beltY + 0.1, spec.cabinEndZ - 0.22);
    ensureWhiteColors(mirGeo);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    const mir = new THREE.Mesh(mirGeo, mats.paintMaterial);
    const bladeGeo = sculptRoundedBox(
      new THREE.BoxGeometry(0.05, 0.34, 0.42, 3, 4, 6),
      0.05, 0.34, 0.42,
      { rx: 0.018, ry: 0.02, rz: 0.022 },
    );
    bladeGeo.translate(side * 0.91, 0.18, -0.45);
    const skirtGeo = createRoundedBoxGeo(0.11, 0.04, spec.wheelBaseHalf * 1.44, 0.016, 3, 2, 10);
    skirtGeo.translate(side * 0.95, sillY + 0.03, 0);
    const blade = new THREE.Mesh(bladeGeo, mats.darkTrimMat);
    const skirt = new THREE.Mesh(skirtGeo, mats.darkTrimMat);
    blade.castShadow = true;
    doorGroup.add(mirArm, mir);
    bodyGroup.add(blade, skirt);
    register(mirArm, false, doorTag);
    register(mir, true, doorTag);
    register(blade);
    register(skirt);
    disposables.push(dGeo, mirArmGeo, mirGeo, bladeGeo, skirtGeo);
  }

  // 3. Razor-thin LED Matrix Blade Headlights + Front Aero Intakes
  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 1.85, roughness: 0.08, metalness: 0.1 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const housingGeo = bake(new THREE.BoxGeometry(0.38, 0.075, 0.24), side * 0.66, 0.18, hl - 0.18);
    const bladeGeo = bake(new THREE.BoxGeometry(0.35, 0.038, 0.2), side * 0.66, 0.19, hl - 0.15);
    const drlGeo = bake(new THREE.BoxGeometry(0.34, 0.016, 0.04), side * 0.66, 0.155, hl - 0.055);
    const housing = new THREE.Mesh(housingGeo, mats.darkTrimMat);
    const blade = new THREE.Mesh(bladeGeo, hMat);
    const drl = new THREE.Mesh(drlGeo, mats.amberMat);
    bodyGroup.add(housing, blade, drl);
    register(housing);
    register(blade);
    register(drl);
    disposables.push(housingGeo, bladeGeo, drlGeo);
  }

  // 4. Full-Width Glowing LED Tail Light Bar + High-Mounted Quad Titanium Exhausts
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xff1e1e, emissiveIntensity: 0.72, roughness: 0.14 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.18 });
  brakeLightMaterials.push(tailMat, tailMat);
  reverseLightMaterials.push(revMat, revMat);
  disposables.push(tailMat, revMat);

  const rearGrillGeo = bake(new THREE.BoxGeometry(1.66, 0.22, 0.08, 12, 2, 1), 0, 0.22, -hl + 0.07);
  const tailBarGeo = bake(new THREE.BoxGeometry(1.6, 0.045, 0.06, 12, 1, 1), 0, 0.29, -hl + 0.045);
  const rearGrill = new THREE.Mesh(rearGrillGeo, mats.darkTrimMat);
  const tailBar = new THREE.Mesh(tailBarGeo, tailMat);
  bodyGroup.add(rearGrill, tailBar);
  register(rearGrill);
  register(tailBar);
  disposables.push(rearGrillGeo, tailBarGeo);

  for (const side of [-1, 1]) {
    const revGeo = bake(new THREE.BoxGeometry(0.16, 0.032, 0.065), side * 0.62, 0.24, -hl + 0.04);
    const rev = new THREE.Mesh(revGeo, revMat);
    bodyGroup.add(rev);
    register(rev);
    disposables.push(revGeo);
  }

  const boreMat = new THREE.MeshStandardMaterial({ color: 0x090a0d, roughness: 0.96, metalness: 0.08 });
  disposables.push(boreMat);
  for (const px of [-0.14, -0.05, 0.05, 0.14]) {
    const pipeGeo = new THREE.CylinderGeometry(0.034, 0.036, 0.24, 12);
    pipeGeo.rotateX(Math.PI * 0.5);
    pipeGeo.translate(px, 0.17, -hl + 0.02);
    const boreGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.04, 10);
    boreGeo.rotateX(Math.PI * 0.5);
    boreGeo.translate(px, 0.17, -hl - 0.085);
    const pipe = new THREE.Mesh(pipeGeo, mats.chromeMat);
    const bore = new THREE.Mesh(boreGeo, boreMat);
    bodyGroup.add(pipe, bore);
    register(pipe);
    register(bore);
    disposables.push(pipeGeo, boreGeo);
  }

  // 5. True Airfoil Swan-Neck Carbon GT Rear Wing + Curved Carbon Splitter & Diffuser Bumpers
  const wingGeo = createAirfoilWingGeo(1.88, 0.36, 0.046, 0.022, 0.08, 0.018);
  wingGeo.rotateX(0.08);
  wingGeo.translate(0, 0.72, -hl + 0.22);
  const wingMesh = new THREE.Mesh(wingGeo, mats.darkTrimMat);
  wingMesh.castShadow = true;
  bodyGroup.add(wingMesh);
  register(wingMesh);
  disposables.push(wingGeo);

  for (const side of [-1, 1]) {
    const pylonGeo = sculptRoundedBox(
      new THREE.BoxGeometry(0.032, 0.34, 0.18, 2, 4, 4),
      0.032, 0.34, 0.18,
      { rx: 0.012, ry: 0.01, rz: 0.02 },
    );
    pylonGeo.translate(side * 0.36, 0.55, -hl + 0.26);
    const endplateGeo = sculptRoundedBox(
      new THREE.BoxGeometry(0.028, 0.21, 0.44, 2, 4, 6),
      0.028, 0.21, 0.44,
      { rx: 0.01, ry: 0.02, rz: 0.05 },
    );
    endplateGeo.translate(side * 0.945, 0.69, -hl + 0.19);
    const pylon = new THREE.Mesh(pylonGeo, mats.aluMat);
    const endplate = new THREE.Mesh(endplateGeo, mats.paintMaterial);
    ensureWhiteColors(endplateGeo);
    endplate.castShadow = true;
    bodyGroup.add(pylon, endplate);
    register(pylon);
    register(endplate, true);
    disposables.push(pylonGeo, endplateGeo);
  }

  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const splitterGeo = createRoundedBumperGeo(spec.width * 0.96, 0.052, 0.34, 0.2, true, 20, 3, 4);
  splitterGeo.translate(0, -0.14, hl - 0.04);
  const fNoseTrimGeo = createRoundedBumperGeo(spec.width * 0.8, 0.115, 0.18, 0.16, true, 16, 3, 3);
  fNoseTrimGeo.translate(0, -0.04, hl - 0.08);
  const fPlateGeo = bake(new THREE.PlaneGeometry(0.4, 0.095), 0, -0.02, hl + 0.025);
  const splitMesh = new THREE.Mesh(splitterGeo, mats.darkTrimMat);
  const fNoseMesh = new THREE.Mesh(fNoseTrimGeo, mats.darkTrimMat);
  const fPlateMesh = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(splitMesh, fNoseMesh, fPlateMesh);
  register(splitMesh);
  register(fNoseMesh);
  register(fPlateMesh);
  for (const side of [-1, 1]) {
    const canardGeo = createRoundedBoxGeo(0.036, 0.12, 0.28, 0.014, 2, 3, 4);
    canardGeo.translate(side * 0.95, -0.08, hl - 0.11);
    const canard = new THREE.Mesh(canardGeo, mats.darkTrimMat);
    frontBumperGroup.add(canard);
    register(canard);
    disposables.push(canardGeo);
  }

  const rDiffGeo = createRoundedBumperGeo(spec.width * 0.92, 0.16, 0.24, 0.14, false, 18, 4, 3);
  rDiffGeo.translate(0, -0.08, -hl + 0.08);
  const rPlateGeo = new THREE.PlaneGeometry(0.4, 0.095);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.04, -hl - 0.015);
  const rDiff = new THREE.Mesh(rDiffGeo, mats.darkTrimMat);
  const rPlateMesh = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rDiff, rPlateMesh);
  register(rDiff);
  register(rPlateMesh);
  for (const fx of [-0.62, -0.31, 0, 0.31, 0.62]) {
    const finGeo = createRoundedBoxGeo(0.028, 0.15, 0.28, 0.01, 2, 3, 4);
    finGeo.translate(fx, -0.09, -hl + 0.04);
    const fin = new THREE.Mesh(finGeo, mats.darkTrimMat);
    rearBumperGroup.add(fin);
    register(fin);
    disposables.push(finGeo);
  }
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(splitterGeo, fNoseTrimGeo, fPlateGeo, rDiffGeo, rPlateGeo);

  // 6. Alcantara & Carbon Race Cockpit Interior
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: -0.1,
      beltY,
      innerHalfWidth: 0.72,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: spec.cabinStartZ + 0.02,
      dashZ: spec.cabinEndZ - 0.26,
      dashTopY: beltY + 0.02,
      seatFrontZ: 0.0,
      seatType: 'bucket',
      hasRearBench: false,
      hasParcelShelf: false,
      hasConsole: true,
      steerX: 0.32,
      steerY: beltY + 0.03,
      steerZ: 0.34,
      steerRadius: 0.135,
      steerTilt: 0.26,
      steerSpokes: 3,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.06,
      mirrorY: roofEdgeY - 0.065,
      upholsteryHex: 0x1b1f26,
      dashHex: 0x121418,
      carpetHex: 0x0f1115,
      accentHex: 0x2563eb,
      gaugeGlowHex: 0x38bdf8,
      doorCardTargets: [
        { side: 1, zMin: -0.32, zMax: 0.68, target: doorGroups[0] },
        { side: -1, zMin: -0.32, zMax: 0.68, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  // 7. Flat-floor carbon underbody + rear venturi + AWD torque tube
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'hypercar',
    sillY,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
    },
    register,
    disposables,
  );

  // 8. Front F1 pushrod bay + visible mid-rear V10 Twin-Turbo engine!
  buildEngineBay(
    bodyGroup,
    spec,
    'hypercar',
    sillY,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
    },
    register,
    disposables,
  );

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}

// ============================================================================
// 5. Heavy 6x4 Conventional Semi-Tractor (6.35 × 2.38 × 2.75 m, WB 4.04 m)
// ============================================================================
export function buildSemiTruckBody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 1.22
  const hl = spec.length * 0.5; // 2.95
  const sillY = 0.24;
  const beltY = spec.beltHeight; // 1.48
  const cabZ0 = spec.cabinStartZ; // 0.56
  const cabZ1 = spec.cabinEndZ; // 2.86
  const wbFront = spec.wheelBaseHalf; // +1.92
  const rArch = spec.wheelRadius + 0.11;

  // Euro fleet blue accent stripe matching the corrugated blue container trailer!
  const fleetBlueMat = new THREE.MeshPhysicalMaterial({
    color: 0x2b6ea3,
    roughness: 0.3,
    metalness: 0.28,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
  });
  const blackPlasticMat = new THREE.MeshStandardMaterial({
    color: 0x1b1f25,
    roughness: 0.8,
    metalness: 0.16,
  });
  const redAirMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.1 });
  const blueAirMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.45, metalness: 0.1 });
  disposables.push(fleetBlueMat, blackPlasticMat, redAirMat, blueAirMat);

  const addPart = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
    segX = 1,
    segY = 1,
    segZ = 1,
    useVertColor = false,
  ) => {
    const g = bake(new THREE.BoxGeometry(w, h, d, segX, segY, segZ), x, y, z);
    if (useVertColor) ensureWhiteColors(g);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    bodyGroup.add(m);
    register(m, useVertColor);
    disposables.push(g);
    return m;
  };

  // 1. European Flat-Front Cab-Over-Engine (COE) Lower Cab Shell (z = 0.56 to 2.90)
  const cabLen = cabZ1 - cabZ0;
  const cabGeo = new THREE.BoxGeometry(spec.width, beltY - sillY, cabLen, 20, 12, 22);
  const cp = cabGeo.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    let x = cp.getX(i);
    let y = cp.getY(i) + (beltY + sillY) * 0.5;
    let z = cp.getZ(i) + (cabZ0 + cabZ1) * 0.5;
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
    const nz = THREE.MathUtils.clamp((z - cabZ0) / cabLen, 0, 1);
    const ux = Math.abs(x) / hw;

    // Gentle Euro aerodynamic rounding on front cheeks and subtle crown along flanks
    if (nz > 0.72) {
      const fT = (nz - 0.72) / 0.28;
      z -= fT * fT * Math.pow(ux, 2.2) * 0.14;
      y -= softRoundEdgeDrop(ux, 0.85, 0.03) * fT;
    }
    x *= 1 - (1 - ny) * (1 - ny) * 0.022 + Math.sin(ny * Math.PI) * 0.014;
    if (ny > 0.88) {
      z -= (ny - 0.88) * 0.45 * nz;
    }

    // Deep front steer wheel arch cutouts right beneath the cab floor
    if (Math.abs(x) > hw * 0.58) {
      const dz = Math.abs(z - wbFront);
      if (dz < rArch) {
        const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.92;
        const archTop = 0.08 + archH;
        if (y < archTop) y = archTop;
      }
    }

    // Hollow out interior footwell & door apertures above floor height
    if (z > cabZ0 + 0.14 && z < cabZ1 - 0.18 && Math.abs(x) < hw * 0.84 && ny > 0.38) {
      y = sillY + 0.48;
    }
    // Slight step-in below rear edge of wheel arch for the 2 recessed entry steps
    if (z > cabZ0 + 0.72 && z < wbFront - rArch + 0.08 && Math.abs(x) > hw * 0.82 && y < 0.74) {
      x *= 0.91;
    }

    cp.setXYZ(i, x, y, z);
  }
  ensureWhiteColors(cabGeo);
  smoothCarBodyNormals(cabGeo, 68);
  const cabBody = new THREE.Mesh(cabGeo, mats.paintMaterial);
  cabBody.castShadow = true;
  cabBody.receiveShadow = true;
  bodyGroup.add(cabBody);
  register(cabBody, true);
  disposables.push(cabGeo);

  // Dark molded wheel-arch flare skirts & boarding steps directly under the COE cab
  const archFlareGeo = new THREE.CylinderGeometry(rArch + 0.02, rArch + 0.02, 0.24, 18, 1, true, -Math.PI * 0.52, Math.PI * 1.04);
  archFlareGeo.rotateZ(Math.PI * 0.5);
  for (const sx of [-1, 1]) {
    const fGeo = archFlareGeo.clone();
    fGeo.translate(sx * (hw - 0.10), 0.08, wbFront);
    const fMesh = new THREE.Mesh(fGeo, blackPlasticMat);
    fMesh.castShadow = true;
    bodyGroup.add(fMesh);
    register(fMesh);
    disposables.push(fGeo);

    // Dual recessed Euro boarding steps right ahead of/behind the front axle
    addPart(0.20, 0.045, 0.44, sx * (hw - 0.08), 0.36, wbFront + 0.68, mats.aluMat);
    addPart(0.20, 0.045, 0.44, sx * (hw - 0.08), 0.58, wbFront + 0.68, mats.aluMat);
    addPart(0.18, 0.045, 0.48, sx * (hw - 0.08), 0.36, cabZ0 + 0.52, mats.aluMat);
    addPart(0.18, 0.045, 0.48, sx * (hw - 0.08), 0.58, cabZ0 + 0.52, mats.aluMat);

    // Crisp Euro diagonal blue swoosh livery stripe on lower white cab flank (exact look from photo!)
    const stripeGeo = new THREE.BoxGeometry(0.022, 0.14, 1.55, 1, 1, 6);
    stripeGeo.rotateX(-0.18);
    stripeGeo.translate(sx * (hw + 0.008), 1.32, 1.38);
    const stripeMesh = new THREE.Mesh(stripeGeo, fleetBlueMat);
    bodyGroup.add(stripeMesh);
    register(stripeMesh);
    disposables.push(stripeGeo);

    addPart(0.024, 0.34, 0.92, sx * (hw + 0.004), 0.66, 2.38, fleetBlueMat, false);
  }
  disposables.push(archFlareGeo);

  // 2. Detachable Flat-Front Service Grille Panel (mapped to hoodGroup so extreme frontal crashes pop/tear it off!)
  const hoodGroup = new THREE.Group();
  const grilleZ = cabZ1 + 0.01;
  const gPanelGeo = sculptRoundedBox(
    new THREE.BoxGeometry(1.78, 0.84, 0.09, 10, 8, 2),
    1.78,
    0.84,
    0.09,
    { rx: 0.045, ry: 0.045, rz: 0.025 },
  );
  gPanelGeo.translate(0, 1.02, grilleZ - 0.01);
  ensureWhiteColors(gPanelGeo);
  const gPanel = new THREE.Mesh(gPanelGeo, blackPlasticMat);
  gPanel.castShadow = true;
  hoodGroup.add(gPanel);
  register(gPanel, true, 'hood');
  disposables.push(gPanelGeo);

  // Euro horizontal silver radiator grille slats + lower bumper grille + center chrome emblem bar
  for (let i = 0; i < 4; i++) {
    const gy = 0.72 + i * 0.19;
    const gw = 1.62 - (i === 0 ? 0.16 : 0);
    const sGeo = bake(new THREE.BoxGeometry(gw, 0.065, 0.045, 4, 1, 1), 0, gy, grilleZ + 0.032);
    const sMesh = new THREE.Mesh(sGeo, i === 3 ? mats.chromeMat : mats.aluMat);
    hoodGroup.add(sMesh);
    register(sMesh, false, 'hood');
    disposables.push(sGeo);
  }
  const badgeGeo = bake(new THREE.BoxGeometry(0.42, 0.10, 0.055), 0, 1.29, grilleZ + 0.038);
  const badgeMesh = new THREE.Mesh(badgeGeo, mats.chromeMat);
  hoodGroup.add(badgeMesh);
  register(badgeMesh, false, 'hood');
  disposables.push(badgeGeo);
  // Subtle curved blue accent cheek panels flanking the grille (exact match to photo!)
  for (const sx of [-1, 1]) {
    const cheekGeo = bake(new THREE.BoxGeometry(0.28, 0.62, 0.05), sx * 1.01, 1.08, grilleZ - 0.04);
    const cheekMesh = new THREE.Mesh(cheekGeo, fleetBlueMat);
    hoodGroup.add(cheekMesh);
    register(cheekMesh, false, 'hood');
    disposables.push(cheekGeo);
  }
  bodyGroup.add(hoodGroup);

  // 3. Heavy Twin-Rail Chassis Frame, Huge Rectangular Aluminum Fuel Tank (between steer & tandem!), Twin Rear Fenders, & Fifth Wheel
  for (const sx of [-0.46, 0.46]) {
    addPart(0.14, 0.25, 4.92, sx, 0.36, -0.44, mats.chassisMetalMat, true, 1, 2, 12);
  }
  for (const cz of [-2.68, -1.92, -1.34, -0.74, 0.12, 0.92]) {
    addPart(0.96, 0.15, 0.14, 0, 0.36, cz, mats.chassisMetalMat);
  }

  // Signature Euro rectangular aluminum fuel tank + black straps RIGHT between front steer axle & rear tandem axles (matches photo!)
  for (const sx of [1, -1]) {
    const tx = sx * 0.92;
    const tankGeo = createRoundedBoxGeo(0.56, 0.56, 1.18, 0.06, 4, 4, 6);
    tankGeo.translate(tx, 0.44, 0.44);
    const tankMesh = new THREE.Mesh(tankGeo, mats.aluMat);
    tankMesh.castShadow = true;
    tankMesh.receiveShadow = true;
    bodyGroup.add(tankMesh);
    register(tankMesh);
    disposables.push(tankGeo);
    for (const sz of [0.06, 0.44, 0.82]) {
      addPart(0.58, 0.58, 0.045, tx, 0.44, sz, blackPlasticMat, false);
    }
    addPart(0.08, 0.06, 0.08, tx + sx * 0.14, 0.74, 0.88, blackPlasticMat, false);

    // Curved dark plastic twin fenders over the 6×4 rear tandem drive axles (z = -0.74 & z = -1.92)
    const rArchGeo = new THREE.CylinderGeometry(
      spec.wheelRadius + 0.085,
      spec.wheelRadius + 0.085,
      0.72,
      18,
      1,
      true,
      -Math.PI * 0.5,
      Math.PI,
    );
    rArchGeo.rotateZ(Math.PI * 0.5);
    for (const az of [-0.74, -1.92]) {
      const g = rArchGeo.clone();
      g.translate(sx * 0.96, 0.12, az);
      const m = new THREE.Mesh(g, blackPlasticMat);
      m.castShadow = true;
      m.receiveShadow = true;
      bodyGroup.add(m);
      register(m);
      disposables.push(g);
    }
    disposables.push(rArchGeo);
    // Fender bridge rail & rear mudflap behind last drive axle
    addPart(0.72, 0.05, 1.30, sx * 0.96, 0.68, -1.33, blackPlasticMat);
    addPart(0.70, 0.50, 0.036, sx * 0.96, 0.34, -2.56, blackPlasticMat);
    addPart(0.70, 0.055, 0.04, sx * 0.96, 0.10, -2.56, mats.aluMat);
  }

  // Diamond-plate catwalk behind cab + coiled red/blue pneumatic air brake hoses
  addPart(0.92, 0.045, 0.72, 0, 0.52, 0.12, mats.aluMat);
  addPart(0.045, 0.95, 0.045, 0, 1.00, 0.42, mats.chromeMat);
  addPart(0.32, 0.05, 0.05, 0, 1.44, 0.42, mats.chromeMat);
  for (let cl = 0; cl < 5; cl++) {
    const zCoil = 0.34 - cl * 0.06;
    const yCoil = 1.32 - Math.sin((cl / 4) * Math.PI) * 0.18;
    addPart(0.055, 0.055, 0.045, 0.12, yCoil, zCoil, redAirMat, false);
    addPart(0.055, 0.055, 0.045, -0.12, yCoil, zCoil, blueAirMat, false);
    addPart(0.042, 0.042, 0.045, 0, yCoil - 0.04, zCoil, blackPlasticMat, false);
  }

  // Heavy cast-steel Fifth-Wheel Coupling Saddle at z = -1.34 (matches TRACTOR_HITCH_LOCAL!)
  const fwGeo = new THREE.CylinderGeometry(0.56, 0.60, 0.095, 22);
  fwGeo.translate(0, 0.60, -1.34);
  const fwMesh = new THREE.Mesh(fwGeo, mats.chassisMetalMat);
  fwMesh.castShadow = true;
  bodyGroup.add(fwMesh);
  register(fwMesh);
  disposables.push(fwGeo);
  addPart(0.96, 0.14, 0.68, 0, 0.50, -1.34, blackPlasticMat);
  addPart(0.32, 0.04, 0.04, 0.66, 0.54, -1.34, mats.chromeMat);

  // 4. Swept Modern Euro Headlights + LED DRL Bars + Lower Bumper (detachable frontBumperGroup!)
  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  const frontBumperGroup = new THREE.Group();
  const fbGeo = createRoundedBumperGeo(spec.width * 1.01, 0.44, 0.24, 0.11, true, 18, 4, 4);
  fbGeo.translate(0, 0.44, cabZ1 + 0.02);
  const fbMesh = new THREE.Mesh(fbGeo, mats.paintMaterial);
  fbMesh.castShadow = true;
  ensureWhiteColors(fbGeo);
  frontBumperGroup.add(fbMesh);
  register(fbMesh, true);
  disposables.push(fbGeo);

  // Lower bumper air dam + license plate + tow hooks
  const damGeo = bake(new THREE.BoxGeometry(spec.width * 0.94, 0.16, 0.22), 0, 0.28, cabZ1 + 0.01);
  const damMesh = new THREE.Mesh(damGeo, blackPlasticMat);
  frontBumperGroup.add(damMesh);
  register(damMesh);
  disposables.push(damGeo);
  const bGrilleGeo = bake(new THREE.BoxGeometry(1.16, 0.20, 0.04), 0, 0.42, cabZ1 + 0.13);
  const bGrille = new THREE.Mesh(bGrilleGeo, blackPlasticMat);
  frontBumperGroup.add(bGrille);
  register(bGrille);
  disposables.push(bGrilleGeo);
  const fPlateGeo = bake(new THREE.PlaneGeometry(0.46, 0.11), 0, 0.36, cabZ1 + 0.155);
  const fPlate = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fPlate);
  register(fPlate);
  disposables.push(fPlateGeo);

  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? 1 : -1;
    const hMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xfff7e0,
      emissiveIntensity: 1.75,
      roughness: 0.1,
    });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const housingGeo = bake(new THREE.BoxGeometry(0.44, 0.19, 0.06), sx * (hw - 0.31), 0.50, cabZ1 + 0.12);
    const lensGeo = bake(new THREE.BoxGeometry(0.36, 0.12, 0.03), sx * (hw - 0.31), 0.50, cabZ1 + 0.145);
    const fogGeo = bake(new THREE.BoxGeometry(0.14, 0.075, 0.03), sx * (hw - 0.22), 0.30, cabZ1 + 0.12);
    const cornerBlueGeo = bake(new THREE.BoxGeometry(0.28, 0.18, 0.16), sx * (hw - 0.13), 0.46, cabZ1 + 0.02);
    const hHousing = new THREE.Mesh(housingGeo, blackPlasticMat);
    const hLens = new THREE.Mesh(lensGeo, hMat);
    const fLamp = new THREE.Mesh(fogGeo, mats.amberMat);
    const cBlue = new THREE.Mesh(cornerBlueGeo, fleetBlueMat);
    frontBumperGroup.add(hHousing, hLens, fLamp, cBlue);
    register(hHousing);
    register(hLens);
    register(fLamp);
    register(cBlue);
    disposables.push(housingGeo, lensGeo, fogGeo, cornerBlueGeo);
  }
  bodyGroup.add(frontBumperGroup);

  // Rear tractor bumper & tail/brake/reverse lights
  const rearBumperGroup = new THREE.Group();
  const rbGeo = bake(new THREE.BoxGeometry(spec.width * 0.80, 0.16, 0.12, 8, 2, 2), 0, 0.34, -hl + 0.04);
  const rbMesh = new THREE.Mesh(rbGeo, mats.chassisMetalMat);
  rbMesh.castShadow = true;
  rearBumperGroup.add(rbMesh);
  register(rbMesh);
  disposables.push(rbGeo);
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? 1 : -1;
    const bMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0xb91c1c, emissiveIntensity: 0.65, roughness: 0.2 });
    const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.15 });
    brakeLightMaterials.push(bMat);
    reverseLightMaterials.push(rMat);
    disposables.push(bMat, rMat);
    const bGeo = bake(new THREE.BoxGeometry(0.24, 0.09, 0.04), sx * 0.62, 0.34, -hl - 0.01);
    const rGeo = bake(new THREE.BoxGeometry(0.11, 0.09, 0.04), sx * 0.40, 0.34, -hl - 0.01);
    const bM = new THREE.Mesh(bGeo, bMat);
    const rM = new THREE.Mesh(rGeo, rMat);
    rearBumperGroup.add(bM, rM);
    register(bM);
    register(rM);
    disposables.push(bGeo, rGeo);
  }
  const plateGeo = bake(new THREE.BoxGeometry(0.36, 0.13, 0.025), 0, 0.34, -hl - 0.015);
  const plateM = new THREE.Mesh(plateGeo, mats.plateMat);
  rearBumperGroup.add(plateM);
  register(plateM);
  disposables.push(plateGeo);
  bodyGroup.add(rearBumperGroup);

  // 5. Two Detachable COE Cab Doors with Iconic Euro Stepped Windows, Twin Aero Side Mirrors & Handles
  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);
  const doorZ0 = 1.24;
  const doorZ1 = 2.66;
  const doorLen = doorZ1 - doorZ0;
  const doorMidZ = (doorZ0 + doorZ1) * 0.5;
  for (let doorIdx = 0; doorIdx < 2; doorIdx++) {
    const side = doorIdx === 0 ? 1 : -1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';

    const dSkinGeo = bake(
      new THREE.BoxGeometry(0.085, beltY - (sillY + 0.48), doorLen, 2, 6, 8),
      side * (hw - 0.042),
      (beltY + sillY + 0.48) * 0.5,
      doorMidZ,
    );
    ensureWhiteColors(dSkinGeo);
    smoothCarBodyNormals(dSkinGeo, 72);
    const dSkin = new THREE.Mesh(dSkinGeo, mats.paintMaterial);
    dSkin.castShadow = true;
    dSkin.receiveShadow = true;
    doorGroup.add(dSkin);
    register(dSkin, true, doorTag);
    disposables.push(dSkinGeo);

    const addDoorDetail = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const g = bake(new THREE.BoxGeometry(w, h, d), x, y, z);
      const m = new THREE.Mesh(g, mat);
      doorGroup.add(m);
      register(m, false, doorTag);
      disposables.push(g);
    };
    // Door handle + dark belt trim + blue fleet decal corner
    addDoorDetail(0.032, 0.05, 0.22, side * (hw + 0.01), beltY - 0.22, doorZ0 + 0.24, blackPlasticMat);
    addDoorDetail(0.025, 0.055, doorLen * 0.96, side * (hw + 0.008), beltY - 0.02, doorMidZ, blackPlasticMat);
    addDoorDetail(0.02, 0.16, doorLen * 0.85, side * (hw + 0.006), sillY + 0.62, doorMidZ, fleetBlueMat);

    // Tall Euro door window with black surround + slight forward drop
    const wH = spec.cabinHeight - beltY - 0.14;
    addDoorDetail(0.035, wH * 0.86, doorLen * 0.86, side * (hw - 0.035), beltY + wH * 0.48, doorMidZ, mats.glassMat);
    addDoorDetail(0.055, 0.06, doorLen * 0.94, side * (hw - 0.035), spec.cabinHeight - 0.08, doorMidZ, blackPlasticMat);
    addDoorDetail(0.055, wH * 0.94, 0.075, side * (hw - 0.035), beltY + wH * 0.48, doorZ0 + 0.05, blackPlasticMat);
    addDoorDetail(0.055, wH * 0.94, 0.065, side * (hw - 0.035), beltY + wH * 0.48, doorZ1 - 0.05, blackPlasticMat);

    // Modern twin aerodynamic Euro side mirrors on sculpted upper & lower arms (exact silhouette from photo!)
    addDoorDetail(0.24, 0.045, 0.045, side * (hw + 0.13), beltY + wH * 0.72, doorZ1 - 0.12, blackPlasticMat);
    addDoorDetail(0.24, 0.045, 0.045, side * (hw + 0.13), beltY + wH * 0.24, doorZ1 - 0.12, blackPlasticMat);
    const mirShellGeo = createRoundedBoxGeo(0.11, 0.56, 0.13, 0.035, 4, 5, 3);
    mirShellGeo.translate(side * (hw + 0.24), beltY + wH * 0.48, doorZ1 - 0.14);
    const mirShell = new THREE.Mesh(mirShellGeo, blackPlasticMat);
    doorGroup.add(mirShell);
    register(mirShell, false, doorTag);
    disposables.push(mirShellGeo);
    addDoorDetail(0.08, 0.34, 0.015, side * (hw + 0.24), beltY + wH * 0.56, doorZ1 - 0.205, mats.chromeMat);
    addDoorDetail(0.08, 0.14, 0.015, side * (hw + 0.24), beltY + wH * 0.28, doorZ1 - 0.205, mats.chromeMat);
  }

  // 6. Tall Euro Sleeper Cab Upper Shell, Side Pillars, Sun-Visor, Curb Mirror & Curved Aero Roof Spoiler!
  const roofEdgeY = spec.cabinHeight - 0.06;
  const roofW = spec.width * 0.94;
  const roofInX = roofW * 0.5 - 0.04;
  const cabInX = hw - 0.055;
  const cabinMats = {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };
  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: roofInX,
      edgeY: roofEdgeY,
      crownY: 0.08,
      crownZ: 0.04,
      thickness: 0.075,
      cornerRound: 0.035,
      headlinerColor: 0x22262e,
    },
    cabinMats,
    register,
    disposables,
  );

  // Curved aerodynamic roof wind-deflector / spoiler matching the tall blue container trailer roof!
  const spoilerGeo = new THREE.BoxGeometry(spec.width * 0.92, 0.38, 1.56, 10, 4, 10);
  const sp = spoilerGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    let x = sp.getX(i);
    let y = sp.getY(i);
    const z = sp.getZ(i);
    const tFront = THREE.MathUtils.clamp((z + 0.78) / 1.56, 0, 1); // 0 = rear, 1 = front
    const curveDrop = Math.pow(tFront, 1.45) * 0.36;
    if (y > 0) y -= curveDrop;
    else y -= curveDrop * 0.12;
    x *= 1 - tFront * 0.06;
    sp.setXYZ(i, x, y + spec.cabinHeight + 0.18, z + 1.42);
  }
  ensureWhiteColors(spoilerGeo);
  smoothCarBodyNormals(spoilerGeo, 78);
  const spoilerMesh = new THREE.Mesh(spoilerGeo, mats.paintMaterial);
  spoilerMesh.castShadow = true;
  spoilerMesh.receiveShadow = true;
  bodyGroup.add(spoilerMesh);
  register(spoilerMesh, true);
  disposables.push(spoilerGeo);

  // Solid cab back wall + side sleeper panels + rear cab wind deflectors (exact profile from photo!)
  const backWallGeo = sculptRoundedBox(
    new THREE.BoxGeometry(spec.width * 0.98, spec.cabinHeight - (sillY + 0.36), 0.16, 10, 8, 3),
    spec.width * 0.98,
    spec.cabinHeight - (sillY + 0.36),
    0.16,
    { rx: 0.04, ry: 0.04, rz: 0.03 },
  );
  backWallGeo.translate(0, (spec.cabinHeight + sillY + 0.36) * 0.5, cabZ0);
  ensureWhiteColors(backWallGeo);
  const backWall = new THREE.Mesh(backWallGeo, mats.paintMaterial);
  backWall.castShadow = true;
  bodyGroup.add(backWall);
  register(backWall, true);
  disposables.push(backWallGeo);

  for (const sx of [-1, 1] as const) {
    // Solid sleeper side walls between cabZ0 and doorZ0
    const sWallGeo = bake(new THREE.BoxGeometry(0.10, spec.cabinHeight - beltY, doorZ0 - cabZ0, 1, 6, 4), sx * (hw - 0.05), (spec.cabinHeight + beltY) * 0.5, (cabZ0 + doorZ0) * 0.5);
    ensureWhiteColors(sWallGeo);
    const sWall = new THREE.Mesh(sWallGeo, mats.paintMaterial);
    sWall.castShadow = true;
    bodyGroup.add(sWall);
    register(sWall, true);
    disposables.push(sWallGeo);

    // Side cab vertical aero extender wings flanking the back wall
    addPart(0.05, spec.cabinHeight - 0.42, 0.24, sx * (hw - 0.02), (spec.cabinHeight + 0.55) * 0.5, cabZ0 - 0.12, mats.paintMaterial, true, 1, 4, 1, true);

    // Thick black Euro A-pillars
    const outHint = new THREE.Vector3(sx, 0, 0);
    makePillar(
      bodyGroup,
      new THREE.Vector3(sx * cabInX, beltY, cabZ1),
      new THREE.Vector3(sx * roofInX, roofEdgeY, spec.roofEndZ),
      0.095,
      0.095,
      blackPlasticMat,
      register,
      disposables,
      { outwardHint: outHint },
    );
  }

  // Dark upper windshield sun-visor + front curb/blind-spot mirror sticking out above windshield (exact photo detail!)
  const visorGeo = createRoundedBumperGeo(roofW + 0.08, 0.22, 0.26, 0.08, true, 14, 3, 3);
  visorGeo.rotateX(-0.22);
  visorGeo.translate(0, roofEdgeY - 0.02, spec.roofEndZ + 0.14);
  const visorMesh = new THREE.Mesh(visorGeo, blackPlasticMat);
  visorMesh.castShadow = true;
  bodyGroup.add(visorMesh);
  register(visorMesh);
  disposables.push(visorGeo);

  // Front ramp/curb mirror mounted on top-center-right above windshield
  addPart(0.04, 0.04, 0.28, -0.18, spec.cabinHeight + 0.02, spec.roofEndZ + 0.16, blackPlasticMat, false);
  const curbMirGeo = createRoundedBoxGeo(0.28, 0.12, 0.09, 0.03, 3, 2, 2);
  curbMirGeo.translate(-0.18, spec.cabinHeight - 0.04, spec.roofEndZ + 0.30);
  const curbMir = new THREE.Mesh(curbMirGeo, blackPlasticMat);
  bodyGroup.add(curbMir);
  register(curbMir);
  disposables.push(curbMirGeo);

  // Side curb/ramp mirror above passenger door (exact detail from schematic!)
  addPart(0.18, 0.035, 0.035, -(hw + 0.09), spec.cabinHeight - 0.12, doorZ1 - 0.34, blackPlasticMat, false);
  addPart(0.10, 0.10, 0.16, -(hw + 0.18), spec.cabinHeight - 0.14, doorZ1 - 0.34, blackPlasticMat, false);

  // Subtle amber roof clearance lamps
  for (const lx of [-0.66, 0.66]) {
    addPart(0.10, 0.05, 0.06, lx, spec.cabinHeight + 0.02, spec.roofEndZ + 0.02, mats.amberMat, false);
  }

  // Panoramic tall Euro windshield + wipers + dark rubber surround
  makeTrimBar(
    bodyGroup,
    new THREE.Vector3(-cabInX, beltY + 0.01, cabZ1),
    new THREE.Vector3(cabInX, beltY + 0.01, cabZ1),
    0.045,
    blackPlasticMat,
    register,
    disposables,
  );
  makeTrimBar(
    bodyGroup,
    new THREE.Vector3(-roofInX, roofEdgeY - 0.01, spec.roofEndZ),
    new THREE.Vector3(roofInX, roofEdgeY - 0.01, spec.roofEndZ),
    0.045,
    blackPlasticMat,
    register,
    disposables,
  );
  for (const wx of [-0.52, 0.24]) {
    makeTrimBar(
      bodyGroup,
      new THREE.Vector3(wx, beltY + 0.02, cabZ1 + 0.025),
      new THREE.Vector3(wx + 0.42, beltY + 0.56, cabZ1 - 0.08),
      0.022,
      blackPlasticMat,
      register,
      disposables,
    );
  }
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-(cabInX - 0.03), beltY + 0.01, cabZ1 + 0.01),
    new THREE.Vector3(cabInX - 0.03, beltY + 0.01, cabZ1 + 0.01),
    new THREE.Vector3(roofInX - 0.03, roofEdgeY - 0.01, spec.roofEndZ + 0.01),
    new THREE.Vector3(-(roofInX - 0.03), roofEdgeY - 0.01, spec.roofEndZ + 0.01),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, crackMat: mats.glassCrackMat },
  );

  // 7. Modern Euro Truck Interior (high floor right above steer axle, dual air-ride seats, wide steering wheel)
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.72,
      beltY,
      innerHalfWidth: hw - 0.08,
      frontZ: cabZ1 - 0.12,
      rearZ: cabZ0 + 0.12,
      dashZ: cabZ1 - 0.22,
      dashTopY: beltY - 0.02,
      seatFrontZ: 1.88,
      seatType: 'bucket',
      hasRearBench: false,
      hasConsole: true,
      steerX: 0.52,
      steerY: beltY - 0.04,
      steerZ: cabZ1 - 0.52,
      steerRadius: 0.22,
      steerTilt: 0.46,
      steerSpokes: 4,
      gaugeCount: 5,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.14,
      upholsteryHex: 0x2c313a,
      dashHex: 0x1a1e24,
      carpetHex: 0x14171c,
      gaugeGlowHex: 0x38bdf8,
      tallShifter: false,
      doorCardTargets: [
        { side: 1, zMin: doorZ0, zMax: doorZ1, target: doorGroups[0] },
        { side: -1, zMin: doorZ0, zMax: doorZ1, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  // Heavy underbody rails & compact under-cab turbo diesel engine bay
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'fordF150',
    0.04,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
    },
    register,
    disposables,
  );
  buildEngineBay(
    bodyGroup,
    spec,
    'fordF150',
    0.04,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
    },
    register,
    disposables,
  );

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}

