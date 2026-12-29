import * as THREE from 'three';
import {
  buildDetailedInterior,
  buildRoofShell,
  makeGlassQuad,
  makePillar,
  makeTrimBar,
} from './cabinBuilder';
import { buildEngineBay } from './engineBayBuilder';
import { createRoundedBoxGeo, sculptRoundedBox, smoothCarBodyNormals } from './modelGeometry';
import { SoftBodyLattice } from './softBody';
import { ProceduralTextureSet } from './textures';
import { VehicleSpec } from './types';
import { buildDetailedUnderbody } from './underbodyBuilder';

export type MeshPartTag = 'hood' | 'door0' | 'door1' | 'door2' | 'door3';

export interface ClassicRegisterFn {
  (mesh: THREE.Mesh, hasVertexColors?: boolean, partTag?: boolean | MeshPartTag): void;
}

export interface Classic1934BuildResult {
  frontBumperGroup: THREE.Group;
  rearBumperGroup: THREE.Group;
  hoodGroup: THREE.Group;
  doorGroups: THREE.Group[];
  steeringWheelPivot: THREE.Group;
  windupKeyPivot: THREE.Group;
  headlightMaterials: THREE.MeshStandardMaterial[];
  brakeLightMaterials: THREE.MeshStandardMaterial[];
  reverseLightMaterials: THREE.MeshStandardMaterial[];
}

interface ClassicMaterials {
  paintMaterial: THREE.MeshPhysicalMaterial;
  fenderMat: THREE.MeshPhysicalMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  chassisMetalMat: THREE.MeshStandardMaterial;
  engineIronMat: THREE.MeshStandardMaterial;
  aluMat: THREE.MeshStandardMaterial;
  radiatorMat: THREE.MeshStandardMaterial;
  batteryRedMat: THREE.MeshStandardMaterial;
  amberMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  brassMat: THREE.MeshStandardMaterial;
  rubberMat: THREE.MeshStandardMaterial;
  tireSidewallMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  glassCrackMat: THREE.MeshBasicMaterial;
  interiorMat: THREE.MeshStandardMaterial;
  plateMat: THREE.MeshStandardMaterial;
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

/**
 * Exact 1934 patent side-profile height function for the sweeping fenders & running board (Fig. 1).
 * Wheel centers: rear z = -1.52, front z = +1.52, wheelRadius = 0.40 (hubY_rest ≈ -0.046).
 */
function sampleFenderY(z: number, wb: number): number {
  const runningBoardY = -0.085;
  // Front teardrop fender: tip at +2.06 -> crest at +1.52 -> merges to board at +0.92
  if (z >= 0.92) {
    if (z >= wb) {
      const t = THREE.MathUtils.clamp((z - wb) / 0.54, 0, 1);
      // Graceful curved nose sweeping down ahead of the front tire
      return THREE.MathUtils.lerp(0.455, 0.12, Math.pow(t, 1.55));
    }
    const t = THREE.MathUtils.clamp((wb - z) / 0.6, 0, 1);
    // Smooth S-curve sweeping down from fender crest to flat running board
    const s = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(0.455, runningBoardY, s);
  }
  // Rear teardrop fender: rises from -0.92 -> crest at -1.52 -> flared ducktail at -2.06
  if (z <= -0.92) {
    if (z <= -wb) {
      const t = THREE.MathUtils.clamp((-wb - z) / 0.54, 0, 1);
      return THREE.MathUtils.lerp(0.455, 0.04, Math.pow(t, 1.4));
    }
    const t = THREE.MathUtils.clamp((z + wb) / 0.6, 0, 1);
    const s = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(0.455, runningBoardY, s);
  }
  // Flat full-length running board (#12 in Fig. 1 & Fig. 2)
  return runningBoardY;
}

/**
 * Dense parametric curved fender + running board geometry with rolled outer lip and inner apron.
 */
function buildSweepingFenderGeometry(side: number, wb: number): THREE.BufferGeometry {
  const zMin = -2.06;
  const zMax = 2.06;
  const segZ = 60;
  // Cross-section profile from inner chassis attachment -> crown -> rolled outer skirt lip
  // 0: inner bottom apron, 1: inner top, 2: mid-inner, 3: mid-outer, 4: outer bend, 5: outer skirt bottom
  const profCount = 6;
  const innerX = 0.52;
  const outerX = 0.915;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const u = iz / segZ;
    const z = THREE.MathUtils.lerp(zMin, zMax, u);
    const topY = sampleFenderY(z, wb);
    const isBoard = Math.abs(z) < 0.92;
    const skirtDrop = isBoard ? 0.055 : 0.085;
    const crown = isBoard ? 0.01 : 0.036;
    const innerApronDrop = isBoard ? 0.06 : 0.04;
    // Slight front/rear taper at fender tips matching Fig. 2 top view
    let tipWidthScale = 1.0;
    if (z > 1.72) {
      const t = (z - 1.72) / 0.34;
      tipWidthScale = 1 - t * t * 0.14;
    } else if (z < -1.78) {
      const t = (-1.78 - z) / 0.28;
      tipWidthScale = 1 - t * t * 0.16;
    }
    const ox = THREE.MathUtils.lerp(innerX, outerX, tipWidthScale);

    const pts: Array<[number, number]> = [
      [innerX, topY - innerApronDrop],
      [innerX, topY],
      [THREE.MathUtils.lerp(innerX, ox, 0.35), topY + crown * 0.85],
      [THREE.MathUtils.lerp(innerX, ox, 0.72), topY + crown * 0.75],
      [ox - 0.012, topY - skirtDrop * 0.18],
      [ox, topY - skirtDrop],
    ];

    for (let ip = 0; ip < profCount; ip++) {
      const [px, py] = pts[ip];
      positions.push(side * px, py, z);
      uvs.push(u * 4, ip / (profCount - 1));
    }
  }

