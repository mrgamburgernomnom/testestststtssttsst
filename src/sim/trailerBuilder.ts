import * as THREE from 'three';
import { createRoundedBoxGeo, createTireLatheGeo, sculptRoundedBox } from './modelGeometry';
import { SoftBodyLattice, VertexSkinBinding } from './softBody';
import { ProceduralTextureSet } from './textures';
import { PaintFinish, VehicleSpec } from './types';

export const TRAILER_LENGTH = 10.6;
export const TRAILER_WIDTH = 2.48;
export const TRAILER_BOX_HEIGHT = 2.52;
export const TRAILER_BOX_BOTTOM_Y = -0.32; // relative to trailer frame center
export const TRAILER_WHEEL_RADIUS = 0.49;
export const TRAILER_WHEEL_WIDTH = 0.27;
export const TRAILER_TRACK_HALF = 0.90;
export const TRAILER_KINGPIN_LOCAL = new THREE.Vector3(0, -0.38, 4.46);
export const TRACTOR_HITCH_LOCAL = new THREE.Vector3(0, 0.66, -1.34);
export const TRAILER_BOGIE_Z = [-2.22, -3.32, -4.42] as const;

export const TRAILER_SPEC: VehicleSpec = {
  id: 'truck',
  name: 'Полуприцеп 10.6 м',
  subtitle: 'Контейнерный трёхосный полуприцеп',
  mass: 6400,
  maxSpeedKmh: 124,
  length: TRAILER_LENGTH,
  width: TRAILER_WIDTH,
  height: TRAILER_BOX_HEIGHT,
  wheelRadius: TRAILER_WHEEL_RADIUS,
  wheelWidth: TRAILER_WHEEL_WIDTH,
  wheelBaseHalf: 3.32,
  trackHalf: TRAILER_TRACK_HALF,
  restLength: 0.26,
  springStiffness: 158000,
  dampingCompression: 15500,
  dampingRebound: 18500,
  antiRollStiffness: 42000,
  engineTorque: 0,
  maxRpm: 0,
  redlineRpm: 0,
  idleRpm: 0,
  gearRatios: [1, 1],
  finalDrive: 1,
  driveType: 'RWD',
  maxSteerAngle: 0,
  brakeForce: 28000,
  handbrakeForce: 28000,
  lateralGrip: 1.12,
  dragCoeff: 0.78,
  downforce: 0.2,
  bodyClearance: 0.16,
  cabinStartZ: -TRAILER_LENGTH * 0.5,
  cabinEndZ: TRAILER_LENGTH * 0.5,
  roofStartZ: -TRAILER_LENGTH * 0.5,
  roofEndZ: TRAILER_LENGTH * 0.5,
  cabinHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
  beltHeight: 0.85,
  hoodHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
  trunkHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
  softness: 0.82,
  defaultPaint: 'pearl',
  isTrailer: true,
};

interface TrailerDeformableRecord {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  binding: VertexSkinBinding;
  hasVertexColors: boolean;
}

export interface SemiTrailerMesh {
  root: THREE.Group;
  wheelSpinGroups: THREE.Group[];
  wheelPivots: THREE.Group[];
  contactShadow: THREE.Mesh;
  syncDeformation: (lattice: SoftBodyLattice, recomputeNormals?: boolean) => void;
  setPaint: (paint: PaintFinish) => void;
  dispose: () => void;
}

