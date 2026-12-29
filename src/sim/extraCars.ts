import * as THREE from 'three';
import {
  BlueprintBuildResult,
  BlueprintMaterials,
  BlueprintPartTag,
  BlueprintRegisterFn,
} from './blueprintCars';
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
  createTireLatheGeo,
  sculptRoundedBox,
  smoothCarBodyNormals,
  softRoundEdgeDrop,
} from './modelGeometry';
import { SoftBodyLattice } from './softBody';
import { VehicleSpec } from './types';
import { buildDetailedUnderbody } from './underbodyBuilder';

function ensureWhiteColors(geo: THREE.BufferGeometry): void {
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function makeCabinMats(mats: BlueprintMaterials) {
  return {
    paintMaterial: mats.paintMaterial,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    glassMat: mats.glassMat,
    glassCrackMat: mats.glassCrackMat,
  };
}

// ============================================================================
// 1. V8 Muscle Car (Classic Fastback) — dedicated sculpted wide-hip silhouette
// ============================================================================
export function buildMuscleCarBody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 0.94
  const hl = spec.length * 0.5; // 2.37
  const sillY = -0.18;
  const beltY = spec.beltHeight; // 0.48
  const hoodY = spec.hoodHeight; // 0.44
  const trunkY = spec.trunkHeight; // 0.45
  const wb = spec.wheelBaseHalf; // 1.38
  const rArch = spec.wheelRadius + 0.068;

  // 1. Sculpted coke-bottle fastback hull with wide muscular haunches & smooth shoulder roll
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY + 0.04, spec.length - 0.14, 26, 12, 48);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5;
    const z = hp.getZ(i);
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.04), 0, 1);
    const ux = Math.abs(x) / hw;

    // Classic coke-bottle muscle contour: sculpted front fenders, cinched doors, flared rear haunches!
    let widthScale = 0.93;
    const frontBulge = Math.exp(-Math.pow((z - wb) / 0.62, 2)) * 0.055;
    const rearBulge = Math.exp(-Math.pow((z + wb) / 0.72, 2)) * 0.095;
    const doorWaist = Math.exp(-Math.pow((z + 0.04) / 0.52, 2)) * 0.032;
    widthScale = 0.92 + frontBulge + rearBulge - doorWaist;

    if (z > hl * 0.74) {
      const nt = (z - hl * 0.74) / (hl * 0.26);
      widthScale *= 1 - nt * nt * 0.11;
    } else if (z < -hl * 0.74) {
      const tt = (-hl * 0.74 - z) / (hl * 0.26);
      widthScale *= 1 - tt * tt * 0.12;
    }

    const rockerTuck = (1 - ny) * (1 - ny) * 0.115;
    const sideCurve = Math.sin(ny * Math.PI) * 0.125;
    x *= widthScale * (0.93 - rockerTuck + sideCurve);
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.18, 0.16, 0.56, 0.58, 0.068);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    y -= softRoundEdgeDrop(ux, 0.66, 0.078) * ny;

    // Long sculpted front hood basin & rear haunch kick-up
    if (z > spec.cabinEndZ) {
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
      const topY = THREE.MathUtils.lerp(beltY, hoodY - 0.01, Math.pow(t, 1.15));
      y -= Math.max(0, beltY - topY) * ny;
      if (z > spec.cabinEndZ + 0.12 && z < hl - 0.24 && ux < 0.7 && ny > 0.7) {
        y = sillY + 0.12;
      }
    } else if (z < -1.16) {
      const t = THREE.MathUtils.clamp((-1.16 - z) / (hl - 1.16), 0, 1);
      const topY = THREE.MathUtils.lerp(beltY + 0.02, trunkY, Math.pow(t, 1.2));
      y -= Math.max(0, beltY + 0.02 - topY) * ny;
    } else if (z >= -0.44 && z <= 0.42 && ny > 0.24) {
      // Open doorway cutout so detaching door reveals the cabin
      y = sillY + 0.13;
    } else if (z > -1.04 && z < spec.cabinEndZ - 0.06 && ux < 0.74 && ny > 0.7) {
      y = sillY + 0.13;
    }

    // Subtle muscle hip rise over rear axle
    if (z < -0.35 && z > -2.0 && ux > 0.55) {
      y += Math.exp(-Math.pow((z + wb) / 0.65, 2)) * 0.042 * ny;
    }

    // Curved wheel-arch cutouts
    if (ux > 0.6) {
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
  smoothCarBodyNormals(hullGeo, 70);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Flared sculpted wheel-arch lips
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.004, wz < 0 ? 0.05 : 0.036, 0.028, side, Math.PI * 0.9, 0.87, 16);
      flareGeo.translate(side * (wz < 0 ? hw * 0.97 : hw * 0.92), -0.02, wz);
      ensureWhiteColors(flareGeo);
      const flare = new THREE.Mesh(flareGeo, mats.paintMaterial);
      flare.castShadow = true;
      bodyGroup.add(flare);
      register(flare, true);
      disposables.push(flareGeo);
    }
  }

  // 2. Detachable long sculpted hood + curved supercharger blower scoop + contour racing stripes
  const hoodGroup = new THREE.Group();
  const hoodStartZ = spec.cabinEndZ + 0.03;
  const hoodLen = hl - 0.14 - hoodStartZ;
  const hoodGeo = new THREE.BoxGeometry(spec.width * 0.78, 0.034, hoodLen, 16, 2, 22);
  const hdp = hoodGeo.attributes.position;
  for (let i = 0; i < hdp.count; i++) {
    let hx = hdp.getX(i);
    const localY = hdp.getY(i);
    const hz = hdp.getZ(i) + hoodStartZ + hoodLen * 0.5;
    const ux = hx / Math.max(0.01, spec.width * 0.39);
    const t = THREE.MathUtils.clamp((hz - hoodStartZ) / (hl - hoodStartZ), 0, 1);
    const dy = THREE.MathUtils.lerp(beltY, hoodY - 0.01, Math.pow(t, 1.15));
    const cowlDome = Math.exp(-Math.pow(ux / 0.52, 4)) * 0.038 * Math.sin(t * Math.PI * 0.92);
    const sideRoll = softRoundEdgeDrop(Math.abs(ux), 0.78, 0.028);
    hx *= 1 - t * t * 0.06;
    hdp.setXYZ(i, hx, localY + dy + 0.014 + cowlDome - sideRoll, hz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 74);
  const hoodMesh = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hoodMesh.castShadow = true;
  hoodGroup.add(hoodMesh);
  register(hoodMesh, true, 'hood');
  disposables.push(hoodGeo);

  // Rounded blower scoop housing + twin chrome/red butterfly intakes (attached to hoodGroup!)
  const blowerGeo = sculptRoundedBox(
    new THREE.BoxGeometry(0.48, 0.145, 0.62, 8, 4, 10),
    0.48, 0.145, 0.62,
    { rx: 0.06, ry: 0.055, rz: 0.065, rearTaperX: 0.24, rearTaperY: 0.28 },
  );
  blowerGeo.translate(0, hoodY + 0.09, spec.length * 0.24);
  const blowerInGeo = createRoundedBoxGeo(0.4, 0.095, 0.12, 0.036, 6, 3, 3);
  blowerInGeo.translate(0, hoodY + 0.11, spec.length * 0.3);
  const blower = new THREE.Mesh(blowerGeo, mats.darkTrimMat);
  const blowerIn = new THREE.Mesh(blowerInGeo, mats.chromeMat);
  blower.castShadow = true;
  hoodGroup.add(blower, blowerIn);
  register(blower, false, 'hood');
  register(blowerIn, false, 'hood');
  disposables.push(blowerGeo, blowerInGeo);
  for (const ix of [-0.11, 0.11]) {
    const valGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.04, 12);
    valGeo.rotateX(Math.PI * 0.5);
    valGeo.translate(ix, hoodY + 0.11, spec.length * 0.315);
    const val = new THREE.Mesh(valGeo, mats.batteryRedMat);
    hoodGroup.add(val);
    register(val, false, 'hood');
    disposables.push(valGeo);
  }
  // Curved racing stripes hugging the hood crown
  for (const sx of [-0.18, 0.18]) {
    const stGeo = new THREE.BoxGeometry(0.15, 0.014, hoodLen * 0.92, 2, 1, 18);
    const sp = stGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sp.count; i++) {
      const sz = sp.getZ(i) + hoodStartZ + hoodLen * 0.49;
      const t = THREE.MathUtils.clamp((sz - hoodStartZ) / (hl - hoodStartZ), 0, 1);
      const dy = THREE.MathUtils.lerp(beltY, hoodY - 0.01, Math.pow(t, 1.15));
      const cowlDome = Math.exp(-Math.pow(sx / 0.39 / 0.52, 4)) * 0.038 * Math.sin(t * Math.PI * 0.92);
      sp.setY(i, sp.getY(i) + dy + 0.031 + cowlDome);
      sp.setZ(i, sz);
    }
    stGeo.translate(sx, 0, 0);
    stGeo.computeVertexNormals();
    const st = new THREE.Mesh(stGeo, mats.chromeMat);
    hoodGroup.add(st);
    register(st, false, 'hood');
    disposables.push(stGeo);
  }
  // Hood pins
  for (const sx of [-0.46, 0.46]) {
    const pinGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.018, 12);
    pinGeo.translate(sx, hoodY + 0.02, hl - 0.38);
    const pin = new THREE.Mesh(pinGeo, mats.chromeMat);
    hoodGroup.add(pin);
    register(pin, false, 'hood');
    disposables.push(pinGeo);
  }
  bodyGroup.add(hoodGroup);

  // 3. Sleek Fastback Greenhouse with curved roof, rounded pillars & louvers
  const bx = 0.72;
  const rx = 0.59;
  const roofEdgeY = spec.cabinHeight - 0.04;
  const cabinMats = makeCabinMats(mats);

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.044,
      crownZ: 0.024,
      thickness: 0.042,
      cornerRound: 0.06,
      headlinerColor: 0x1a1d22,
    },
    cabinMats,
    register,
    disposables,
  );

  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, spec.cabinEndZ), new THREE.Vector3(bx, beltY + 0.01, spec.cabinEndZ), 0.028, mats.chromeMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.028, mats.chromeMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx * 0.94, beltY + 0.02, spec.cabinStartZ), new THREE.Vector3(bx * 0.94, beltY + 0.02, spec.cabinStartZ), 0.028, mats.darkTrimMat, register, disposables);

  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.03, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(bx - 0.03, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(rx - 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.03, roofEdgeY - 0.01, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 8, segV: 4, renderOrder: 2, curveOut: 0.024, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(bx * 0.9 - 0.03, beltY + 0.02, spec.cabinStartZ + 0.01),
    new THREE.Vector3(-bx * 0.9 + 0.03, beltY + 0.02, spec.cabinStartZ + 0.01),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.01, spec.roofStartZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.01, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 8, segV: 5, renderOrder: 2, curveOut: 0.02, curveDir: new THREE.Vector3(0, 0.5, -0.86) },
  );

  // Sleek contoured fastback rear window louver slats
  for (let lv = 0; lv < 4; lv++) {
    const t = (lv + 0.6) / 4.8;
    const lz = THREE.MathUtils.lerp(spec.roofStartZ, spec.cabinStartZ, t);
    const ly = THREE.MathUtils.lerp(roofEdgeY - 0.015, beltY + 0.025, t);
    const slatW = THREE.MathUtils.lerp(rx * 1.65, bx * 1.56, t);
    const slatGeo = createRoundedBoxGeo(slatW, 0.018, 0.075, 0.007, 8, 2, 2);
    slatGeo.rotateX(0.28);
    slatGeo.translate(0, ly + 0.015, lz - 0.012);
    const slat = new THREE.Mesh(slatGeo, mats.darkTrimMat);
    bodyGroup.add(slat);
    register(slat);
    disposables.push(slatGeo);
  }

  // 2 Detachable Muscle Car Doors + teardrop mirrors + quarter glass
  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);

    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, spec.cabinEndZ), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.052, 0.06, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.44), new THREE.Vector3(side * rx, roofEdgeY, -0.42), 0.04, 0.048, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    makePillar(bodyGroup, new THREE.Vector3(side * bx * 0.94, beltY + 0.01, spec.cabinStartZ + 0.03), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.065, 0.16, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.01, 0.42), new THREE.Vector3(side * bx, beltY + 0.01, -0.44), 0.026, mats.chromeMat, register, disposables, outHint);

    // Sculpted waist-cinched door panel
    const dBotY = sillY + 0.12;
    const dGeo = new THREE.BoxGeometry(0.085, beltY - dBotY + 0.02, 0.86, 2, 8, 12);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5;
      const z = dp.getZ(i) - 0.01;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY + 0.04), 0, 1);
      const waist = Math.exp(-Math.pow((z + 0.04) / 0.52, 2)) * 0.032;
      const wScale = 0.92 + Math.exp(-Math.pow((z - wb) / 0.62, 2)) * 0.055 + Math.exp(-Math.pow((z + wb) / 0.72, 2)) * 0.095 - waist;
      const outerX = side * hw * wScale * (0.94 - (1 - ny) * (1 - ny) * 0.072 + Math.sin(ny * Math.PI) * 0.068);
      dp.setXYZ(i, outerX - side * (0.042 - side * lx), y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 70);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    const handleGeo = createRoundedBoxGeo(0.03, 0.024, 0.13, 0.01, 2, 2, 4);
    handleGeo.translate(side * (hw * 0.92), beltY - 0.09, -0.26);
    const mirGeo = createRoundedMirrorGeo(0.15, 0.082, 0.105, side);
    mirGeo.translate(side * (hw + 0.03), beltY + 0.085, 0.32);
    const mirArmGeo = createRoundedBoxGeo(0.11, 0.026, 0.038, 0.01, 3, 2, 2);
    mirArmGeo.translate(side * (hw - 0.08), beltY + 0.048, 0.32);
    ensureWhiteColors(mirGeo);
    const handle = new THREE.Mesh(handleGeo, mats.chromeMat);
    const mir = new THREE.Mesh(mirGeo, mats.paintMaterial);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    doorGroup.add(dMesh, handle, mir, mirArm);
    register(dMesh, true, doorTag);
    register(handle, false, doorTag);
    register(mir, true, doorTag);
    register(mirArm, false, doorTag);
    disposables.push(dGeo, handleGeo, mirGeo, mirArmGeo);

    // Door & rear quarter glass
    const fBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, spec.cabinEndZ - 0.02);
    const fBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -0.42);
    const fTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.014, -0.4);
    const fTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.014, spec.roofEndZ - 0.01);
    if (side > 0) {
      makeGlassQuad(doorGroup, fBL, fBR, fTR, fTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, fBR, fBL, fTL, fTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    }

    const qBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -0.45);
    const qBR = new THREE.Vector3(side * (bx * 0.94 - 0.01), beltY + 0.02, spec.cabinStartZ + 0.14);
    const qTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.014, spec.roofStartZ + 0.04);
    const qTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.014, -0.43);
    if (side > 0) {
      makeGlassQuad(bodyGroup, qBL, qBR, qTR, qTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(bodyGroup, qBR, qBL, qTL, qTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    }

    // Twin round chrome side-exit exhaust pipes
    const pipePts = [
      new THREE.Vector3(side * (hw * 0.88), -0.09, 0.34),
      new THREE.Vector3(side * (hw * 0.95), -0.09, 0.2),
      new THREE.Vector3(side * (hw * 0.96), -0.09, -0.62),
      new THREE.Vector3(side * (hw * 0.99), -0.09, -0.78),
    ];
    const sidePipeGeo = createSmoothTubeGeo(pipePts, 0.036, 14, 10);
    const sidePipe = new THREE.Mesh(sidePipeGeo, mats.chromeMat);
    sidePipe.castShadow = true;
    bodyGroup.add(sidePipe);
    register(sidePipe);
    disposables.push(sidePipeGeo);
  }

  // 4. Recessed classic muscle grille + quad round chrome-ringed headlights
  const gBackGeo = createRoundedBoxGeo(spec.width * 0.82, 0.22, 0.08, 0.025, 10, 3, 2);
  gBackGeo.translate(0, 0.19, hl - 0.08);
  const gSurroundGeo = createRoundedBumperGeo(spec.width * 0.86, 0.25, 0.09, 0.09, true, 16, 3, 2);
  gSurroundGeo.translate(0, 0.19, hl - 0.11);
  const gBack = new THREE.Mesh(gBackGeo, mats.darkTrimMat);
  const gSurround = new THREE.Mesh(gSurroundGeo, mats.chromeMat);
  bodyGroup.add(gSurround, gBack);
  register(gSurround);
  register(gBack);
  disposables.push(gBackGeo, gSurroundGeo);

  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.65, roughness: 0.1 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    for (const dx of [0.54, 0.72]) {
      const ringGeo = new THREE.TorusGeometry(0.078, 0.013, 8, 18);
      ringGeo.translate(side * dx, 0.19, hl - 0.03);
      const lensGeo = new THREE.SphereGeometry(0.074, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.4);
      lensGeo.rotateX(Math.PI * 0.5);
      lensGeo.scale(1, 1, 0.4);
      lensGeo.translate(side * dx, 0.19, hl - 0.042);
      const ring = new THREE.Mesh(ringGeo, mats.chromeMat);
      const lens = new THREE.Mesh(lensGeo, hMat);
      bodyGroup.add(ring, lens);
      register(ring);
      register(lens);
      disposables.push(ringGeo, lensGeo);
    }
  }

  // 5. Classic triple-bar glowing red muscle taillights + sculpted airfoil ducktail spoiler
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xef4444, emissiveIntensity: 0.65, roughness: 0.18 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
  brakeLightMaterials.push(tailMat, tailMat);
  reverseLightMaterials.push(revMat, revMat);
  disposables.push(tailMat, revMat);

  const rearPanelGeo = createRoundedBoxGeo(spec.width * 0.86, 0.22, 0.07, 0.024, 10, 3, 2);
  rearPanelGeo.translate(0, 0.2, -hl + 0.08);
  const rearPanel = new THREE.Mesh(rearPanelGeo, mats.darkTrimMat);
  bodyGroup.add(rearPanel);
  register(rearPanel);
  disposables.push(rearPanelGeo);
  for (const side of [-1, 1]) {
    for (let bar = 0; bar < 3; bar++) {
      const bGeo = createRoundedBoxGeo(0.065, 0.145, 0.045, 0.015, 2, 3, 2);
      bGeo.translate(side * (0.44 + bar * 0.12), 0.2, -hl + 0.048);
      const bMesh = new THREE.Mesh(bGeo, tailMat);
      bodyGroup.add(bMesh);
      register(bMesh);
      disposables.push(bGeo);
    }
    const rGeo = createRoundedBoxGeo(0.11, 0.052, 0.04, 0.012, 3, 2, 2);
    rGeo.translate(side * 0.24, 0.18, -hl + 0.048);
    const rMesh = new THREE.Mesh(rGeo, revMat);
    bodyGroup.add(rMesh);
    register(rMesh);
    disposables.push(rGeo);
  }

  // Smooth curved airfoil ducktail spoiler
  const duckGeo = createAirfoilWingGeo(spec.width * 0.9, 0.26, 0.058, 0.028, 0.08, 0.01);
  duckGeo.rotateX(-0.55);
  duckGeo.translate(0, trunkY + 0.06, -hl + 0.2);
  const duck = new THREE.Mesh(duckGeo, mats.darkTrimMat);
  duck.castShadow = true;
  bodyGroup.add(duck);
  register(duck);
  disposables.push(duckGeo);

  // 6. Curved wrap-around chrome front & rear bumpers + front chin spoiler
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const fBumpGeo = createRoundedBumperGeo(spec.width * 0.96, 0.13, 0.15, 0.12, true, 20, 4, 4);
  fBumpGeo.translate(0, 0.02, hl - 0.02);
  const fChinGeo = createRoundedBumperGeo(spec.width * 0.92, 0.065, 0.22, 0.13, true, 18, 3, 3);
  fChinGeo.translate(0, -0.095, hl - 0.02);
  const fPlateGeo = new THREE.PlaneGeometry(0.4, 0.1);
  fPlateGeo.translate(0, 0.02, hl + 0.062);
  const fB = new THREE.Mesh(fBumpGeo, mats.chromeMat);
  fB.castShadow = true;
  const fC = new THREE.Mesh(fChinGeo, mats.darkTrimMat);
  const fPlate = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fB, fC, fPlate);
  register(fB);
  register(fC);
  register(fPlate);

  const rBumpGeo = createRoundedBumperGeo(spec.width * 0.98, 0.135, 0.15, 0.12, false, 20, 4, 4);
  rBumpGeo.translate(0, 0.02, -hl + 0.03);
  const rPlateGeo = new THREE.PlaneGeometry(0.4, 0.1);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.02, -hl - 0.052);
  const rB = new THREE.Mesh(rBumpGeo, mats.chromeMat);
  rB.castShadow = true;
  const rPlate = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rB, rPlate);
  register(rB);
  register(rPlate);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(fBumpGeo, fChinGeo, fPlateGeo, rBumpGeo, rPlateGeo);

  // 7. Interior, underbody & V8 engine bay
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: -0.06,
      beltY,
      innerHalfWidth: 0.72,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: -1.02,
      dashZ: 0.24,
      dashTopY: beltY + 0.03,
      seatFrontZ: -0.22,
      seatType: 'bucket',
      hasRearBench: true,
      rearBenchZ: -0.82,
      hasConsole: true,
      steerX: 0.32,
      steerY: beltY + 0.04,
      steerZ: 0.04,
      steerRadius: 0.155,
      steerTilt: 0.32,
      steerSpokes: 3,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.075,
      upholsteryHex: 0x2a2420,
      dashHex: 0x16181c,
      carpetHex: 0x141518,
      accentHex: 0xdc2626,
      gaugeGlowHex: 0xf59e0b,
      doorCardTargets: [
        { side: 1, zMin: -0.44, zMax: 0.42, target: doorGroups[0] },
        { side: -1, zMin: -0.44, zMax: 0.42, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  buildDetailedUnderbody(bodyGroup, spec, 'fordF150', sillY, {
    chassisMetalMat: mats.chassisMetalMat,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
  }, register, disposables);

  buildEngineBay(bodyGroup, spec, 'fordF150', sillY, {
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    chassisMetalMat: mats.chassisMetalMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
    radiatorMat: mats.radiatorMat,
    batteryRedMat: mats.batteryRedMat,
    amberMat: mats.amberMat,
  }, register, disposables);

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
// 2. Rugged 4x4 SUV (Внедорожник 4×4) — dedicated smooth full-body SUV shell
// ============================================================================
export function buildSuvBody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 0.99
  const hl = spec.length * 0.5; // 2.41
  const sillY = 0.04;
  const beltY = spec.beltHeight; // 0.82
  const hoodY = spec.hoodHeight; // 0.76
  const wb = spec.wheelBaseHalf; // 1.44
  const rArch = spec.wheelRadius + 0.082;

  // 1. Continuous sculpted SUV lower hull with rounded corners, tumblehome & arch cutouts
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY, spec.length - 0.14, 24, 12, 46);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5;
    const z = hp.getZ(i);
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
    const ux = Math.abs(x) / hw;

    // Sculpted modern crossover SUV shoulder curvature, rocker tuck & 3D rounded nose/tail
    const rockerTuck = (1 - ny) * (1 - ny) * 0.105;
    const sideCrown = Math.sin(ny * Math.PI) * 0.078;
    const topTumble = ny > 0.58 ? Math.pow((ny - 0.58) / 0.42, 2) * 0.082 : 0;
    x *= 1 - rockerTuck - topTumble + sideCrown;
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.18, 0.15, 0.58, 0.60, 0.066);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    y -= softRoundEdgeDrop(ux, 0.66, 0.078) * ny;

    if (z > spec.cabinEndZ) {
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
      const topY = THREE.MathUtils.lerp(beltY, hoodY, Math.pow(t, 1.1));
      y -= Math.max(0, beltY - topY) * ny;
      if (z > spec.cabinEndZ + 0.1 && z < hl - 0.24 && ux < 0.74 && ny > 0.72) {
        y = sillY + 0.14;
      }
    } else if (z >= -0.22 && z <= 0.68 && ny > 0.24) {
      y = sillY + 0.16;
    } else if (z > spec.cabinStartZ + 0.12 && z < spec.cabinEndZ - 0.06 && ux < 0.8 && ny > 0.7) {
      y = sillY + 0.16;
    }

    if (ux > 0.6) {
      for (const wz of [wb, -wb]) {
        const dz = Math.abs(z - wz);
        if (dz < rArch) {
          const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.88;
          const archTop = 0.06 + archH;
          if (y < archTop) y = archTop;
        }
      }
    }
    hp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(hullGeo);
  smoothCarBodyNormals(hullGeo, 68);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Rugged flared matte arch cladding & tubular rock sliders
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.004, 0.052, 0.036, side, Math.PI * 0.9, 0.88, 16);
      flareGeo.translate(side * (hw - 0.015), 0.06, wz);
      const flare = new THREE.Mesh(flareGeo, mats.darkTrimMat);
      flare.castShadow = true;
      bodyGroup.add(flare);
      register(flare);
      disposables.push(flareGeo);
    }
    const sliderGeo = createSmoothTubeGeo(
      [
        new THREE.Vector3(side * (hw - 0.06), sillY + 0.06, wb - rArch - 0.08),
        new THREE.Vector3(side * (hw + 0.04), sillY + 0.06, wb - rArch - 0.2),
        new THREE.Vector3(side * (hw + 0.04), sillY + 0.06, -wb + rArch + 0.2),
        new THREE.Vector3(side * (hw - 0.06), sillY + 0.06, -wb + rArch + 0.08),
      ],
      0.032, 12, 8,
    );
    const slider = new THREE.Mesh(sliderGeo, mats.darkTrimMat);
    slider.castShadow = true;
    bodyGroup.add(slider);
    register(slider);
    disposables.push(sliderGeo);
  }

  // 2. Crowned hood inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodLen = hl - 0.14 - spec.cabinEndZ;
  const hoodGeo = new THREE.BoxGeometry(spec.width * 0.9, 0.042, hoodLen, 16, 2, 18);
  const hdp = hoodGeo.attributes.position;
  for (let i = 0; i < hdp.count; i++) {
    let hx = hdp.getX(i);
    const localY = hdp.getY(i);
    const hz = hdp.getZ(i) + spec.cabinEndZ + hoodLen * 0.5;
    const ux = hx / Math.max(0.01, spec.width * 0.45);
    const ht = THREE.MathUtils.clamp((hz - spec.cabinEndZ) / hoodLen, 0, 1);
    const dome = Math.exp(-Math.pow(hx / 0.45, 4)) * 0.04;
    const crown = Math.max(0, 1 - ux * ux * 0.85) * 0.025;
    const sideRoll = softRoundEdgeDrop(Math.abs(ux), 0.78, 0.03);
    const frontDrop = ht > 0.84 ? Math.pow((ht - 0.84) / 0.16, 2) * 0.045 : 0;
    hx *= 1 - ht * ht * 0.05;
    hdp.setXYZ(i, hx, localY + hoodY + 0.02 + dome + crown - sideRoll - frontDrop, hz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 74);
  const hood = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hood.castShadow = true;
  hoodGroup.add(hood);
  bodyGroup.add(hoodGroup);
  register(hood, true, 'hood');
  disposables.push(hoodGeo);

  // 3. Full-Length Smooth SUV Greenhouse with rounded A/B/C/D pillars & flush panoramic glass
  const bx = hw * 0.91;
  const rx = hw * 0.8;
  const roofEdgeY = spec.cabinHeight - 0.045;
  const cabinMats = makeCabinMats(mats);

  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: spec.roofStartZ,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.052,
      crownZ: 0.024,
      thickness: 0.052,
      cornerRound: 0.042,
      headlinerColor: 0x2c3036,
    },
    cabinMats,
    register,
    disposables,
  );

  // Windshield & rear tailgate hatch glass
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, spec.cabinEndZ), new THREE.Vector3(bx, beltY + 0.01, spec.cabinEndZ), 0.032, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.032, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx * 0.94, beltY + 0.01, spec.cabinStartZ), new THREE.Vector3(bx * 0.94, beltY + 0.01, spec.cabinStartZ), 0.032, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofStartZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofStartZ), 0.032, mats.darkTrimMat, register, disposables);

  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.04, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(bx - 0.04, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: 0.018, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(bx * 0.94 - 0.04, beltY + 0.01, spec.cabinStartZ),
    new THREE.Vector3(-bx * 0.94 + 0.04, beltY + 0.01, spec.cabinStartZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.015, spec.roofStartZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.015, spec.roofStartZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: 0.015, curveDir: new THREE.Vector3(0, 0, -1) },
  );

  // Sleek tubular expedition roof rack + rounded LED rally light bar
  const ledMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3cf, emissiveIntensity: 1.45, roughness: 0.14 });
  disposables.push(ledMat);
  for (const side of [-1, 1] as const) {
    const rackPts = [
      new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.04, spec.roofEndZ - 0.16),
      new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.125, spec.roofEndZ - 0.28),
      new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.13, -0.7),
      new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.125, spec.roofStartZ + 0.28),
      new THREE.Vector3(side * (rx * 0.8), roofEdgeY + 0.04, spec.roofStartZ + 0.14),
    ];
    const rackGeo = createSmoothTubeGeo(rackPts, 0.025, 16, 8);
    const rack = new THREE.Mesh(rackGeo, mats.darkTrimMat);
    rack.castShadow = true;
    bodyGroup.add(rack);
    register(rack);
    disposables.push(rackGeo);
  }
  for (const cz of [spec.roofEndZ - 0.45, -0.7, spec.roofStartZ + 0.42]) {
    const barGeo = createRoundedBoxGeo(rx * 1.62, 0.032, 0.046, 0.012, 6, 2, 2);
    barGeo.translate(0, roofEdgeY + 0.128, cz);
    const bar = new THREE.Mesh(barGeo, mats.darkTrimMat);
    bodyGroup.add(bar);
    register(bar);
    disposables.push(barGeo);
  }
  const lightPodGeo = createRoundedBoxGeo(spec.width * 0.56, 0.072, 0.088, 0.025, 8, 3, 3);
  lightPodGeo.translate(0, roofEdgeY + 0.14, spec.roofEndZ - 0.12);
  const lightLensGeo = createRoundedBoxGeo(spec.width * 0.5, 0.042, 0.028, 0.012, 6, 2, 2);
  lightLensGeo.translate(0, roofEdgeY + 0.14, spec.roofEndZ - 0.072);
  const lightPod = new THREE.Mesh(lightPodGeo, mats.darkTrimMat);
  const lightLens = new THREE.Mesh(lightLensGeo, ledMat);
  bodyGroup.add(lightPod, lightLens);
  register(lightPod);
  register(lightLens);
  disposables.push(lightPodGeo, lightLensGeo);

  // 2 Detachable Front Doors + Flush Rear Side Windows + Rounded Pillars
  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);

    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, spec.cabinEndZ), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.064, 0.072, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.22), new THREE.Vector3(side * rx, roofEdgeY, -0.22), 0.056, 0.095, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -1.06), new THREE.Vector3(side * rx, roofEdgeY, -1.06), 0.054, 0.088, mats.darkTrimMat, register, disposables, { outwardHint: outHint });
    makePillar(bodyGroup, new THREE.Vector3(side * bx * 0.94, beltY - 0.02, spec.cabinStartZ + 0.04), new THREE.Vector3(side * rx, roofEdgeY, spec.roofStartZ), 0.078, 0.16, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });

    // Front door skin
    const dBotY = sillY + 0.14;
    const dGeo = new THREE.BoxGeometry(0.1, beltY - dBotY, 0.9, 2, 8, 12);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5;
      const z = dp.getZ(i) + 0.23;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
      const outerX = side * hw * (1 - (1 - ny) * (1 - ny) * 0.062 - (ny > 0.65 ? Math.pow((ny - 0.65) / 0.35, 2) * 0.042 : 0) + Math.sin(ny * Math.PI) * 0.038);
      dp.setXYZ(i, outerX - side * (0.05 - side * lx), y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 70);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    const mirGeo = createRoundedMirrorGeo(0.18, 0.12, 0.11, side);
    mirGeo.translate(side * (hw + 0.08), beltY + 0.11, 0.56);
    const mirArmGeo = createRoundedBoxGeo(0.12, 0.034, 0.048, 0.012, 3, 2, 2);
    mirArmGeo.translate(side * (hw - 0.03), beltY + 0.06, 0.56);
    const handleGeo = createRoundedBoxGeo(0.032, 0.032, 0.16, 0.012, 2, 2, 4);
    handleGeo.translate(side * (hw + 0.005), beltY - 0.14, -0.06);
    const mir = new THREE.Mesh(mirGeo, mats.darkTrimMat);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    const handle = new THREE.Mesh(handleGeo, mats.darkTrimMat);
    doorGroup.add(dMesh, mir, mirArm, handle);
    register(dMesh, true, doorTag);
    register(mir, false, doorTag);
    register(mirArm, false, doorTag);
    register(handle, false, doorTag);
    disposables.push(dGeo, mirGeo, mirArmGeo, handleGeo);

    // Front door, mid passenger & rear cargo glass quads
    const dBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, 0.68);
    const dBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -0.2);
    const dTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, -0.2);
    const dTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, spec.roofEndZ - 0.01);
    const mBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -0.25);
    const mBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -1.04);
    const mTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, -1.04);
    const mTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, -0.25);
    const cBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, -1.09);
    const cBR = new THREE.Vector3(side * (bx * 0.94 - 0.01), beltY + 0.015, spec.cabinStartZ + 0.08);
    const cTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, spec.roofStartZ + 0.04);
    const cTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, -1.09);
    if (side > 0) {
      makeGlassQuad(doorGroup, dBL, dBR, dTR, dTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
      makeGlassQuad(bodyGroup, mBL, mBR, mTR, mTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
      makeGlassQuad(bodyGroup, cBL, cBR, cTR, cTL, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, dBR, dBL, dTL, dTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
      makeGlassQuad(bodyGroup, mBR, mBL, mTL, mTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
      makeGlassQuad(bodyGroup, cBR, cBL, cTL, cTR, mats.glassMat, register, disposables, { segU: 4, segV: 3, renderOrder: 2 });
    }
  }

  // 4. Rounded SUV grille & LED/halogen headlamps
  const gFrameGeo = createRoundedBoxGeo(spec.width * 0.88, 0.34, 0.08, 0.032, 12, 4, 2);
  gFrameGeo.translate(0, 0.5, hl - 0.08);
  const gBackGeo = createRoundedBoxGeo(spec.width * 0.58, 0.28, 0.085, 0.02, 8, 3, 2);
  gBackGeo.translate(0, 0.5, hl - 0.075);
  const gFrame = new THREE.Mesh(gFrameGeo, mats.darkTrimMat);
  const gBack = new THREE.Mesh(gBackGeo, mats.chassisMetalMat);
  bodyGroup.add(gFrame, gBack);
  register(gFrame);
  register(gBack);
  disposables.push(gFrameGeo, gBackGeo);

  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.55, roughness: 0.14 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const hlGeo = createRoundedBoxGeo(0.24, 0.16, 0.075, 0.028, 4, 3, 2);
    hlGeo.translate(side * 0.68, 0.52, hl - 0.055);
    const turnGeo = createRoundedBoxGeo(0.22, 0.065, 0.075, 0.018, 4, 2, 2);
    turnGeo.translate(side * 0.68, 0.36, hl - 0.055);
    const hlM = new THREE.Mesh(hlGeo, hMat);
    const turnM = new THREE.Mesh(turnGeo, mats.amberMat);
    bodyGroup.add(hlM, turnM);
    register(hlM);
    register(turnM);
    disposables.push(hlGeo, turnGeo);
  }

  // Rear vertical SUV taillights
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const tMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.55, roughness: 0.2 });
    const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
    brakeLightMaterials.push(tMat);
    reverseLightMaterials.push(rMat);
    disposables.push(tMat, rMat);
    const tlGeo = createRoundedBoxGeo(0.11, 0.38, 0.075, 0.024, 3, 4, 2);
    tlGeo.translate(side * (hw - 0.09), 0.5, -hl + 0.065);
    const revGeo = createRoundedBoxGeo(0.08, 0.08, 0.078, 0.016, 2, 2, 2);
    revGeo.translate(side * (hw - 0.09), 0.34, -hl + 0.062);
    const tlM = new THREE.Mesh(tlGeo, tMat);
    const revM = new THREE.Mesh(revGeo, rMat);
    bodyGroup.add(tlM, revM);
    register(tlM);
    register(revM);
    disposables.push(tlGeo, revGeo);
  }

  // Detailed contoured rear-mounted full-size spare tire (createTireLatheGeo!)
  const spTireGeo = createTireLatheGeo(spec.wheelRadius * 0.85, spec.wheelRadius * 0.44, 0.24, 24);
  spTireGeo.rotateY(Math.PI * 0.5);
  spTireGeo.translate(0, beltY - 0.04, -hl - 0.08);
  const spRimGeo = new THREE.CylinderGeometry(spec.wheelRadius * 0.45, spec.wheelRadius * 0.45, 0.22, 18);
  spRimGeo.rotateX(Math.PI * 0.5);
  spRimGeo.translate(0, beltY - 0.04, -hl - 0.08);
  const spMesh = new THREE.Mesh(spTireGeo, mats.darkTrimMat);
  const spRim = new THREE.Mesh(spRimGeo, mats.chromeMat);
  spMesh.castShadow = true;
  bodyGroup.add(spMesh, spRim);
  register(spMesh);
  register(spRim);
  disposables.push(spTireGeo, spRimGeo);

  // 5. Rounded wrap-around steel bumpers + tubular bull bar
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const fBumpGeo = createRoundedBumperGeo(spec.width * 0.99, 0.24, 0.2, 0.13, true, 20, 4, 4);
  fBumpGeo.translate(0, 0.18, hl - 0.01);
  const fPlateGeo = new THREE.PlaneGeometry(0.42, 0.12);
  fPlateGeo.translate(0, 0.18, hl + 0.095);
  const fB = new THREE.Mesh(fBumpGeo, mats.darkTrimMat);
  fB.castShadow = true;
  const fPlate = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fB, fPlate);
  register(fB);
  register(fPlate);

  // Tubular steel bull-bar arch
  const bullGeo = createSmoothTubeGeo(
    [
      new THREE.Vector3(-0.56, 0.24, hl + 0.08),
      new THREE.Vector3(-0.52, 0.68, hl + 0.14),
      new THREE.Vector3(0, 0.72, hl + 0.16),
      new THREE.Vector3(0.52, 0.68, hl + 0.14),
      new THREE.Vector3(0.56, 0.24, hl + 0.08),
    ],
    0.036, 18, 8,
  );
  const bullCrossGeo = createSmoothTubeGeo(
    [new THREE.Vector3(-0.54, 0.48, hl + 0.12), new THREE.Vector3(0.54, 0.48, hl + 0.12)],
    0.026, 8, 6,
  );
  const bull = new THREE.Mesh(bullGeo, mats.darkTrimMat);
  const bullCross = new THREE.Mesh(bullCrossGeo, mats.chromeMat);
  bull.castShadow = true;
  frontBumperGroup.add(bull, bullCross);
  register(bull);
  register(bullCross);
  disposables.push(bullGeo, bullCrossGeo);

  const rBumpGeo = createRoundedBumperGeo(spec.width * 0.99, 0.22, 0.22, 0.12, false, 20, 4, 4);
  rBumpGeo.translate(0, 0.16, -hl + 0.01);
  const rPlateGeo = new THREE.PlaneGeometry(0.42, 0.12);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.16, -hl - 0.105);
  const rB = new THREE.Mesh(rBumpGeo, mats.darkTrimMat);
  rB.castShadow = true;
  const rPlate = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rB, rPlate);
  register(rB);
  register(rPlate);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(fBumpGeo, fPlateGeo, rBumpGeo, rPlateGeo);

  // 6. Interior, underbody & V8 engine bay
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.18,
      beltY,
      innerHalfWidth: 0.85,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: spec.cabinStartZ + 0.14,
      dashZ: spec.cabinEndZ - 0.26,
      dashTopY: beltY + 0.04,
      seatFrontZ: -0.02,
      seatType: 'bucket',
      hasRearBench: true,
      rearBenchZ: -0.92,
      hasConsole: true,
      steerX: 0.4,
      steerY: beltY + 0.11,
      steerZ: spec.cabinEndZ - 0.48,
      steerRadius: 0.175,
      steerTilt: 0.36,
      steerSpokes: 3,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.09,
      upholsteryHex: 0x3b332b,
      dashHex: 0x1e2126,
      carpetHex: 0x181a1f,
      gaugeGlowHex: 0x34d399,
      tallShifter: true,
      dualTransferLever: true,
      doorCardTargets: [
        { side: 1, zMin: -0.22, zMax: 0.68, target: doorGroups[0] },
        { side: -1, zMin: -0.22, zMax: 0.68, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  buildDetailedUnderbody(bodyGroup, spec, 'fordF150', sillY, {
    chassisMetalMat: mats.chassisMetalMat,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
  }, register, disposables);

  buildEngineBay(bodyGroup, spec, 'fordF150', sillY, {
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    chassisMetalMat: mats.chassisMetalMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
    radiatorMat: mats.radiatorMat,
    batteryRedMat: mats.batteryRedMat,
    amberMat: mats.amberMat,
  }, register, disposables);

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
// 3. Heavy Cargo Van (Фургон Heavy) — dedicated rounded-shoulder commercial van
// ============================================================================
export function buildVanBody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  mats: BlueprintMaterials,
  register: BlueprintRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): BlueprintBuildResult {
  const hw = spec.width * 0.5; // 1.03
  const hl = spec.length * 0.5; // 2.68
  const sillY = 0.04;
  const beltY = spec.beltHeight; // 0.86
  const hoodY = spec.hoodHeight; // 0.78
  const wb = spec.wheelBaseHalf; // 1.66
  const rArch = spec.wheelRadius + 0.08;

  // 1. Sleek rounded lower van hull running continuously from rear bumper to short aero nose
  const hullGeo = new THREE.BoxGeometry(spec.width, beltY - sillY, spec.length - 0.12, 24, 12, 48);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    let y = hp.getY(i) + (beltY + sillY) * 0.5;
    const z = hp.getZ(i);
    const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
    const ux = Math.abs(x) / hw;

    // Smoothly contoured aero van flanks, rounded nose wrap & curved rear corners
    x *= 1 - (1 - ny) * (1 - ny) * 0.078 + Math.sin(ny * Math.PI) * 0.062;
    const wrapped = applyHullCornerWrap(x, y, z, hw, hl, ny, 0.20, 0.11, 0.62, 0.68, 0.062);
    x = wrapped.x;
    y = wrapped.y;
    const zW = wrapped.z;
    y -= softRoundEdgeDrop(ux, 0.70, 0.068) * ny;

    if (z > spec.cabinEndZ) {
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (hl - spec.cabinEndZ), 0, 1);
      const topY = THREE.MathUtils.lerp(beltY, hoodY - 0.08, Math.pow(t, 1.35));
      y -= Math.max(0, beltY - topY) * ny;
      if (z > spec.cabinEndZ + 0.08 && z < hl - 0.22 && ux < 0.76 && ny > 0.7) {
        y = sillY + 0.14;
      }
    } else if (z >= 0.42 && z <= 1.48 && ny > 0.24) {
      // Open front cab doorway
      y = sillY + 0.16;
    } else if (z > spec.cabinStartZ + 0.12 && z < spec.cabinEndZ - 0.06 && ux < 0.8 && ny > 0.7) {
      y = sillY + 0.16;
    }

    if (ux > 0.62) {
      for (const wz of [wb, -wb]) {
        const dz = Math.abs(z - wz);
        if (dz < rArch) {
          const archH = Math.sqrt(Math.max(0, rArch * rArch - dz * dz)) * 0.88;
          const archTop = 0.06 + archH;
          if (y < archTop) y = archTop;
        }
      }
    }
    hp.setXYZ(i, x, y, zW);
  }
  ensureWhiteColors(hullGeo);
  smoothCarBodyNormals(hullGeo, 68);
  const hull = new THREE.Mesh(hullGeo, mats.paintMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);
  register(hull, true);
  disposables.push(hullGeo);

  // Molded dark side cladding strip & subtle wheel-arch flares
  for (const side of [-1, 1] as const) {
    for (const wz of [wb, -wb]) {
      const flareGeo = createFenderFlareGeo(rArch - 0.004, 0.036, 0.028, side, Math.PI * 0.88, 0.88, 16);
      flareGeo.translate(side * (hw - 0.014), 0.06, wz);
      const flare = new THREE.Mesh(flareGeo, mats.darkTrimMat);
      bodyGroup.add(flare);
      register(flare);
      disposables.push(flareGeo);
    }
    const trimGeo = createRoundedBoxGeo(0.038, 0.12, spec.length * 0.56, 0.014, 2, 3, 12);
    trimGeo.translate(side * (hw + 0.002), 0.42, -0.92);
    const trim = new THREE.Mesh(trimGeo, mats.darkTrimMat);
    bodyGroup.add(trim);
    register(trim);
    disposables.push(trimGeo);
  }

  // 2. Sculpted sloped short aero hood inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodLen = hl - 0.12 - spec.cabinEndZ;
  const hoodGeo = new THREE.BoxGeometry(spec.width * 0.88, 0.038, hoodLen, 16, 2, 14);
  const hdp = hoodGeo.attributes.position;
  for (let i = 0; i < hdp.count; i++) {
    let hx = hdp.getX(i);
    const localY = hdp.getY(i);
    const hz = hdp.getZ(i) + spec.cabinEndZ + hoodLen * 0.5;
    const ux = hx / Math.max(0.01, spec.width * 0.44);
    const t = THREE.MathUtils.clamp((hz - spec.cabinEndZ) / hoodLen, 0, 1);
    const dy = THREE.MathUtils.lerp(beltY, hoodY - 0.08, Math.pow(t, 1.35));
    const crown = Math.max(0, 1 - ux * ux * 0.88) * 0.03;
    const sideRoll = softRoundEdgeDrop(Math.abs(ux), 0.78, 0.028);
    hx *= 1 - t * t * 0.095;
    hdp.setXYZ(i, hx, localY + dy + 0.015 + crown - sideRoll, hz);
  }
  ensureWhiteColors(hoodGeo);
  smoothCarBodyNormals(hoodGeo, 74);
  const hood = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hood.castShadow = true;
  hoodGroup.add(hood);
  bodyGroup.add(hoodGroup);
  register(hood, true, 'hood');
  disposables.push(hoodGeo);

  // 3. Smooth Rounded High-Roof Cargo Body Shell (NO brick box!)
  const bx = hw * 0.96;
  const rx = hw * 0.84;
  const roofEdgeY = spec.cabinHeight - 0.05;
  const cargoZ0 = -hl + 0.08;
  const cargoZ1 = 0.42;
  const cargoLen = cargoZ1 - cargoZ0;
  const cargoMidZ = (cargoZ0 + cargoZ1) * 0.5;
  const upperH = spec.cabinHeight - beltY;

  const cargoShellGeo = new THREE.BoxGeometry(spec.width * 0.97, upperH, cargoLen, 16, 10, 26);
  const cp = cargoShellGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    let x = cp.getX(i);
    let y = cp.getY(i) + beltY + upperH * 0.5;
    const z = cp.getZ(i) + cargoMidZ;
    const ny = THREE.MathUtils.clamp((y - beltY) / upperH, 0, 1);
    const ux = Math.abs(x) / hw;

    // Smoothly inward-tapered upper van walls & rounded roof cant rails
    const tumble = ny * ny * 0.115;
    const flankCrown = Math.sin(ny * Math.PI) * 0.026;
    x *= 1 - tumble + flankCrown;
    // Softly bevel upper side roof rails
    const railDrop = softRoundEdgeDrop(ux, 0.72, 0.095) * ny;
    // Gentle center roof crown + rear corner rounding
    const roofCrown = ny > 0.7 ? Math.max(0, 1 - ux * ux * 0.85) * 0.048 * (ny - 0.7) / 0.3 : 0;
    y += roofCrown - railDrop;
    if (z < cargoZ0 + 0.28) {
      const rt = (cargoZ0 + 0.28 - z) / 0.28;
      x *= 1 - rt * rt * 0.04;
    }
    cp.setXYZ(i, x, y, z);
  }
  ensureWhiteColors(cargoShellGeo);
  smoothCarBodyNormals(cargoShellGeo, 72);
  const cargoShell = new THREE.Mesh(cargoShellGeo, mats.paintMaterial);
  cargoShell.castShadow = true;
  cargoShell.receiveShadow = true;
  bodyGroup.add(cargoShell);
  register(cargoShell, true);
  disposables.push(cargoShellGeo);

  // Recessed sliding door track, double rear door seam, rounded rear tinted windows & low-profile roof vent
  const trackGeo = createRoundedBoxGeo(0.032, 0.04, cargoLen * 0.56, 0.01, 2, 2, 8);
  trackGeo.translate(-hw * 0.99, beltY + 0.08, cargoMidZ - 0.24);
  const seamGeo = createRoundedBoxGeo(0.038, upperH * 0.92 + 0.52, 0.035, 0.01, 2, 6, 2);
  seamGeo.translate(0, beltY + upperH * 0.24, cargoZ0 - 0.005);
  const ventGeo = createRoundedBoxGeo(0.58, 0.068, 0.58, 0.028, 6, 3, 6);
  ventGeo.translate(0, spec.cabinHeight + 0.018, -0.58);
  const track = new THREE.Mesh(trackGeo, mats.darkTrimMat);
  const seam = new THREE.Mesh(seamGeo, mats.darkTrimMat);
  const vent = new THREE.Mesh(ventGeo, mats.darkTrimMat);
  bodyGroup.add(track, seam, vent);
  register(track);
  register(seam);
  register(vent);
  disposables.push(trackGeo, seamGeo, ventGeo);

  for (const side of [-1, 1]) {
    const rwFrameGeo = createRoundedBoxGeo(spec.width * 0.34, 0.44, 0.052, 0.026, 5, 4, 2);
    rwFrameGeo.translate(side * spec.width * 0.22, spec.cabinHeight - 0.44, cargoZ0 - 0.002);
    const rwGeo = createRoundedBoxGeo(spec.width * 0.29, 0.36, 0.056, 0.022, 4, 3, 2);
    rwGeo.translate(side * spec.width * 0.22, spec.cabinHeight - 0.44, cargoZ0 - 0.006);
    const rwFrame = new THREE.Mesh(rwFrameGeo, mats.darkTrimMat);
    const rw = new THREE.Mesh(rwGeo, mats.glassMat);
    bodyGroup.add(rwFrame, rw);
    register(rwFrame);
    register(rw);
    disposables.push(rwFrameGeo, rwGeo);
  }

  // Forward cab roof shell merging seamlessly into cargo roof
  const cabinMats = makeCabinMats(mats);
  buildRoofShell(
    bodyGroup,
    {
      roofStartZ: cargoZ1 - 0.08,
      roofEndZ: spec.roofEndZ,
      halfWidth: rx,
      edgeY: roofEdgeY,
      crownY: 0.048,
      crownZ: 0.018,
      thickness: 0.052,
      cornerRound: 0.048,
      headlinerColor: 0x262930,
    },
    cabinMats,
    register,
    disposables,
  );

  // Raked aerodynamic front windshield
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, spec.cabinEndZ), new THREE.Vector3(bx, beltY + 0.01, spec.cabinEndZ), 0.032, mats.darkTrimMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.032, mats.darkTrimMat, register, disposables);
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.04, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(bx - 0.04, beltY + 0.01, spec.cabinEndZ),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, curveOut: 0.022, curveDir: new THREE.Vector3(0, 0, 1), crackMat: mats.glassCrackMat },
  );

  // 2 Detachable Front Cab Doors
  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);
  for (const side of [-1, 1] as const) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: BlueprintPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);

    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, spec.cabinEndZ), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.068, 0.072, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });

    const dBotY = sillY + 0.14;
    const dGeo = new THREE.BoxGeometry(0.1, beltY - dBotY, 1.06, 2, 8, 12);
    const dp = dGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + dBotY) * 0.5;
      const z = dp.getZ(i) + 0.95;
      const ny = THREE.MathUtils.clamp((y - sillY) / (beltY - sillY), 0, 1);
      const outerX = side * hw * (1 - (1 - ny) * (1 - ny) * 0.042 + Math.sin(ny * Math.PI) * 0.028);
      dp.setXYZ(i, outerX - side * (0.05 - side * lx), y, z);
    }
    ensureWhiteColors(dGeo);
    smoothCarBodyNormals(dGeo, 70);
    const dMesh = new THREE.Mesh(dGeo, mats.paintMaterial);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    const mirGeo = createRoundedBoxGeo(0.085, 0.25, 0.14, 0.028, 4, 5, 4);
    mirGeo.translate(side * (hw + 0.11), beltY + 0.18, 1.32);
    const mirArmGeo = createRoundedBoxGeo(0.14, 0.036, 0.044, 0.012, 3, 2, 2);
    mirArmGeo.translate(side * (hw + 0.02), beltY + 0.11, 1.32);
    const handleGeo = createRoundedBoxGeo(0.032, 0.035, 0.16, 0.012, 2, 2, 4);
    handleGeo.translate(side * (hw + 0.008), beltY - 0.16, 0.62);
    const mir = new THREE.Mesh(mirGeo, mats.darkTrimMat);
    const mirArm = new THREE.Mesh(mirArmGeo, mats.darkTrimMat);
    const handle = new THREE.Mesh(handleGeo, mats.darkTrimMat);
    doorGroup.add(dMesh, mir, mirArm, handle);
    register(dMesh, true, doorTag);
    register(mir, false, doorTag);
    register(mirArm, false, doorTag);
    register(handle, false, doorTag);
    disposables.push(dGeo, mirGeo, mirArmGeo, handleGeo);

    const sBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, 1.54);
    const sBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.015, 0.44);
    const sTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, 0.44);
    const sTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.015, spec.roofEndZ - 0.01);
    if (side > 0) {
      makeGlassQuad(doorGroup, sBL, sBR, sTR, sTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, sBR, sBL, sTL, sTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    }
  }

  // 4. Rounded modern van grille & headlamps + vertical taillights
  const gGeo = createRoundedBoxGeo(spec.width * 0.64, 0.3, 0.08, 0.032, 10, 4, 2);
  gGeo.translate(0, 0.44, hl - 0.08);
  const gMesh = new THREE.Mesh(gGeo, mats.darkTrimMat);
  bodyGroup.add(gMesh);
  register(gMesh);
  disposables.push(gGeo);

  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const hMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xffe4b5, emissiveIntensity: 1.55, roughness: 0.14 });
    headlightMaterials.push(hMat);
    disposables.push(hMat);
    const hlGeo = createRoundedBoxGeo(0.28, 0.16, 0.08, 0.032, 5, 3, 2);
    hlGeo.translate(side * 0.72, 0.48, hl - 0.075);
    const turnGeo = createRoundedBoxGeo(0.22, 0.055, 0.08, 0.018, 4, 2, 2);
    turnGeo.translate(side * 0.72, 0.36, hl - 0.075);
    const hlM = new THREE.Mesh(hlGeo, hMat);
    const turnM = new THREE.Mesh(turnGeo, mats.amberMat);
    bodyGroup.add(hlM, turnM);
    register(hlM);
    register(turnM);
    disposables.push(hlGeo, turnGeo);
  }

  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const tMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.55, roughness: 0.2 });
    const rMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
    brakeLightMaterials.push(tMat);
    reverseLightMaterials.push(rMat);
    disposables.push(tMat, rMat);
    const tlGeo = createRoundedBoxGeo(0.11, 0.48, 0.075, 0.024, 3, 5, 2);
    tlGeo.translate(side * (hw - 0.08), 0.58, cargoZ0);
    const revGeo = createRoundedBoxGeo(0.085, 0.09, 0.078, 0.018, 2, 2, 2);
    revGeo.translate(side * (hw - 0.08), 0.34, cargoZ0 - 0.004);
    const tlM = new THREE.Mesh(tlGeo, tMat);
    const revM = new THREE.Mesh(revGeo, rMat);
    bodyGroup.add(tlM, revM);
    register(tlM);
    register(revM);
    disposables.push(tlGeo, revGeo);
  }

  // 5. Rounded wrap-around push bumper & aluminum rear step bumper
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const fBumpGeo = createRoundedBumperGeo(spec.width * 0.99, 0.28, 0.22, 0.14, true, 20, 4, 4);
  fBumpGeo.translate(0, 0.18, hl - 0.01);
  const fPlateGeo = new THREE.PlaneGeometry(0.42, 0.12);
  fPlateGeo.translate(0, 0.18, hl + 0.105);
  const fB = new THREE.Mesh(fBumpGeo, mats.darkTrimMat);
  fB.castShadow = true;
  const fPlate = new THREE.Mesh(fPlateGeo, mats.plateMat);
  frontBumperGroup.add(fB, fPlate);
  register(fB);
  register(fPlate);

  const rBumpGeo = createRoundedBumperGeo(spec.width * 0.98, 0.16, 0.24, 0.09, false, 20, 3, 4);
  rBumpGeo.translate(0, 0.15, -hl + 0.01);
  const rPlateGeo = new THREE.PlaneGeometry(0.42, 0.12);
  rPlateGeo.rotateY(Math.PI);
  rPlateGeo.translate(0, 0.15, -hl - 0.118);
  const rB = new THREE.Mesh(rBumpGeo, mats.aluMat);
  rB.castShadow = true;
  const rPlate = new THREE.Mesh(rPlateGeo, mats.plateMat);
  rearBumperGroup.add(rB, rPlate);
  register(rB);
  register(rPlate);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);
  disposables.push(fBumpGeo, fPlateGeo, rBumpGeo, rPlateGeo);

  // 6. Interior, underbody & diesel engine bay
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.22,
      beltY,
      innerHalfWidth: 0.88,
      frontZ: spec.cabinEndZ - 0.08,
      rearZ: cargoZ1 - 0.02,
      dashZ: spec.cabinEndZ - 0.26,
      dashTopY: beltY + 0.04,
      seatFrontZ: 0.72,
      seatType: 'bucket',
      hasRearBench: false,
      hasConsole: true,
      steerX: 0.44,
      steerY: beltY + 0.1,
      steerZ: spec.cabinEndZ - 0.48,
      steerRadius: 0.18,
      steerTilt: 0.38,
      steerSpokes: 3,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.08,
      mirrorY: roofEdgeY - 0.09,
      upholsteryHex: 0x2f343c,
      dashHex: 0x1b1e23,
      carpetHex: 0x15181c,
      gaugeGlowHex: 0x38bdf8,
      doorCardTargets: [
        { side: 1, zMin: 0.42, zMax: 1.48, target: doorGroups[0] },
        { side: -1, zMin: 0.42, zMax: 1.48, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  buildDetailedUnderbody(bodyGroup, spec, 'fordF150', sillY, {
    chassisMetalMat: mats.chassisMetalMat,
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
  }, register, disposables);

  buildEngineBay(bodyGroup, spec, 'fordF150', sillY, {
    darkTrimMat: mats.darkTrimMat,
    chromeMat: mats.chromeMat,
    chassisMetalMat: mats.chassisMetalMat,
    engineIronMat: mats.engineIronMat,
    aluMat: mats.aluMat,
    radiatorMat: mats.radiatorMat,
    batteryRedMat: mats.batteryRedMat,
    amberMat: mats.amberMat,
  }, register, disposables);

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