  for (let iz = 0; iz < segZ; iz++) {
    for (let ip = 0; ip < profCount - 1; ip++) {
      const a = iz * profCount + ip;
      const b = a + 1;
      const c = (iz + 1) * profCount + ip;
      const d = c + 1;
      // Ensure outward normals on both left (+X) and right (-X) sides
      if (side > 0) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Underside fender thickness shell (doubles surface so fenders look solid from low angles).
 */
function buildFenderUnderside(fenderGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = fenderGeo.clone();
  const idx = g.index;
  if (idx) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  }
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, pos.getY(i) - 0.018);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Classic 1934 narrow fuselage cowl + curved bustle-back rear deck + long tapered nose!
 */
function buildClassicLowerBody(spec: VehicleSpec): THREE.BufferGeometry {
  // Runs from curved bustle-back tail (-1.94) to radiator nose (+1.80)
  const zMin = -1.94;
  const zMax = 1.8;
  const bodyBottom = -0.06;
  const segX = 16;
  const segY = 10;
  const segZ = 42;

  const geo = new THREE.BoxGeometry(1, 1, zMax - zMin, segX, segY, segZ);
  const pos = geo.attributes.position;
  const zMid = (zMin + zMax) * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i) * 2; // [-1, +1]
    const uy = pos.getY(i) + 0.5; // [0, +1]
    const z = pos.getZ(i) + zMid;

    // Narrow 1934 fuselage width: wider at cabin waist (1.14m), tapering gracefully to upright grille (0.58m)
    let halfW = 0.57;
    if (z > spec.cabinEndZ) {
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (zMax - spec.cabinEndZ), 0, 1);
      halfW = THREE.MathUtils.lerp(0.54, 0.295, Math.pow(t, 0.92));
    } else if (z < -1.1) {
      const t = THREE.MathUtils.clamp((-1.1 - z) / 0.84, 0, 1);
      halfW = THREE.MathUtils.lerp(0.57, 0.44, Math.pow(t, 1.35));
    }

    // Iconic side-profile top deck height from Fig. 1
    let topY = spec.beltHeight; // 0.76 at cabin waist
    if (z > spec.cabinEndZ) {
      // Gently sloping long engine hood forward to upright grille (+0.64)
      const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (zMax - spec.cabinEndZ), 0, 1);
      topY = THREE.MathUtils.lerp(spec.beltHeight, spec.hoodHeight, t);
    } else if (z < spec.cabinStartZ) {
      // Sweeping rounded bustle-back turtle-deck down to tail tip
      const t = THREE.MathUtils.clamp((spec.cabinStartZ - z) / (spec.cabinStartZ - zMin), 0, 1);
      topY = THREE.MathUtils.lerp(spec.beltHeight - 0.01, 0.08, Math.pow(t, 1.45));
    }

    // Lower body profile (tucks up neatly near radiator & tail)
    let botY = bodyBottom;
    if (z > 1.48) {
      const t = (z - 1.48) / 0.32;
      botY = THREE.MathUtils.lerp(bodyBottom, 0.06, t);
    } else if (z < -1.55) {
      const t = (-1.55 - z) / 0.39;
      botY = THREE.MathUtils.lerp(bodyBottom, 0.04, t);
    }

    // Smoothly rounded 1934 fuselage tumblehome & classic bustle-back crown
    const shoulderCurve = uy > 0.72 ? Math.pow((uy - 0.72) / 0.28, 2) * 0.095 : 0;
    const bellyTuck = uy < 0.2 ? Math.pow((0.2 - uy) / 0.2, 2) * 0.045 : 0;
    const sideCrown = Math.sin(uy * Math.PI) * 0.025;
    const x = ux * halfW * (1 - shoulderCurve - bellyTuck + sideCrown);
    const roofCrown = uy > 0.8 ? (1 - ux * ux * 0.92) * 0.052 : 0;

    // Deep hollow engine bay under buckling hood shell + hollow cabin & carved door openings!
    let y = THREE.MathUtils.lerp(botY, topY, uy) + roofCrown;
    if (z > spec.cabinEndZ + 0.08 && z < zMax - 0.1 && Math.abs(ux) < 0.78 && uy > 0.72) {
      y = 0.06;
    } else if (z >= -0.64 && z <= 0.28 && uy > 0.24) {
      // Open doorway down to bottom rocker sill so detaching a door reveals the cabin!
      y = 0.08;
    } else if (z > spec.cabinStartZ + 0.14 && z < spec.cabinEndZ - 0.08 && Math.abs(ux) < 0.78 && uy > 0.72) {
      y = 0.08;
    }

    pos.setXYZ(i, x, y, z);
  }

  ensureWhiteColors(geo);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Separate dense sculpted hood shell (16x22 grid) that buckles in a V-tent on frontal crash!
 */
function buildClassicHoodShell(spec: VehicleSpec): THREE.BufferGeometry {
  const zStart = spec.cabinEndZ + 0.02;
  const zEnd = 1.78;
  const len = zEnd - zStart;
  const geo = new THREE.BoxGeometry(1, 0.032, len, 16, 1, 22);
  const pos = geo.attributes.position;
  const zMid = (zStart + zEnd) * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i) * 2;
    const dy = pos.getY(i);
    const z = pos.getZ(i) + zMid;
    const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / (1.8 - spec.cabinEndZ), 0, 1);
    const halfW = THREE.MathUtils.lerp(0.535, 0.29, Math.pow(t, 0.92));
    const deckY = THREE.MathUtils.lerp(spec.beltHeight, spec.hoodHeight, t);
    const crown = (1 - ux * ux * 0.85) * 0.044;
    // Crisp central hood hinge ridge matching 1934 coupes!
    const centerRidge = Math.exp(-Math.pow(ux * 10, 2)) * 0.016;
    pos.setXYZ(i, ux * halfW, deckY + dy + crown + centerRidge, z);
  }

  ensureWhiteColors(geo);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a hollow chrome frame ring around an arched window (never blocks visibility!).
 */