function ensureWhiteColors(geo: THREE.BufferGeometry): void {
  if (geo.attributes.color) return;
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export function buildSemiTrailerMesh(
  textures: ProceduralTextureSet,
  lattice: SoftBodyLattice,
  tractorPaint?: PaintFinish,
): SemiTrailerMesh {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const wheelSpinGroups: THREE.Group[] = [];
  const wheelPivots: THREE.Group[] = [];
  const deformables: TrailerDeformableRecord[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  // Signature Euro corrugated steel container blue matching the schematic
  const containerBlueMat = new THREE.MeshPhysicalMaterial({
    color: 0x2f70a1,
    vertexColors: true,
    metalness: 0.34,
    roughness: 0.42,
    clearcoat: 0.36,
    clearcoatRoughness: 0.24,
  });
  const containerRailMat = new THREE.MeshPhysicalMaterial({
    color: 0x215278,
    vertexColors: true,
    metalness: 0.46,
    roughness: 0.38,
    clearcoat: 0.32,
  });
  const roofSteelMat = new THREE.MeshStandardMaterial({
    color: 0x628fb3,
    vertexColors: true,
    metalness: 0.56,
    roughness: 0.42,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: tractorPaint ? tractorPaint.hex : 0x215278,
    vertexColors: true,
    metalness: tractorPaint ? tractorPaint.metalness : 0.4,
    roughness: tractorPaint ? tractorPaint.roughness : 0.35,
    clearcoat: 0.55,
  });
  const guardWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    vertexColors: true,
    metalness: 0.62,
    roughness: 0.34,
  });
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.78, metalness: 0.64 });
  const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.76, metalness: 0.22 });
  const aluMat = new THREE.MeshStandardMaterial({
    color: 0xc2cbd6,
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.86,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe5eaf0, roughness: 0.14, metalness: 0.94 });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.95,
    roughness: 0.24,
  });
  const redLightMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.05,
    roughness: 0.22,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.2,
    metalness: 0.12,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    map: textures.tireTreadMap,
    roughness: 0.9,
    metalness: 0.04,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    map: textures.plateMap,
    roughness: 0.5,
    metalness: 0.08,
  });

  disposables.push(
    containerBlueMat,
    containerRailMat,
    roofSteelMat,
    accentMat,
    guardWhiteMat,
    chassisMat,
    darkTrimMat,
    aluMat,
    chromeMat,
    amberMat,
    redLightMat,
    reverseLightMat,
    rubberMat,
    plateMat,
  );

  const registerDeformable = (mesh: THREE.Mesh, hasVertexColors = false) => {
    if (hasVertexColors) {
      ensureWhiteColors(mesh.geometry);
    }
    const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const basePositions = new Float32Array(posAttr.array as Float32Array);
    const binding = lattice.bindVertices(basePositions, 6);
    deformables.push({ mesh, basePositions, binding, hasVertexColors });
  };

  const boxCenterY = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT * 0.5;
  const hw = TRAILER_WIDTH * 0.5;
  const hl = TRAILER_LENGTH * 0.5;

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = false,
    segX = 1,
    segY = 1,
    segZ = 1,
    useVertColor = false,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
    g.translate(x, y, z);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    bodyGroup.add(m);
    disposables.push(g);
    registerDeformable(m, useVertColor);
    return m;
  };

  // Main subdivided corrugated Euro container box with crisp chamfered structural corners
  const vanBoxGeo = sculptRoundedBox(
    new THREE.BoxGeometry(TRAILER_WIDTH, TRAILER_BOX_HEIGHT, TRAILER_LENGTH, 10, 8, 30),
    TRAILER_WIDTH,
    TRAILER_BOX_HEIGHT,
    TRAILER_LENGTH,
    { rx: 0.032, ry: 0.032, rz: 0.028 },
  );
  vanBoxGeo.translate(0, boxCenterY, 0);
  const vanBoxMesh = new THREE.Mesh(vanBoxGeo, containerBlueMat);
  vanBoxMesh.castShadow = true;
  vanBoxMesh.receiveShadow = true;
  bodyGroup.add(vanBoxMesh);
  disposables.push(vanBoxGeo);
  registerDeformable(vanBoxMesh, true);

  // Corrugated steel roof sheet with transverse roof ribs
  addBox(
    TRAILER_WIDTH - 0.14,
    0.026,
    TRAILER_LENGTH - 0.16,
    0,
    TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT + 0.008,
    0,
    roofSteelMat,
    false,
    6,
    1,
    24,
    true,
  );
  for (let rz = -hl + 0.48; rz <= hl - 0.48; rz += 0.62) {
    addBox(
      TRAILER_WIDTH - 0.24,
      0.022,
      0.16,
      0,
      TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT + 0.02,
      rz,
      containerRailMat,
      false,
      4,
      1,
      1,
      true,
    );
  }

  // Heavy top & bottom container frame rails
  addBox(TRAILER_WIDTH + 0.055, 0.11, TRAILER_LENGTH + 0.04, 0, TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.055, 0, containerRailMat, false, 2, 1, 26, true);
  addBox(TRAILER_WIDTH + 0.055, 0.14, TRAILER_LENGTH + 0.04, 0, TRAILER_BOX_BOTTOM_Y + 0.07, 0, containerRailMat, false, 2, 1, 26, true);
  // Heavy silver/steel ISO corner castings at all 8 corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const cy of [TRAILER_BOX_BOTTOM_Y + 0.075, TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.055]) {
        addBox(0.14, 0.15, 0.14, sx * (hw - 0.025), cy, sz * (hl - 0.025), aluMat, false, 1, 1, 1, true);
      }
    }
  }

  // Vertical corrugated steel wall ribs along BOTH flanks (exact rhythm from the schematic!)
  for (const sx of [-1, 1]) {
    // Front & rear heavy vertical corner posts
    addBox(0.10, TRAILER_BOX_HEIGHT + 0.02, 0.11, sx * (hw - 0.015), boxCenterY, hl - 0.02, containerRailMat, false, 1, 6, 1, true);
    addBox(0.10, TRAILER_BOX_HEIGHT + 0.02, 0.11, sx * (hw - 0.015), boxCenterY, -hl + 0.02, containerRailMat, false, 1, 6, 1, true);

    // Dense vertical container corrugation panels along the full length
    for (let rz = -hl + 0.34; rz <= hl - 0.34; rz += 0.44) {
      addBox(0.036, TRAILER_BOX_HEIGHT - 0.25, 0.15, sx * (hw + 0.008), boxCenterY, rz, containerBlueMat, false, 1, 4, 1, true);
      addBox(0.018, TRAILER_BOX_HEIGHT - 0.25, 0.04, sx * (hw + 0.026), boxCenterY, rz, containerRailMat, false, 1, 4, 1, true);
    }

    // Subtle thin bottom rub-rail stripe matching tractor paint (keeps default blue clean)
    addBox(0.016, 0.05, TRAILER_LENGTH - 0.32, sx * (hw + 0.031), TRAILER_BOX_BOTTOM_Y + 0.14, 0, accentMat, false, 1, 1, 20, true);

    // Amber side marker lights along lower rail + upper corner marker lamps
    for (let mz = -hl + 0.72; mz <= hl - 0.72; mz += 2.24) {
      addBox(0.03, 0.048, 0.12, sx * (hw + 0.032), TRAILER_BOX_BOTTOM_Y + 0.05, mz, amberMat);
    }
    addBox(0.032, 0.045, 0.11, sx * (hw + 0.032), TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.04, hl - 0.18, amberMat);
    addBox(0.032, 0.045, 0.11, sx * (hw + 0.032), TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.04, -hl + 0.18, redLightMat);

    // Iconic European white/silver horizontal slatted side underrun protection (pallet guard) between landing gear & tri-axle!
    const guardZ0 = -1.32;
    const guardZ1 = 1.98;
    const guardLen = guardZ1 - guardZ0;
    const guardMidZ = (guardZ0 + guardZ1) * 0.5;
    for (const gy of [TRAILER_BOX_BOTTOM_Y - 0.26, TRAILER_BOX_BOTTOM_Y - 0.44, TRAILER_BOX_BOTTOM_Y - 0.62]) {
      addBox(0.045, 0.082, guardLen, sx * (hw - 0.04), gy, guardMidZ, guardWhiteMat, true, 1, 1, 12, true);
    }
    // Vertical guard end/mid brackets connecting to chassis
    for (const gz of [guardZ0 + 0.06, -0.22, 0.88, guardZ1 - 0.06]) {
      addBox(0.055, 0.58, 0.075, sx * (hw - 0.04), TRAILER_BOX_BOTTOM_Y - 0.36, gz, guardWhiteMat, false, 1, 2, 1, true);
      addBox(0.54, 0.055, 0.055, sx * (hw - 0.30), TRAILER_BOX_BOTTOM_Y - 0.18, gz, chassisMat);
    }

    // Curved black plastic arch mudguards over all 3 axles of the tri-axle bogie!
    const archGeo = new THREE.CylinderGeometry(
      TRAILER_WHEEL_RADIUS + 0.08,
      TRAILER_WHEEL_RADIUS + 0.08,
      0.66,
      16,
      1,
      true,
      -Math.PI * 0.52,
      Math.PI * 1.04,
    );
    archGeo.rotateZ(Math.PI * 0.5);
    for (let a = 0; a < TRAILER_BOGIE_Z.length; a++) {
      const g = archGeo.clone();
      g.translate(sx * TRAILER_TRACK_HALF, -0.94, TRAILER_BOGIE_Z[a]);
      const m = new THREE.Mesh(g, darkTrimMat);
      m.castShadow = true;
      m.receiveShadow = true;
      bodyGroup.add(m);
      disposables.push(g);
      registerDeformable(m, false);
    }
    disposables.push(archGeo);
    // Mudguard continuous top rail joining the tri-axle arches
    addBox(0.68, 0.045, 3.24, sx * TRAILER_TRACK_HALF, TRAILER_BOX_BOTTOM_Y - 0.06, -3.32, darkTrimMat, false, 1, 1, 10);

    // Rear spare-wheel / pallet storage box behind the tri-axle bogie (visible in schematic!)
    if (sx === 1 || sx === -1) {
      addBox(0.52, 0.32, 0.62, sx * (hw - 0.32), TRAILER_BOX_BOTTOM_Y - 0.28, -4.98, chassisMat, true);
    }
  }

  // Front corrugated wall ribs & air/electrical junction box
  for (let rx = -hw + 0.34; rx <= hw - 0.34; rx += 0.44) {
    addBox(0.14, TRAILER_BOX_HEIGHT - 0.26, 0.036, rx, boxCenterY, hl + 0.008, containerBlueMat, false, 1, 4, 1, true);
  }
  addBox(0.54, 0.22, 0.11, 0, TRAILER_BOX_BOTTOM_Y + 0.38, hl + 0.04, darkTrimMat);
  addBox(0.06, 0.06, 0.08, 0.14, TRAILER_BOX_BOTTOM_Y + 0.38, hl + 0.09, redLightMat);
  addBox(0.06, 0.06, 0.08, -0.14, TRAILER_BOX_BOTTOM_Y + 0.38, hl + 0.09, amberMat);

  // Underbody twin heavy steel I-beam rails + transverse floor crossmembers
  for (const sx of [-0.56, 0.56]) {
    addBox(0.13, 0.22, TRAILER_LENGTH - 0.34, sx, TRAILER_BOX_BOTTOM_Y - 0.11, -0.06, chassisMat, false, 1, 1, 24);
    // Heavy telescoping landing gear legs, cross-brace & wide sand shoes at z = +2.38
    addBox(0.14, 0.72, 0.14, sx * 1.18, TRAILER_BOX_BOTTOM_Y - 0.42, 2.38, chassisMat, true, 1, 3, 1);
    addBox(0.28, 0.065, 0.28, sx * 1.18, TRAILER_BOX_BOTTOM_Y - 0.78, 2.38, chassisMat);
    addBox(0.055, 0.48, 0.055, sx * 1.18, TRAILER_BOX_BOTTOM_Y - 0.36, 2.02, darkTrimMat, false, 1, 2, 1);
  }
  addBox(1.28, 0.055, 0.055, 0, TRAILER_BOX_BOTTOM_Y - 0.46, 2.38, chassisMat, false, 4, 1, 1);
  addBox(0.09, 0.045, 0.26, 0.78, TRAILER_BOX_BOTTOM_Y - 0.36, 2.38, chromeMat);
  for (let cz = -hl + 0.52; cz <= hl - 0.52; cz += 0.72) {
    addBox(TRAILER_WIDTH - 0.28, 0.08, 0.065, 0, TRAILER_BOX_BOTTOM_Y - 0.04, cz, chassisMat, false, 6, 1, 1);
  }
  // Tri-axle bogie subframe rails
  for (const sx of [-0.56, 0.56]) {
    addBox(0.14, 0.15, 3.44, sx, TRAILER_BOX_BOTTOM_Y - 0.26, -3.32, darkTrimMat, false, 1, 1, 10);
  }

  // Kingpin apron plate & hardened steel kingpin engaging tractor's fifth wheel
  addBox(1.94, 0.07, 1.32, 0, TRAILER_BOX_BOTTOM_Y - 0.04, TRAILER_KINGPIN_LOCAL.z, chassisMat, false, 6, 1, 4);
  const pinGeo = new THREE.CylinderGeometry(0.072, 0.072, 0.18, 12);
  pinGeo.translate(TRAILER_KINGPIN_LOCAL.x, TRAILER_KINGPIN_LOCAL.y - 0.02, TRAILER_KINGPIN_LOCAL.z);
  const pinMesh = new THREE.Mesh(pinGeo, chromeMat);
  bodyGroup.add(pinMesh);
  disposables.push(pinGeo);
  registerDeformable(pinMesh, false);

  // Rear double barn doors (exact lower-right rear schematic!): center seal, 4 chrome locking rods, hinges, dock bumpers
  addBox(0.04, TRAILER_BOX_HEIGHT - 0.16, 0.045, 0, boxCenterY, -hl - 0.01, darkTrimMat, false, 1, 6, 1);
  addBox(TRAILER_WIDTH - 0.12, 0.08, 0.06, 0, TRAILER_BOX_BOTTOM_Y + 0.05, -hl - 0.015, containerRailMat, false, 6, 1, 1, true);
  addBox(TRAILER_WIDTH - 0.12, 0.08, 0.06, 0, TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.05, -hl - 0.015, containerRailMat, false, 6, 1, 1, true);

  for (const sx of [-1, 1]) {
    // Corrugated steel door relief panels
    addBox(0.92, TRAILER_BOX_HEIGHT - 0.34, 0.026, sx * 0.56, boxCenterY, -hl - 0.006, containerBlueMat, false, 3, 6, 1, true);
    // Twin vertical full-height chrome cam-locking rods per door
    addBox(0.038, TRAILER_BOX_HEIGHT - 0.24, 0.042, sx * 0.30, boxCenterY, -hl - 0.024, chromeMat, false, 1, 6, 1);
    addBox(0.038, TRAILER_BOX_HEIGHT - 0.24, 0.042, sx * 0.72, boxCenterY, -hl - 0.024, chromeMat, false, 1, 6, 1);
    // Door cam latches & keeper brackets
    for (const ly of [TRAILER_BOX_BOTTOM_Y + 0.22, TRAILER_BOX_BOTTOM_Y + 1.05, TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.22]) {
      addBox(0.08, 0.05, 0.052, sx * 0.30, ly, -hl - 0.028, darkTrimMat);
      addBox(0.08, 0.05, 0.052, sx * 0.72, ly, -hl - 0.028, darkTrimMat);
    }
    // Outer heavy door hinges (4 per side)
    for (let h = 0; h < 4; h++) {
      const hy = TRAILER_BOX_BOTTOM_Y + 0.32 + h * 0.62;
      addBox(0.16, 0.075, 0.048, sx * (hw - 0.14), hy, -hl - 0.024, darkTrimMat);
    }
    // Bottom black rubber dock bumpers
    addBox(0.18, 0.16, 0.10, sx * (hw - 0.26), TRAILER_BOX_BOTTOM_Y - 0.06, -hl - 0.02, darkTrimMat);
    // Crisp rectangular Euro rear taillight clusters (red brake/tail + amber blinker + white reverse)
    addBox(0.46, 0.14, 0.06, sx * 0.84, TRAILER_BOX_BOTTOM_Y - 0.28, -hl + 0.02, darkTrimMat);
    addBox(0.18, 0.10, 0.04, sx * 0.96, TRAILER_BOX_BOTTOM_Y - 0.28, -hl - 0.012, redLightMat);
    addBox(0.12, 0.10, 0.04, sx * 0.80, TRAILER_BOX_BOTTOM_Y - 0.28, -hl - 0.012, amberMat);
    addBox(0.10, 0.10, 0.04, sx * 0.68, TRAILER_BOX_BOTTOM_Y - 0.28, -hl - 0.012, reverseLightMat);
    // Top corner red marker lamps
    addBox(0.12, 0.06, 0.045, sx * (hw - 0.14), TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT - 0.04, -hl - 0.016, redLightMat);
    // Rear mudflaps behind tri-axle wheels
    addBox(0.68, 0.62, 0.036, sx * TRAILER_TRACK_HALF, TRAILER_BOX_BOTTOM_Y - 0.54, -hl + 0.12, darkTrimMat, false, 2, 2, 1);
    addBox(0.68, 0.06, 0.04, sx * TRAILER_TRACK_HALF, TRAILER_BOX_BOTTOM_Y - 0.82, -hl + 0.12, guardWhiteMat, false, 2, 1, 1, true);
  }
  // Rear license plate & dark Euro underride bumper bar
  addBox(0.42, 0.16, 0.03, 0, TRAILER_BOX_BOTTOM_Y - 0.26, -hl + 0.02, plateMat);
  addBox(TRAILER_WIDTH * 0.94, 0.14, 0.12, 0, TRAILER_BOX_BOTTOM_Y - 0.52, -hl + 0.02, guardWhiteMat, true, 6, 1, 1, true);
  for (const sx of [-0.66, 0.66]) {
    addBox(0.11, 0.42, 0.11, sx, TRAILER_BOX_BOTTOM_Y - 0.30, -hl + 0.02, chassisMat, false, 1, 2, 1);
  }

  // 6 Dual-Wheel Tri-Axle Bogie Hubs (3 axles × left/right × inner+outer dual tires = 12 tires!)
  const rimR = TRAILER_WHEEL_RADIUS * 0.54;
  const tireGeo = createTireLatheGeo(TRAILER_WHEEL_RADIUS, rimR * 0.96, TRAILER_WHEEL_WIDTH, 24);
  const rimGeo = new THREE.CylinderGeometry(rimR, rimR, TRAILER_WHEEL_WIDTH * 0.96, 18);
  rimGeo.rotateZ(Math.PI / 2);
  const drumGeo = new THREE.CylinderGeometry(rimR * 0.78, rimR * 0.78, TRAILER_WHEEL_WIDTH * 0.6, 16);
  drumGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(rimR * 0.38, rimR * 0.44, TRAILER_WHEEL_WIDTH * 1.12, 14);
  hubGeo.rotateZ(Math.PI / 2);
  const lugGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.04, 6);
  lugGeo.rotateZ(Math.PI / 2);
  const axleTubeGeo = new THREE.CylinderGeometry(0.072, 0.072, TRAILER_TRACK_HALF * 2, 10);
  axleTubeGeo.rotateZ(Math.PI / 2);
  disposables.push(tireGeo, rimGeo, drumGeo, hubGeo, lugGeo, axleTubeGeo);

  const dualSpacing = TRAILER_WHEEL_WIDTH * 1.08;
  for (let a = 0; a < TRAILER_BOGIE_Z.length; a++) {
    const az = TRAILER_BOGIE_Z[a];
    const axleGeo = axleTubeGeo.clone();
    axleGeo.translate(0, -0.94, az);
    const axleMesh = new THREE.Mesh(axleGeo, chassisMat);
    bodyGroup.add(axleMesh);
    disposables.push(axleGeo);
    registerDeformable(axleMesh, false);

    for (let s = 0; s < 2; s++) {
      const outSign = s === 0 ? 1 : -1;
      const pivot = new THREE.Group();
      pivot.position.set(outSign * TRAILER_TRACK_HALF, -0.94, az);

      const spinGroup = new THREE.Group();

      // Outer & inner dual tires on one bogie hub
      for (let d = 0; d < 2; d++) {
        const dx = d === 0 ? outSign * (dualSpacing * 0.52) : -outSign * (dualSpacing * 0.52);
        const tire = new THREE.Mesh(tireGeo, rubberMat);
        tire.castShadow = true;
        tire.receiveShadow = true;
        tire.position.x = dx;
        const rim = new THREE.Mesh(rimGeo, aluMat);
        rim.position.x = dx;
        spinGroup.add(tire, rim);
      }

      const drum = new THREE.Mesh(drumGeo, chassisMat);
      drum.position.x = -outSign * (dualSpacing * 0.8);
      const hub = new THREE.Mesh(hubGeo, chromeMat);
      hub.position.x = outSign * (dualSpacing * 0.52);
      spinGroup.add(drum, hub);

      for (let ln = 0; ln < 8; ln++) {
        const la = (ln / 8) * Math.PI * 2;
        const lug = new THREE.Mesh(lugGeo, darkTrimMat);
        lug.position.set(
          outSign * (dualSpacing * 0.52 + TRAILER_WHEEL_WIDTH * 0.49),
          Math.cos(la) * rimR * 0.62,
          Math.sin(la) * rimR * 0.62,
        );
        spinGroup.add(lug);
      }

      pivot.add(spinGroup);
      root.add(pivot);
      wheelPivots.push(pivot);
      wheelSpinGroups.push(spinGroup);
    }
  }

  // Soft contact shadow directly underneath the long container trailer
  const shadowGeo = new THREE.PlaneGeometry(TRAILER_WIDTH * 1.4, TRAILER_LENGTH * 1.09);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  disposables.push(shadowGeo, shadowMat);

  bodyGroup.traverse((obj) => {
    if (obj === bodyGroup) return;
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  });

  const syncDeformation = (lat: SoftBodyLattice, recomputeNormals = true) => {
    const nodes = lat.nodes;
    for (let r = 0; r < deformables.length; r++) {
      const rec = deformables[r];
      const posAttr = rec.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const colAttr = rec.hasVertexColors
        ? (rec.mesh.geometry.attributes.color as THREE.BufferAttribute)
        : null;
      const arr = posAttr.array as Float32Array;
      const base = rec.basePositions;
      const { k, indices, weights } = rec.binding;
      const vCount = arr.length / 3;

      for (let v = 0; v < vCount; v++) {
        let dx = 0;
        let dy = 0;
        let dz = 0;
        let strain = 0;
        const bk = v * k;
        for (let j = 0; j < k; j++) {
          const w = weights[bk + j];
          if (w < 0.001) continue;
          const n = nodes[indices[bk + j]];
          dx += (n.pos.x - n.rest.x) * w;
          dy += (n.pos.y - n.rest.y) * w;
          dz += (n.pos.z - n.rest.z) * w;
          if (n.strain * w > strain) strain = n.strain * w;
        }
        strain = Math.min(1, strain * 2.2);

        const o = v * 3;
        const bx = base[o];
        const by = base[o + 1];
        const bz = base[o + 2];
        let extra = 0;
        if (strain > 0.22 && rec.hasVertexColors) {
          extra = Math.sin(bz * 15 + by * 11 + bx * 9) * strain * 0.018;
        }

        arr[o] = bx + dx + (Math.abs(bx) > 1.05 ? extra : 0);
        arr[o + 1] = by + dy + (by > 1.85 ? extra : 0);
        arr[o + 2] = bz + dz;

        if (colAttr) {
          const shade = 1.0 - strain * 0.24;
          colAttr.setXYZ(v, shade, shade * (1 - strain * 0.04), shade * (1 - strain * 0.06));
        }
      }

      posAttr.needsUpdate = true;
      if (colAttr) colAttr.needsUpdate = true;
      if (recomputeNormals) {
        rec.mesh.geometry.computeVertexNormals();
      }
    }
  };

  return {
    root,
    wheelSpinGroups,
    wheelPivots,
    contactShadow,
    syncDeformation,
    setPaint: (paint: PaintFinish) => {
      accentMat.color.setHex(paint.hex);
      accentMat.metalness = paint.metalness;
      accentMat.roughness = paint.roughness;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