function buildHollowArchedFrame(
  width: number,
  height: number,
  archTop: number,
  border: number,
  mode: 'rear' | 'sideLeft' | 'sideRight',
): THREE.Shape {
  const outer = buildArchedWindowShape(width + border * 2, height + border * 2, archTop + border * 0.4, mode);
  const inner = buildArchedWindowShape(width, height, archTop, mode);
  const hole = new THREE.Path(inner.getPoints(18));
  outer.holes.push(hole);
  return outer;
}

/**
 * Arched D-shaped side window & arched rear window builder matching Fig. 1 and Fig. 3!
 */
function buildArchedWindowShape(
  width: number,
  height: number,
  archTop: number,
  mode: 'rear' | 'sideLeft' | 'sideRight',
): THREE.Shape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hh + 0.02);
  s.lineTo(hw, -hh + 0.02);
  if (mode === 'sideRight') {
    // Rotated -PI/2 around Y: +X points forward (+Z) -> vertical A-pillar on +X, rounded rear on -X
    s.lineTo(hw, hh - archTop * 0.35);
    s.quadraticCurveTo(hw, hh, hw - 0.08, hh);
    s.lineTo(-hw + 0.18, hh);
    s.quadraticCurveTo(-hw, hh, -hw, hh - archTop);
  } else if (mode === 'sideLeft') {
    // Rotated +PI/2 around Y: -X points forward (+Z) -> vertical A-pillar on -X, rounded rear on +X
    s.lineTo(hw, hh - archTop);
    s.quadraticCurveTo(hw, hh, hw - 0.18, hh);
    s.lineTo(-hw + 0.08, hh);
    s.quadraticCurveTo(-hw, hh, -hw, hh - archTop * 0.35);
  } else {
    // Classic symmetric arched rear window (Fig. 3)
    s.lineTo(hw, hh - archTop);
    s.quadraticCurveTo(0, hh + archTop * 0.48, -hw, hh - archTop);
  }
  s.lineTo(-hw, -hh + 0.02);
  return s;
}

/**
 * Builds the entire faithful 1934 C. G. Herbst Patent #1,962,870 Coupe inside `bodyGroup`.
 */
export function buildClassic1934Body(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  _lattice: SoftBodyLattice,
  textures: ProceduralTextureSet,
  mats: ClassicMaterials,
  register: ClassicRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): Classic1934BuildResult {
  const wb = spec.wheelBaseHalf; // 1.52
  const hl = spec.length * 0.5; // 2.32

  // 1. Narrow main body & curved bustle-back rear deck (paintMaterial)
  const lowerGeo = buildClassicLowerBody(spec);
  const lowerMesh = new THREE.Mesh(lowerGeo, mats.paintMaterial);
  lowerMesh.castShadow = true;
  lowerMesh.receiveShadow = true;
  bodyGroup.add(lowerMesh);
  register(lowerMesh, true);
  disposables.push(lowerGeo);

  // 2. Sweeping separate teardrop fenders + flat running boards (glossy black fenderMat!)
  for (const side of [-1, 1]) {
    const fGeo = buildSweepingFenderGeometry(side, wb);
    const fMesh = new THREE.Mesh(fGeo, mats.fenderMat);
    fMesh.castShadow = true;
    fMesh.receiveShadow = true;
    bodyGroup.add(fMesh);
    register(fMesh);
    disposables.push(fGeo);

    const underGeo = buildFenderUnderside(fGeo);
    const underMesh = new THREE.Mesh(underGeo, mats.darkTrimMat);
    bodyGroup.add(underMesh);
    register(underMesh);
    disposables.push(underGeo);

    // Rubber running-board tread strip (#12)
    const treadGeo = bake(new THREE.BoxGeometry(0.32, 0.018, 1.72, 2, 1, 12), side * 0.72, -0.068, 0);
    const tread = new THREE.Mesh(treadGeo, mats.tireSidewallMat);
    bodyGroup.add(tread);
    register(tread);
    disposables.push(treadGeo);

    // Subtle chrome running-board side strip molding
    const stripGeo = bake(new THREE.BoxGeometry(0.018, 0.022, 1.74, 1, 1, 12), side * 0.9, -0.095, 0);
    const strip = new THREE.Mesh(stripGeo, mats.chromeMat);
    bodyGroup.add(strip);
    register(strip);
    disposables.push(stripGeo);
  }

  // 3. Separate dense louvered hood shell + center hinge inside detachable hoodGroup
  const hoodGroup = new THREE.Group();
  const hoodGeo = buildClassicHoodShell(spec);
  const hoodMesh = new THREE.Mesh(hoodGeo, mats.paintMaterial);
  hoodMesh.castShadow = true;
  hoodMesh.receiveShadow = true;
  hoodGroup.add(hoodMesh);
  register(hoodMesh, true, 'hood');
  disposables.push(hoodGeo);

  // Signature center chrome hood hinge strip
  const hingeGeo = bake(new THREE.BoxGeometry(0.022, 0.018, 1.4, 1, 1, 10), 0, (spec.beltHeight + spec.hoodHeight) * 0.5 + 0.065, 1.07);
  hingeGeo.rotateX(Math.atan2(spec.beltHeight - spec.hoodHeight, 1.42));
  const hinge = new THREE.Mesh(hingeGeo, mats.chromeMat);
  hoodGroup.add(hinge);
  register(hinge, false, 'hood');
  bodyGroup.add(hoodGroup);
  disposables.push(hingeGeo);

  // Signature 3 forward-leaning side hood louvers per side (directly from Fig. 1!)
  for (const side of [-1, 1]) {
    for (let li = 0; li < 3; li++) {
      const lz = 0.7 + li * 0.34;
      const t = THREE.MathUtils.clamp((lz - spec.cabinEndZ) / (1.8 - spec.cabinEndZ), 0, 1);
      const lx = side * (THREE.MathUtils.lerp(0.54, 0.295, Math.pow(t, 0.92)) + 0.008);
      const ly = THREE.MathUtils.lerp(0.46, 0.42, t);
      const louverGeo = new THREE.BoxGeometry(0.024, 0.22, 0.16);
      louverGeo.rotateX(0.28); // crisp forward slant from Fig. 1!
      louverGeo.rotateY(side * -0.15);
      louverGeo.translate(lx, ly, lz);
      const louver = new THREE.Mesh(louverGeo, mats.darkTrimMat);
      bodyGroup.add(louver);
      register(louver);
      disposables.push(louverGeo);

      const lipGeo = new THREE.BoxGeometry(0.028, 0.21, 0.022);
      lipGeo.rotateX(0.28);
      lipGeo.rotateY(side * -0.15);
      lipGeo.translate(lx + side * 0.006, ly, lz + 0.068);
      const lip = new THREE.Mesh(lipGeo, mats.chromeMat);
      bodyGroup.add(lip);
      register(lip);
      disposables.push(lipGeo);
    }
  }

  // 4. True Hollow Rounded 1934 Coupe Greenhouse (#11 in Fig. 1 & Fig. 3)
  const bx = 0.538;
  const rx = 0.495;
  const beltY = spec.beltHeight; // 0.76
  const roofEdgeY = spec.cabinHeight - 0.03; // 1.33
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
      halfWidth: rx + 0.015,
      edgeY: roofEdgeY,
      crownY: 0.072,
      crownZ: 0.025,
      thickness: 0.048,
      cornerRound: 0.06,
      headlinerColor: 0x3b3127,
    },
    cabinMats,
    register,
    disposables,
  );

  // Subtle dark roof vinyl/insert pad sitting flush on domed roof top crown (iconic 1934 coupe roof!)
  const roofPadGeo = bake(new THREE.BoxGeometry(0.76, 0.028, 0.84, 8, 1, 8), 0, roofEdgeY + 0.098, (spec.roofStartZ + spec.roofEndZ) * 0.5);
  const rp = roofPadGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const px = rp.getX(i);
    const pz = rp.getZ(i) - (spec.roofStartZ + spec.roofEndZ) * 0.5;
    rp.setY(i, rp.getY(i) + Math.max(0, 1 - Math.pow(px / 0.42, 2)) * 0.034 - Math.pow(pz / 0.48, 2) * 0.015);
  }
  roofPadGeo.computeVertexNormals();
  const roofPad = new THREE.Mesh(roofPadGeo, mats.fenderMat);
  bodyGroup.add(roofPad);
  register(roofPad);
  disposables.push(roofPadGeo);

  // 5. Open Chrome-Framed Clear Windows & Real A/B/C Pillars!
  // Front windshield cowl & header + sun visor brow
  makeTrimBar(bodyGroup, new THREE.Vector3(-bx, beltY + 0.01, 0.345), new THREE.Vector3(bx, beltY + 0.01, 0.345), 0.03, mats.chromeMat, register, disposables);
  makeTrimBar(bodyGroup, new THREE.Vector3(-rx, roofEdgeY - 0.01, spec.roofEndZ), new THREE.Vector3(rx, roofEdgeY - 0.01, spec.roofEndZ), 0.032, mats.chromeMat, register, disposables);
  // Subtle rounded upper windshield brow/visor
  const visorGeo = createRoundedBoxGeo(0.98, 0.04, 0.145, 0.016, 8, 2, 3);
  visorGeo.rotateX(0.32);
  visorGeo.translate(0, roofEdgeY - 0.015, spec.roofEndZ + 0.065);
  const visor = new THREE.Mesh(visorGeo, mats.fenderMat);
  bodyGroup.add(visor);
  register(visor);
  disposables.push(visorGeo);

  // Exact-fit clear double-sided front raked windshield + crack overlay
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(-bx + 0.04, beltY + 0.012, 0.34),
    new THREE.Vector3(bx - 0.04, beltY + 0.012, 0.34),
    new THREE.Vector3(rx - 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    new THREE.Vector3(-rx + 0.04, roofEdgeY - 0.015, spec.roofEndZ),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 4, renderOrder: 2, crackMat: mats.glassCrackMat },
  );

  // Rear lower deck bulkhead & curved header flanking the open arched rear window
  const rwLowerGeo = bake(new THREE.BoxGeometry(bx * 1.9, 0.18, 0.12), 0, beltY + 0.06, -1.08);
  ensureWhiteColors(rwLowerGeo);
  const rwLower = new THREE.Mesh(rwLowerGeo, mats.paintMaterial);
  rwLower.castShadow = true;
  const rwUpperGeo = bake(new THREE.BoxGeometry(rx * 1.94, 0.11, 0.1), 0, roofEdgeY - 0.03, -0.82);
  ensureWhiteColors(rwUpperGeo);
  const rwUpper = new THREE.Mesh(rwUpperGeo, mats.paintMaterial);
  bodyGroup.add(rwLower, rwUpper);
  register(rwLower, true);
  register(rwUpper, true);
  disposables.push(rwLowerGeo, rwUpperGeo);

  // Clear rear window quad behind the arched hollow chrome bezel!
  makeGlassQuad(
    bodyGroup,
    new THREE.Vector3(0.32, beltY + 0.14, -1.03),
    new THREE.Vector3(-0.32, beltY + 0.14, -1.03),
    new THREE.Vector3(-0.31, roofEdgeY - 0.06, -0.82),
    new THREE.Vector3(0.31, roofEdgeY - 0.06, -0.82),
    mats.glassMat,
    register,
    disposables,
    { segU: 6, segV: 3, renderOrder: 2 },
  );
  const rwFrameShape = buildHollowArchedFrame(0.56, 0.28, 0.1, 0.024, 'rear');
  const rwFrameGeo = new THREE.ExtrudeGeometry(rwFrameShape, { depth: 0.024, bevelEnabled: false, curveSegments: 14 });
  rwFrameGeo.rotateY(Math.PI);
  rwFrameGeo.rotateX(0.45);
  rwFrameGeo.translate(0, 1.07, -0.945);
  const rwFrame = new THREE.Mesh(rwFrameGeo, mats.chromeMat);
  bodyGroup.add(rwFrame);
  register(rwFrame);
  disposables.push(rwFrameGeo);

  // Detachable left (+X, door0) and right (-X, door1) 1934 coupe door assemblies
  const doorGroups = [new THREE.Group(), new THREE.Group()];
  bodyGroup.add(doorGroups[0], doorGroups[1]);

  // Side pillars (A-pillar, slim B-pillar, sculpted rounded rear quarter C-pillars) + OPEN D-shaped side windows!
  for (const side of [-1, 1]) {
    const doorIdx = side > 0 ? 0 : 1;
    const doorGroup = doorGroups[doorIdx];
    const doorTag: MeshPartTag = doorIdx === 0 ? 'door0' : 'door1';
    const outHint = new THREE.Vector3(side, 0, 0);
    // Painted front A-pillar
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, 0.34), new THREE.Vector3(side * rx, roofEdgeY, spec.roofEndZ), 0.05, 0.06, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    // Slim rear door B-pillar
    makePillar(bodyGroup, new THREE.Vector3(side * bx, beltY - 0.02, -0.66), new THREE.Vector3(side * rx, roofEdgeY, -0.66), 0.048, 0.068, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    // Sculpted rear corner C-pillar wrapping gracefully behind B-pillar to frame the rear arch window
    makePillar(bodyGroup, new THREE.Vector3(side * (bx - 0.04), beltY + 0.04, -0.98), new THREE.Vector3(side * (rx - 0.04), roofEdgeY, spec.roofStartZ), 0.12, 0.24, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });
    // Fill side quarter triangle between B-pillar and rear corner so the rounded coupe profile reads cleanly from the side!
    makePillar(bodyGroup, new THREE.Vector3(side * (bx - 0.02), beltY + 0.08, -0.82), new THREE.Vector3(side * (rx - 0.02), roofEdgeY - 0.04, -0.74), 0.065, 0.24, mats.paintMaterial, register, disposables, { outwardHint: outHint, hasVertexColors: true });

    // Upper roof drip strip (stays on roof) & lower door sill belt trim (stays on door)
    makeTrimBar(doorGroup, new THREE.Vector3(side * bx, beltY + 0.015, 0.31), new THREE.Vector3(side * bx, beltY + 0.015, -0.66), 0.026, mats.chromeMat, register, disposables, outHint);
    makeTrimBar(bodyGroup, new THREE.Vector3(side * rx, roofEdgeY - 0.012, spec.roofEndZ), new THREE.Vector3(side * rx, roofEdgeY - 0.012, -0.68), 0.024, mats.chromeMat, register, disposables, outHint);

    // Sculpted painted outer door skin flush with classic lower fuselage
    const doorBotY = 0.07;
    const doorH = beltY - doorBotY;
    const doorGeo = new THREE.BoxGeometry(0.065, doorH, 0.98, 2, 8, 12);
    const dp = doorGeo.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const lx = dp.getX(i);
      const y = dp.getY(i) + (beltY + doorBotY) * 0.5;
      const z = dp.getZ(i) - 0.175;
      const uy = THREE.MathUtils.clamp((y + 0.06) / (beltY + 0.06), 0, 1);
      const shoulderCurve = uy > 0.8 ? Math.pow((uy - 0.8) / 0.2, 2) * 0.055 : 0;
      const outerX = side * 0.57 * (1 - shoulderCurve);
      const x = outerX - side * (0.032 - side * lx);
      dp.setXYZ(i, x, y, z);
    }
    ensureWhiteColors(doorGeo);
    smoothCarBodyNormals(doorGeo, 74);
    const doorMesh = new THREE.Mesh(doorGeo, mats.paintMaterial);
    doorMesh.castShadow = true;
    doorMesh.receiveShadow = true;
    doorGroup.add(doorMesh);
    register(doorMesh, true, doorTag);

    // Clear double-sided door glass quad spanning EXACTLY from A-pillar to B-pillar!
    const sBL = new THREE.Vector3(side * (bx - 0.01), beltY + 0.018, 0.32);
    const sBR = new THREE.Vector3(side * (bx - 0.01), beltY + 0.018, -0.64);
    const sTR = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.018, -0.64);
    const sTL = new THREE.Vector3(side * (rx - 0.01), roofEdgeY - 0.018, spec.roofEndZ - 0.015);
    if (side > 0) {
      makeGlassQuad(doorGroup, sBL, sBR, sTR, sTL, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    } else {
      makeGlassQuad(doorGroup, sBR, sBL, sTL, sTR, mats.glassMat, register, disposables, { segU: 5, segV: 3, renderOrder: 2 });
    }

    // Hollow chrome D-shaped door window surround frame (center is genuinely open!)
    const swFrameShape = buildHollowArchedFrame(0.8, 0.44, 0.1, 0.022, side > 0 ? 'sideLeft' : 'sideRight');
    const swFrameGeo = new THREE.ExtrudeGeometry(swFrameShape, { depth: 0.02, bevelEnabled: false, curveSegments: 12 });
    swFrameGeo.rotateY(side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    swFrameGeo.rotateZ(side * 0.075);
    swFrameGeo.translate(side * 0.515, 1.03, -0.2);
    const swFrame = new THREE.Mesh(swFrameGeo, mats.chromeMat);

    // Chrome door handle & side seam
    const handleGeo = bake(new THREE.BoxGeometry(0.036, 0.022, 0.11), side * 0.56, 0.72, -0.58);
    const handle = new THREE.Mesh(handleGeo, mats.chromeMat);
    const seamGeo = bake(new THREE.BoxGeometry(0.014, 0.74, 0.014), side * 0.555, 0.4, -0.68);
    const seam = new THREE.Mesh(seamGeo, mats.darkTrimMat);

    // Round vintage door-hinge mirror
    const mirStemGeo = bake(new THREE.BoxGeometry(0.14, 0.018, 0.018), side * 0.62, 0.86, 0.22);
    const mirHeadGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.024, 14);
    mirHeadGeo.rotateX(Math.PI * 0.5);
    mirHeadGeo.translate(side * 0.7, 0.89, 0.22);
    const mirStem = new THREE.Mesh(mirStemGeo, mats.chromeMat);
    const mirHead = new THREE.Mesh(mirHeadGeo, mats.chromeMat);

    doorGroup.add(swFrame, handle, mirStem, mirHead);
    bodyGroup.add(seam);
    register(swFrame, false, doorTag);
    register(handle, false, doorTag);
    register(seam);
    register(mirStem, false, doorTag);
    register(mirHead, false, doorTag);
    disposables.push(doorGeo, swFrameGeo, handleGeo, seamGeo, mirStemGeo, mirHeadGeo);
  }

  // 6. Upright Chrome-Slatted 1934 Radiator Grille & Domed Cap (#88 in Fig. 1!)
  const grilleTilt = -0.14;
  const gBackingGeo = new THREE.BoxGeometry(0.5, 0.62, 0.06, 6, 4, 1);
  gBackingGeo.rotateX(grilleTilt);
  gBackingGeo.translate(0, 0.36, 1.8);
  const gBacking = new THREE.Mesh(gBackingGeo, mats.darkTrimMat);

  // Rounded chrome radiator surround shell
  const gShellGeo = sculptRoundedBox(
    new THREE.BoxGeometry(0.58, 0.69, 0.088, 8, 6, 3),
    0.58, 0.69, 0.088,
    { rx: 0.065, ry: 0.075, rz: 0.032, topTaperX: 0.06 },
  );
  gShellGeo.rotateX(grilleTilt);
  gShellGeo.translate(0, 0.36, 1.77);
  const gShell = new THREE.Mesh(gShellGeo, mats.chromeMat);

  bodyGroup.add(gShell, gBacking);
  register(gShell);
  register(gBacking);
  disposables.push(gBackingGeo, gShellGeo);

  // 11 vertical gleaming chrome grille slats
  for (let s = -5; s <= 5; s++) {
    const slatGeo = new THREE.BoxGeometry(0.016, 0.59, 0.032);
    slatGeo.rotateX(grilleTilt);
    slatGeo.translate(s * 0.044, 0.36, 1.825);
    const slat = new THREE.Mesh(slatGeo, mats.chromeMat);
    bodyGroup.add(slat);
    register(slat);
    disposables.push(slatGeo);
  }
  // Radiator ornament cap on nose top
  const capGeo = new THREE.SphereGeometry(0.042, 12, 10);
  capGeo.scale(0.85, 0.72, 1.35);
  capGeo.translate(0, 0.71, 1.74);
  const cap = new THREE.Mesh(capGeo, mats.chromeMat);
  bodyGroup.add(cap);
  register(cap);
  disposables.push(capGeo);

  // 7. Classic Round Bullet Headlights perched on fender stalks!
  const headlightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xffe4b5,
      emissiveIntensity: 1.55,
      roughness: 0.12,
      metalness: 0.08,
    });
    headlightMaterials.push(mat);
    disposables.push(mat);

    // Chrome fender stanchion stalk
    const stalkGeo = bake(new THREE.CylinderGeometry(0.022, 0.028, 0.24, 8), side * 0.56, 0.44, 1.66);
    const stalk = new THREE.Mesh(stalkGeo, mats.chromeMat);

    // Deep bullet bucket housing
    const bucketGeo = new THREE.CylinderGeometry(0.125, 0.068, 0.22, 18);
    bucketGeo.rotateX(Math.PI * 0.5);
    bucketGeo.translate(side * 0.56, 0.56, 1.66);
    const bucket = new THREE.Mesh(bucketGeo, mats.chromeMat);
    bucket.castShadow = true;

    // Headlight chrome rim ring
    const rimGeo = new THREE.TorusGeometry(0.124, 0.015, 8, 20);
    rimGeo.translate(side * 0.56, 0.56, 1.768);
    const rim = new THREE.Mesh(rimGeo, mats.chromeMat);

    // Glowing convex lens
    const lensGeo = new THREE.SphereGeometry(0.118, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.42);
    lensGeo.rotateX(Math.PI * 0.5);
    lensGeo.scale(1, 1, 0.42);
    lensGeo.translate(side * 0.56, 0.56, 1.758);
    const lens = new THREE.Mesh(lensGeo, mat);

    // Crossbar connecting headlight stalks to radiator frame
    const crossGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.56, 8);
    crossGeo.rotateZ(Math.PI * 0.5);
    crossGeo.translate(side * 0.28, 0.49, 1.66);
    const cross = new THREE.Mesh(crossGeo, mats.chromeMat);

    bodyGroup.add(stalk, bucket, rim, lens, cross);
    register(stalk);
    register(bucket);
    register(rim);
    register(lens);
    register(cross);
    disposables.push(stalkGeo, bucketGeo, rimGeo, lensGeo, crossGeo);
  }

  // 8. Classic Round Rear Taillights on stalks
  const brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  const reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const tMat = new THREE.MeshStandardMaterial({
      color: 0x7f1d1d,
      emissive: 0xef4444,
      emissiveIntensity: 0.55,
      roughness: 0.2,
      metalness: 0.12,
    });
    brakeLightMaterials.push(tMat);
    const rMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
    reverseLightMaterials.push(rMat);
    disposables.push(tMat, rMat);

    const tStalkGeo = bake(new THREE.CylinderGeometry(0.016, 0.02, 0.16, 8), side * 0.66, 0.28, -1.9);
    const tCupGeo = new THREE.CylinderGeometry(0.062, 0.044, 0.09, 14);
    tCupGeo.rotateX(Math.PI * 0.5);
    tCupGeo.translate(side * 0.66, 0.36, -1.92);
    const tLensGeo = new THREE.SphereGeometry(0.056, 12, 10);
    tLensGeo.scale(1, 1, 0.45);
    tLensGeo.translate(side * 0.66, 0.36, -1.965);
    const tStalk = new THREE.Mesh(tStalkGeo, mats.chromeMat);
    const tCup = new THREE.Mesh(tCupGeo, mats.chromeMat);
    const tLens = new THREE.Mesh(tLensGeo, tMat);
    bodyGroup.add(tStalk, tCup, tLens);
    register(tStalk);
    register(tCup);
    register(tLens);
    disposables.push(tStalkGeo, tCupGeo, tLensGeo);
  }

  // 9. Slanted Rear-Mounted Spare Wheel (iconic tail element from Fig. 1!)
  const spareR = spec.wheelRadius * 0.96;
  const spareW = spec.wheelWidth * 0.96;
  const spareTilt = 0.48; // ~27.5 deg lean matching Fig. 1
  const spareTireGeo = new THREE.CylinderGeometry(spareR, spareR, spareW, 24);
  spareTireGeo.rotateX(Math.PI * 0.5);
  spareTireGeo.rotateX(-spareTilt);
  spareTireGeo.translate(0, 0.4, -1.98);
  const spareRimGeo = new THREE.CylinderGeometry(spareR * 0.56, spareR * 0.56, spareW * 1.04, 18);
  spareRimGeo.rotateX(Math.PI * 0.5);
  spareRimGeo.rotateX(-spareTilt);
  spareRimGeo.translate(0, 0.4, -1.98);
  const spareHubGeo = new THREE.SphereGeometry(0.115, 14, 10);
  spareHubGeo.scale(1, 1, 0.52);
  spareHubGeo.rotateX(-spareTilt);
  spareHubGeo.translate(0, 0.438, -2.052);
  const spareBracketGeo = bake(new THREE.BoxGeometry(0.12, 0.24, 0.24), 0, 0.24, -1.86);
  const spareTire = new THREE.Mesh(spareTireGeo, [mats.rubberMat, mats.tireSidewallMat, mats.tireSidewallMat]);
  spareTire.castShadow = true;
  const spareRim = new THREE.Mesh(spareRimGeo, mats.fenderMat);
  const spareHub = new THREE.Mesh(spareHubGeo, mats.chromeMat);
  const spareBracket = new THREE.Mesh(spareBracketGeo, mats.darkTrimMat);
  bodyGroup.add(spareBracket, spareTire, spareRim, spareHub);
  register(spareBracket);
  register(spareTire);
  register(spareRim);
  register(spareHub);
  disposables.push(spareTireGeo, spareRimGeo, spareHubGeo, spareBracketGeo);

  // 10. Curved Double-Blade Chrome Bumpers Front (#1) & Rear (#6)
  const frontBumperGroup = new THREE.Group();
  const rearBumperGroup = new THREE.Group();
  const makeBladeBumper = (zPos: number, isFront: boolean, target: THREE.Group) => {
    const bw = spec.width * 0.96;
    const bladeGeo = new THREE.BoxGeometry(bw, 0.055, 0.045, 22, 1, 1);
    const bp = bladeGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const bx = bp.getX(i);
      const t = bx / (bw * 0.5);
      // Graceful curved bumper wrap-around ends
      bp.setZ(i, bp.getZ(i) + (isFront ? -1 : 1) * t * t * 0.14);
    }
    bladeGeo.computeVertexNormals();
    for (const dy of [-0.045, 0.045]) {
      const b = bladeGeo.clone();
      b.translate(0, 0.04 + dy, zPos);
      const mesh = new THREE.Mesh(b, mats.chromeMat);
      mesh.castShadow = true;
      target.add(mesh);
      register(mesh);
      disposables.push(b);
    }
    disposables.push(bladeGeo);

    // Bumper overriders / rounded vertical guards
    for (const sx of [-0.34, 0.34]) {
      const gGeo = createRoundedBoxGeo(0.058, 0.19, 0.078, 0.022, 3, 4, 3);
      gGeo.translate(sx, 0.04, zPos + (isFront ? 0.02 : -0.02));
      const guard = new THREE.Mesh(gGeo, mats.chromeMat);
      target.add(guard);
      register(guard);
      disposables.push(gGeo);
    }
    // Frame horn brackets connecting bumpers to chassis
    for (const sx of [-0.38, 0.38]) {
      const hornGeo = bake(new THREE.BoxGeometry(0.055, 0.07, 0.44), sx, 0.02, zPos + (isFront ? -0.22 : 0.22));
      const horn = new THREE.Mesh(hornGeo, mats.chassisMetalMat);
      target.add(horn);
      register(horn);
      disposables.push(hornGeo);
    }
    // Classic license plate
    const plateGeo = new THREE.PlaneGeometry(0.36, 0.12, 4, 1);
    if (!isFront) plateGeo.rotateY(Math.PI);
    plateGeo.translate(0, 0.04, zPos + (isFront ? 0.036 : -0.036));
    const plate = new THREE.Mesh(plateGeo, mats.plateMat);
    target.add(plate);
    register(plate);
    disposables.push(plateGeo);
  };
  makeBladeBumper(hl - 0.06, true, frontBumperGroup);
  makeBladeBumper(-hl + 0.02, false, rearBumperGroup);
  bodyGroup.add(frontBumperGroup, rearBumperGroup);

  // 11. Signature Patent Side Wind-Up Key (#29 in Fig. 1, Fig. 2 & Fig. 3!)
  // Right side (-X) matching rear-view Fig. 3!
  const windupKeyPivot = new THREE.Group();
  windupKeyPivot.position.set(-0.56, 0.4, -0.78);
  const keyShaftGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.24, 10);
  keyShaftGeo.rotateZ(Math.PI * 0.5);
  keyShaftGeo.translate(-0.12, 0, 0);
  const keyLoopGeo = new THREE.TorusGeometry(0.11, 0.022, 10, 20);
  keyLoopGeo.rotateY(Math.PI * 0.5);
  const keyStemGeo = new THREE.BoxGeometry(0.036, 0.44, 0.044);
  keyStemGeo.translate(-0.24, 0, 0);
  const keyShaft = new THREE.Mesh(keyShaftGeo, mats.brassMat);
  const keyTop = new THREE.Mesh(keyLoopGeo, mats.brassMat);
  keyTop.position.set(-0.24, 0.135, 0);
  const keyBot = new THREE.Mesh(keyLoopGeo, mats.brassMat);
  keyBot.position.set(-0.24, -0.135, 0);
  const keyStem = new THREE.Mesh(keyStemGeo, mats.brassMat);
  windupKeyPivot.add(keyShaft, keyTop, keyBot, keyStem);
  windupKeyPivot.rotation.x = 0.42; // leans gently back like Fig. 1
  bodyGroup.add(windupKeyPivot);
  disposables.push(keyShaftGeo, keyLoopGeo, keyStemGeo);

  // 12. Mechanical Underside & Engine Bay from Patent Fig. 2, Fig. 3 & Fig. 4!
  // Twin cylindrical brass/iron canisters (#93) along centerline under the hood/floor
  for (const cz of [0.35, 0.98]) {
    const canGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.52, 16);
    canGeo.rotateX(Math.PI * 0.5);
    canGeo.translate(0, 0.08, cz);
    const can = new THREE.Mesh(canGeo, mats.brassMat);
    bodyGroup.add(can);
    register(can);
    disposables.push(canGeo);
  }
  // Classic rear clockwork drum housing (#28/#50) and chassis rails
  const drumGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 18);
  drumGeo.rotateZ(Math.PI * 0.5);
  drumGeo.translate(0.16, 0.12, -1.42);
  const drum = new THREE.Mesh(drumGeo, mats.brassMat);
  bodyGroup.add(drum);
  register(drum);
  disposables.push(drumGeo);

  // Full detailed 1934 vintage undercarriage: ladder frame, crossmembers, front I-beam & leaf spring, brass diff, exhaust & tank
  buildDetailedUnderbody(
    bodyGroup,
    spec,
    'herbst1934',
    -0.06,
    {
      chassisMetalMat: mats.chassisMetalMat,
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      brassMat: mats.brassMat,
    },
    register,
    disposables,
  );

  // Full detailed 1934 Straight-8 engine bay (brass finned cover, twin carbs, 6-pipe headers, brass radiator + fan + hoses, generator/belt, battery, coolant tank & brake cylinder!)
  buildEngineBay(
    bodyGroup,
    spec,
    'herbst1934',
    -0.06,
    {
      darkTrimMat: mats.darkTrimMat,
      chromeMat: mats.chromeMat,
      chassisMetalMat: mats.chassisMetalMat,
      engineIronMat: mats.engineIronMat,
      aluMat: mats.aluMat,
      radiatorMat: mats.radiatorMat,
      batteryRedMat: mats.batteryRedMat,
      amberMat: mats.amberMat,
      brassMat: mats.brassMat,
    },
    register,
    disposables,
  );

  // 13. Authentic 1934 Vintage Interior: Walnut Dashboard, Brass Gauges, Tufted Bench Seat & Large Steering Wheel!
  const steeringWheelPivot = buildDetailedInterior(
    bodyGroup,
    {
      floorY: 0.09,
      beltY,
      innerHalfWidth: 0.51,
      frontZ: spec.cabinEndZ - 0.1,
      rearZ: -1.0,
      dashZ: 0.12,
      dashTopY: beltY + 0.04,
      seatFrontZ: -0.62,
      seatType: 'bench',
      hasRearBench: false,
      hasConsole: false,
      steerX: 0.23,
      steerY: 0.89,
      steerZ: -0.1,
      steerRadius: 0.17,
      steerTilt: 0.44,
      steerSpokes: 3,
      gaugeCount: 3,
      mirrorZ: spec.roofEndZ + 0.06,
      mirrorY: roofEdgeY - 0.075,
      upholsteryHex: 0x6f4328,
      dashHex: 0x52311a,
      carpetHex: 0x261d16,
      accentHex: 0x161412,
      gaugeGlowHex: 0xfde68a,
      woodDash: true,
      brassBezels: true,
      tallShifter: true,
      doorCardTargets: [
        { side: 1, zMin: -0.66, zMax: 0.30, target: doorGroups[0] },
        { side: -1, zMin: -0.66, zMax: 0.30, target: doorGroups[1] },
      ],
    },
    cabinMats,
    register,
    disposables,
  );

  // Subtle classic exhaust pipe under rear left fender
  const exhGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.45, 10);
  exhGeo.rotateX(Math.PI * 0.5);
  exhGeo.translate(0.34, -0.04, -1.98);
  const exh = new THREE.Mesh(exhGeo, mats.chromeMat);
  bodyGroup.add(exh);
  register(exh);
  disposables.push(exhGeo);

  return {
    frontBumperGroup,
    rearBumperGroup,
    hoodGroup,
    doorGroups,
    steeringWheelPivot,
    windupKeyPivot,
    headlightMaterials,
    brakeLightMaterials,
    reverseLightMaterials,
  };
}
