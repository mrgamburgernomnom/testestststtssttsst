import * as THREE from 'three';
import { VehicleSpec } from './types';
import { smoothCarBodyNormals } from './modelGeometry';

export interface CabinRegisterFn {
  (mesh: THREE.Mesh, hasVertexColors?: boolean, isHood?: boolean): void;
}

export interface CabinMaterials {
  paintMaterial: THREE.MeshPhysicalMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  glassCrackMat: THREE.MeshBasicMaterial;
}

function ensureWhiteColors(geo: THREE.BufferGeometry): void {
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function orientMatrixBetween(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  outwardHint?: THREE.Vector3,
): { matrix: THREE.Matrix4; length: number } {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = Math.max(0.01, dir.length());
  const yAxis = dir.clone().divideScalar(len);
  const hint = outwardHint ? outwardHint.clone().normalize() : new THREE.Vector3(1, 0, 0);
  // Ensure hint is not collinear with yAxis
  if (Math.abs(hint.dot(yAxis)) > 0.96) {
    hint.set(0, 0, 1);
  }
  const zAxis = new THREE.Vector3().crossVectors(hint, yAxis).normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
  const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  m.setPosition(mid);
  return { matrix: m, length: len };
}

/**
 * Builds a structural pillar (A/B/C) spanning cleanly between two 3D anchor points
 * and bakes the transform into geometry vertices so soft-body skinning bends it smoothly.
 */
export function makePillar(
  bodyGroup: THREE.Group,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  thicknessX: number,
  thicknessZ: number,
  mat: THREE.Material,
  register: CabinRegisterFn,
  disposables: Array<{ dispose: () => void }>,
  options?: {
    outwardHint?: THREE.Vector3;
    hasVertexColors?: boolean;
    segY?: number;
    castShadow?: boolean;
  },
): THREE.Mesh {
  const { matrix, length } = orientMatrixBetween(p1, p2, options?.outwardHint);
  const fullLen = length + 0.025;
  const isThinTrim = Math.max(thicknessX, thicknessZ) < 0.045;
  const geo = new THREE.BoxGeometry(
    thicknessX,
    fullLen,
    thicknessZ,
    isThinTrim ? 2 : 4,
    options?.segY ?? 5,
    isThinTrim ? 2 : 4,
  );
  // Softly round the pillar cross-section so light glides smoothly across A/B/C pillars
  const pAttr = geo.attributes.position as THREE.BufferAttribute;
  const hx = Math.max(0.001, thicknessX * 0.5);
  const hz = Math.max(0.001, thicknessZ * 0.5);
  for (let i = 0; i < pAttr.count; i++) {
    let x = pAttr.getX(i);
    let z = pAttr.getZ(i);
    const nx = x / hx;
    const nz = z / hz;
    const rr = Math.sqrt(nx * nx + nz * nz);
    if (rr > 0.001) {
      // Superellipse exponent ~3.4 gives soft automotive stamped pillar edges
      const se = Math.pow(Math.pow(Math.abs(nx), 3.4) + Math.pow(Math.abs(nz), 3.4), 1 / 3.4);
      const scale = Math.min(1, se > 0.001 ? 1 / se : 1);
      const blend = isThinTrim ? 0.55 : 0.88;
      x *= THREE.MathUtils.lerp(1, scale, blend);
      z *= THREE.MathUtils.lerp(1, scale, blend);
    }
    pAttr.setX(i, x);
    pAttr.setZ(i, z);
  }
  pAttr.needsUpdate = true;
  geo.applyMatrix4(matrix);
  if (options?.hasVertexColors) {
    ensureWhiteColors(geo);
  }
  smoothCarBodyNormals(geo, 78);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = options?.castShadow ?? true;
  mesh.receiveShadow = true;
  bodyGroup.add(mesh);
  register(mesh, options?.hasVertexColors ?? false);
  disposables.push(geo);
  return mesh;
}

/**
 * Builds a crisp thin trim strip (rubber window seal, chrome gutter, vent divider, header bar).
 */
export function makeTrimBar(
  bodyGroup: THREE.Group,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  thickness: number,
  mat: THREE.Material,
  register: CabinRegisterFn,
  disposables: Array<{ dispose: () => void }>,
  outwardHint?: THREE.Vector3,
): THREE.Mesh {
  return makePillar(bodyGroup, p1, p2, thickness, thickness, mat, register, disposables, {
    outwardHint,
    segY: 3,
    castShadow: false,
  });
}

/**
 * Builds an exact bilinear glass quad between 4 3D corner points (bl, br, tr, tl)
 * so windows sit flush inside their A/B/C pillars with zero gaps.
 */
export function makeGlassQuad(
  bodyGroup: THREE.Group,
  bl: THREE.Vector3,
  br: THREE.Vector3,
  tr: THREE.Vector3,
  tl: THREE.Vector3,
  mat: THREE.Material,
  register: CabinRegisterFn,
  disposables: Array<{ dispose: () => void }>,
  options?: {
    segU?: number;
    segV?: number;
    renderOrder?: number;
    curveOut?: number;
    curveDir?: THREE.Vector3;
    crackMat?: THREE.Material;
  },
): THREE.Mesh {
  const segU = options?.segU ?? 6;
  const segV = options?.segV ?? 4;
  const curveOut = options?.curveOut ?? 0;
  const curveDir = options?.curveDir;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const bot = new THREE.Vector3();
  const top = new THREE.Vector3();
  const pt = new THREE.Vector3();

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      bot.lerpVectors(bl, br, u);
      top.lerpVectors(tl, tr, u);
      pt.lerpVectors(bot, top, v);
      if (curveOut !== 0 && curveDir) {
        const arch = Math.sin(u * Math.PI) * curveOut;
        pt.addScaledVector(curveDir, arch);
      }
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }

  const row = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * row + iu;
      const b = a + 1;
      const c = (iv + 1) * row + iu;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = options?.renderOrder ?? 2;
  bodyGroup.add(mesh);
  register(mesh);
  disposables.push(geo);

  if (options?.crackMat) {
    const crackGeo = geo.clone();
    const normAttr = crackGeo.attributes.normal as THREE.BufferAttribute;
    const posAttr = crackGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      posAttr.setXYZ(
        i,
        posAttr.getX(i) + normAttr.getX(i) * 0.005,
        posAttr.getY(i) + normAttr.getY(i) * 0.005,
        posAttr.getZ(i) + normAttr.getZ(i) * 0.005,
      );
    }
    posAttr.needsUpdate = true;
    const crackMesh = new THREE.Mesh(crackGeo, options.crackMat);
    crackMesh.renderOrder = (options?.renderOrder ?? 2) + 1;
    bodyGroup.add(crackMesh);
    register(crackMesh);
    disposables.push(crackGeo);
  }

  return mesh;
}

/**
 * Builds a thin sculpted roof shell with curved compound crown, rolled eaves, and finished dark headliner underside.
 */
export function buildRoofShell(
  bodyGroup: THREE.Group,
  opts: {
    roofStartZ: number;
    roofEndZ: number;
    halfWidth: number;
    edgeY: number;
    crownY: number;
    crownZ?: number;
    thickness?: number;
    cornerRound?: number;
    headlinerColor?: number;
  },
  mats: CabinMaterials,
  register: CabinRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): void {
  const len = opts.roofEndZ - opts.roofStartZ;
  const midZ = (opts.roofStartZ + opts.roofEndZ) * 0.5;
  const thickness = opts.thickness ?? 0.048;
  const crownZ = opts.crownZ ?? 0.022;
  const cornerRound = Math.max(opts.cornerRound ?? 0.045, 0.032);

  const roofGeo = new THREE.BoxGeometry(opts.halfWidth * 2, thickness, len, 18, 3, 18);
  const rp = roofGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    let x = rp.getX(i);
    let y = rp.getY(i);
    let zLocal = rp.getZ(i);
    const ux = x / Math.max(0.01, opts.halfWidth);
    const uz = zLocal / Math.max(0.01, len * 0.5);
    const uy = y / Math.max(0.001, thickness * 0.5); // -1..+1

    // Smooth compound corner rounding in plan view (stronger automotive sweep!)
    const cornerPow = ux * ux * uz * uz;
    const roundAmt = Math.max(cornerRound, 0.058);
    x *= 1 - uz * uz * roundAmt - cornerPow * roundAmt * 0.85;
    zLocal *= 1 - ux * ux * roundAmt * 0.72;

    // Rolled outer eave bevel so the roof edge catches soft liquid specular highlights
    const eaveDropX = Math.max(0, Math.abs(ux) - 0.62) / 0.38;
    const eaveDropZ = Math.max(0, Math.abs(uz) - 0.70) / 0.30;
    const eaveBevel = (eaveDropX * eaveDropX + eaveDropZ * eaveDropZ) * thickness * 0.68;

    const domeX = Math.max(0, 1 - ux * ux * 0.92) * opts.crownY * 1.38;
    const domeZ = Math.max(0, 1 - uz * uz * 0.70) * crownZ * 1.35;
    const halfT = thickness * 0.62;
    y = opts.edgeY + uy * halfT + domeX + domeZ - (uy >= 0 ? eaveBevel : eaveBevel * 0.22 + 0.01);
    // Slight inward tuck at lower edge
    if (uy < 0) {
      x *= 1 - (eaveDropX * eaveDropX) * 0.025;
    }
    rp.setXYZ(i, x, y, zLocal + midZ);
  }
  ensureWhiteColors(roofGeo);
  smoothCarBodyNormals(roofGeo, 82);
  const roof = new THREE.Mesh(roofGeo, mats.paintMaterial);
  roof.castShadow = true;
  roof.receiveShadow = true;
  bodyGroup.add(roof);
  register(roof, true);
  disposables.push(roofGeo);

  // Dark headliner ceiling panel slightly below the roof shell
  const hlMat = new THREE.MeshStandardMaterial({
    color: opts.headlinerColor ?? 0x262930,
    roughness: 0.92,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const hlGeo = new THREE.PlaneGeometry(opts.halfWidth * 1.88, len * 0.94, 8, 8);
  hlGeo.rotateX(Math.PI * 0.5);
  const hp = hlGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i);
    const zLocal = hp.getZ(i);
    const ux = x / Math.max(0.01, opts.halfWidth);
    const uz = zLocal / Math.max(0.01, len * 0.5);
    const dome =
      Math.max(0, 1 - ux * ux * 0.92) * opts.crownY * 0.85 +
      Math.max(0, 1 - uz * uz * 0.68) * crownZ * 0.8;
    hp.setXYZ(i, x, opts.edgeY - thickness * 0.48 + dome, zLocal + midZ);
  }
  hlGeo.computeVertexNormals();
  const headliner = new THREE.Mesh(hlGeo, hlMat);
  bodyGroup.add(headliner);
  register(headliner);

  // Subtle interior dome lamp in roof center
  const lampGeo = new THREE.BoxGeometry(0.11, 0.018, 0.065);
  lampGeo.translate(0, opts.edgeY - thickness * 0.5 + opts.crownY * 0.82, midZ + 0.06);
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfde68a,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const lamp = new THREE.Mesh(lampGeo, lampMat);
  bodyGroup.add(lamp);
  register(lamp);
  disposables.push(hlMat, hlGeo, lampGeo, lampMat);
}

export interface DetailedInteriorConfig {
  floorY: number;
  beltY: number;
  innerHalfWidth: number;
  frontZ: number;
  rearZ: number;
  dashZ: number;
  dashTopY: number;
  seatFrontZ: number;
  seatType: 'bucket' | 'bench';
  hasRearBench: boolean;
  rearBenchZ?: number;
  hasParcelShelf?: boolean;
  hasConsole: boolean;
  steerX: number;
  steerY: number;
  steerZ: number;
  steerRadius: number;
  steerTilt: number;
  steerSpokes: 2 | 3 | 4;
  gaugeCount: 2 | 3 | 5;
  mirrorZ: number;
  mirrorY: number;
  upholsteryHex: number;
  dashHex: number;
  carpetHex: number;
  accentHex?: number;
  gaugeGlowHex?: number;
  woodDash?: boolean;
  brassBezels?: boolean;
  tallShifter?: boolean;
  dualTransferLever?: boolean;
  doorCardTargets?: Array<{ side: -1 | 1; zMin: number; zMax: number; target: THREE.Group }>;
}

/**
 * Builds a complete 3D vehicle interior clearly visible through clear automotive glass:
 * floor carpet, center tunnel, door cards, firewall & pedals, contoured seats with bolsters
 * & headrests, rear bench/parcel shelf, sculpted dashboard with glowing instrument dials,
 * console, gear shifter, handbrake, rearview mirror, steering column & live-rotating wheel.
 */
export function buildDetailedInterior(
  bodyGroup: THREE.Group,
  cfg: DetailedInteriorConfig,
  mats: CabinMaterials,
  register: CabinRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const uphMat = new THREE.MeshStandardMaterial({
    color: cfg.upholsteryHex,
    roughness: 0.82,
    metalness: 0.04,
  });
  const uphDarkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(cfg.upholsteryHex).multiplyScalar(0.68).getHex(),
    roughness: 0.88,
    metalness: 0.04,
  });
  const dashMat = new THREE.MeshStandardMaterial({
    color: cfg.dashHex,
    roughness: cfg.woodDash ? 0.36 : 0.78,
    metalness: cfg.woodDash ? 0.14 : 0.08,
  });
  const carpetMat = new THREE.MeshStandardMaterial({
    color: cfg.carpetHex,
    roughness: 0.96,
    metalness: 0.0,
  });
  const gaugeFaceMat = new THREE.MeshStandardMaterial({
    color: cfg.brassBezels ? 0xf5ecd6 : 0x11151b,
    emissive: cfg.gaugeGlowHex ?? 0x34d399,
    emissiveIntensity: cfg.brassBezels ? 0.35 : 0.65,
    roughness: 0.35,
  });
  const bezelMat = cfg.brassBezels
    ? new THREE.MeshStandardMaterial({ color: 0xc9a356, metalness: 0.88, roughness: 0.28 })
    : mats.chromeMat;
  const accentMat = new THREE.MeshStandardMaterial({
    color: cfg.accentHex ?? 0x111419,
    roughness: 0.45,
    metalness: 0.25,
  });

  disposables.push(uphMat, uphDarkMat, dashMat, carpetMat, gaugeFaceMat, accentMat);
  if (cfg.brassBezels) disposables.push(bezelMat);

  const hw = cfg.innerHalfWidth;
  const cabinLen = cfg.frontZ - cfg.rearZ;
  const cabinMidZ = (cfg.frontZ + cfg.rearZ) * 0.5;

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotX = 0,
    rotZ = 0,
    doRegister = true,
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rotX !== 0) geo.rotateX(rotX);
    if (rotZ !== 0) geo.rotateZ(rotZ);
    geo.translate(x, y, z);
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    bodyGroup.add(m);
    if (doRegister) register(m);
    disposables.push(geo);
    return m;
  };

  // 1. Floor pan carpet + center transmission tunnel + front firewall
  addBox(hw * 2.02, 0.045, cabinLen * 1.02, 0, cfg.floorY, cabinMidZ, carpetMat);
  addBox(0.24, 0.14, cabinLen * 0.96, 0, cfg.floorY + 0.075, cabinMidZ + 0.04, carpetMat);
  addBox(hw * 2.0, cfg.beltY - cfg.floorY + 0.02, 0.07, 0, (cfg.beltY + cfg.floorY) * 0.5, cfg.frontZ + 0.01, dashMat);

  // Driver pedals (+X side)
  for (let p = 0; p < 3; p++) {
    addBox(0.045, 0.07, 0.018, cfg.steerX - 0.09 + p * 0.085, cfg.floorY + 0.17, cfg.frontZ - 0.08, mats.chromeMat, 0.35);
  }

  // 2. Inner door cards (upholstered trim panels + armrests + grab handles)
  const cardH = Math.max(0.28, cfg.beltY - cfg.floorY - 0.04);
  const addCardTo = (
    target: THREE.Group,
    side: -1 | 1,
    z0: number,
    z1: number,
    withArmrest: boolean,
  ) => {
    const len = Math.max(0.2, z1 - z0);
    const midZ = (z0 + z1) * 0.5;
    const addTargetBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      geo.translate(x, y, z);
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      target.add(m);
      register(m);
      disposables.push(geo);
    };
    addTargetBox(0.055, cardH, len, side * (hw - 0.018), cfg.floorY + cardH * 0.5 + 0.02, midZ, uphDarkMat);
    addTargetBox(0.072, 0.042, len, side * (hw - 0.01), cfg.beltY - 0.005, midZ, mats.darkTrimMat);
    if (withArmrest) {
      addTargetBox(0.07, 0.052, Math.min(0.42, len * 0.55), side * (hw - 0.055), cfg.beltY - cardH * 0.42, midZ - len * 0.04, uphMat);
      addTargetBox(0.022, 0.026, 0.08, side * (hw - 0.048), cfg.beltY - 0.13, midZ + len * 0.12, mats.chromeMat);
    }
  };

  if (cfg.doorCardTargets && cfg.doorCardTargets.length > 0) {
    for (const dt of cfg.doorCardTargets) {
      addCardTo(dt.target, dt.side, dt.zMin, dt.zMax, true);
    }
  } else {
    for (const side of [-1, 1]) {
      addBox(0.055, cardH, cabinLen * 0.96, side * (hw - 0.018), cfg.floorY + cardH * 0.5 + 0.02, cabinMidZ, uphDarkMat);
      // Top black/dark door sill cap rail
      addBox(0.075, 0.042, cabinLen * 0.98, side * (hw - 0.01), cfg.beltY - 0.005, cabinMidZ, mats.darkTrimMat);
      // Horizontal armrest
      addBox(0.075, 0.055, Math.min(0.46, cabinLen * 0.44), side * (hw - 0.055), cfg.beltY - cardH * 0.42, cfg.seatFrontZ + 0.14, uphMat);
      // Door pull/latch accent
      addBox(0.022, 0.028, 0.085, side * (hw - 0.048), cfg.beltY - 0.13, cfg.seatFrontZ + 0.28, mats.chromeMat);
    }
  }

  // 3. Sculpted Dashboard with instrument binnacle, glowing gauges, radio, vents & glovebox
  const dashH = Math.max(0.18, cfg.dashTopY - cfg.floorY - 0.16);
  const dashD = 0.28;
  const dashCenterY = cfg.dashTopY - dashH * 0.5;
  addBox(hw * 1.98, dashH, dashD, 0, dashCenterY, cfg.dashZ, dashMat);
  // Padded upper dash top cowl
  addBox(hw * 1.96, 0.042, dashD + 0.04, 0, cfg.dashTopY + 0.008, cfg.dashZ + 0.015, mats.darkTrimMat);
  // Lower dash knee lip / tray
  addBox(hw * 1.92, 0.045, 0.16, 0, cfg.dashTopY - dashH, cfg.dashZ - 0.03, mats.darkTrimMat);

  // Driver instrument binnacle hood over gauges
  const clusterW = cfg.gaugeCount === 5 ? 0.52 : cfg.gaugeCount === 3 ? 0.36 : 0.28;
  addBox(clusterW + 0.06, 0.13, 0.1, cfg.steerX, cfg.dashTopY + 0.03, cfg.dashZ - 0.08, mats.darkTrimMat);
  addBox(clusterW + 0.04, 0.11, 0.025, cfg.steerX, cfg.dashTopY + 0.025, cfg.dashZ - 0.132, dashMat);

  // Individual glowing circular instrument dials facing the driver (-Z)
  for (let gi = 0; gi < cfg.gaugeCount; gi++) {
    const t = gi / (cfg.gaugeCount - 1) - 0.5;
    const gx = cfg.steerX + t * (clusterW - 0.08);
    const isCenter = cfg.gaugeCount === 5 ? gi === 2 : gi === 0;
    const r = isCenter && cfg.gaugeCount === 5 ? 0.044 : 0.034;

    const ringGeo = new THREE.TorusGeometry(r, 0.006, 6, 16);
    ringGeo.translate(gx, cfg.dashTopY + 0.025, cfg.dashZ - 0.146);
    const faceGeo = new THREE.CircleGeometry(r * 0.92, 16);
    faceGeo.rotateY(Math.PI);
    faceGeo.translate(gx, cfg.dashTopY + 0.025, cfg.dashZ - 0.145);

    const ring = new THREE.Mesh(ringGeo, bezelMat);
    const face = new THREE.Mesh(faceGeo, gaugeFaceMat);
    bodyGroup.add(ring, face);
    register(ring);
    register(face);
    disposables.push(ringGeo, faceGeo);
  }

  // Center radio / climate panel & glovebox trim line
  addBox(0.24, 0.12, 0.03, 0, cfg.dashTopY - 0.08, cfg.dashZ - dashD * 0.5 - 0.008, mats.darkTrimMat);
  addBox(hw * 0.56, 0.095, 0.015, -hw * 0.48, cfg.dashTopY - 0.09, cfg.dashZ - dashD * 0.5 - 0.006, uphDarkMat);
  addBox(0.08, 0.018, 0.02, -hw * 0.48, cfg.dashTopY - 0.075, cfg.dashZ - dashD * 0.5 - 0.014, mats.chromeMat);

  // 4. Center Console, Gear Shifter & Handbrake Lever
  const consoleTopY = cfg.floorY + 0.24;
  if (cfg.hasConsole) {
    const conLen = Math.max(0.45, cfg.dashZ - cfg.seatFrontZ + 0.18);
    addBox(0.2, 0.18, conLen, 0, cfg.floorY + 0.15, (cfg.dashZ + cfg.seatFrontZ) * 0.5 - 0.02, mats.darkTrimMat);
  }
  // Shifter boot
  const shifterZ = cfg.dashZ - 0.34;
  addBox(0.11, 0.055, 0.11, 0, consoleTopY + 0.015, shifterZ, mats.darkTrimMat);
  const stalkH = cfg.tallShifter ? 0.46 : 0.24;
  const stalkGeo = new THREE.CylinderGeometry(0.011, 0.013, stalkH, 8);
  stalkGeo.rotateX(cfg.tallShifter ? -0.18 : -0.12);
  stalkGeo.translate(0, consoleTopY + stalkH * 0.5, shifterZ - 0.02);
  const stalk = new THREE.Mesh(stalkGeo, mats.chromeMat);
  const knobGeo = new THREE.SphereGeometry(0.026, 10, 8);
  knobGeo.translate(0, consoleTopY + stalkH + (cfg.tallShifter ? -0.01 : 0.0), shifterZ - (cfg.tallShifter ? 0.06 : 0.035));
  const knob = new THREE.Mesh(knobGeo, accentMat);
  bodyGroup.add(stalk, knob);
  register(stalk);
  register(knob);
  disposables.push(stalkGeo, knobGeo);

  // Optional 4x4 transfer-case lever (Ford F-150)
  if (cfg.dualTransferLever) {
    const tGeo = new THREE.CylinderGeometry(0.009, 0.011, 0.34, 8);
    tGeo.rotateX(0.12);
    tGeo.translate(0.075, consoleTopY + 0.15, shifterZ + 0.06);
    const tKnobGeo = new THREE.SphereGeometry(0.02, 8, 8);
    tKnobGeo.translate(0.075, consoleTopY + 0.32, shifterZ + 0.08);
    const tLever = new THREE.Mesh(tGeo, mats.darkTrimMat);
    const tKnob = new THREE.Mesh(tKnobGeo, mats.darkTrimMat);
    bodyGroup.add(tLever, tKnob);
    register(tLever);
    register(tKnob);
    disposables.push(tGeo, tKnobGeo);
  }

  // Handbrake lever
  addBox(0.032, 0.035, 0.22, -0.04, consoleTopY + 0.05, cfg.seatFrontZ + 0.06, mats.darkTrimMat, 0.25);

  // 5. Front Seats (Bucket or Full-Width Bench)
  const seatBaseY = cfg.floorY + 0.22;
  if (cfg.seatType === 'bucket') {
    const seatW = Math.min(0.48, hw * 0.72);
    const sxOffset = Math.min(hw - seatW * 0.56, Math.max(0.28, Math.abs(cfg.steerX)));
    for (const side of [-1, 1]) {
      const sx = side * sxOffset;
      // Lower cushion + side thigh bolsters
      addBox(seatW, 0.11, 0.46, sx, seatBaseY, cfg.seatFrontZ + 0.18, uphMat);
      for (const b of [-1, 1]) {
        addBox(0.075, 0.075, 0.42, sx + b * (seatW * 0.46), seatBaseY + 0.05, cfg.seatFrontZ + 0.18, uphDarkMat);
      }
      // Angled backrest + side torso bolsters
      const backH = Math.max(0.44, cfg.beltY - seatBaseY + 0.28);
      addBox(seatW * 0.96, backH, 0.115, sx, seatBaseY + backH * 0.48, cfg.seatFrontZ - 0.04, uphMat, -0.2);
      for (const b of [-1, 1]) {
        addBox(0.075, backH * 0.88, 0.135, sx + b * (seatW * 0.46), seatBaseY + backH * 0.44, cfg.seatFrontZ - 0.01, uphDarkMat, -0.2);
      }
      // Headrest on twin chrome posts
      const hrY = seatBaseY + backH + 0.08;
      const hrZ = cfg.seatFrontZ - 0.04 - Math.sin(0.2) * (backH * 0.55);
      for (const px of [-0.07, 0.07]) {
        addBox(0.014, 0.11, 0.014, sx + px, hrY - 0.06, hrZ, mats.chromeMat);
      }
      addBox(0.23, 0.14, 0.095, sx, hrY + 0.01, hrZ, uphMat, -0.1);
    }
  } else {
    // Classic full-width ribbed bench seat (1934 Patent Coupe & 1979 Ford F-150)
    const benchW = hw * 1.84;
    const backH = Math.max(0.4, cfg.beltY - seatBaseY + 0.24);
    addBox(benchW, 0.14, 0.48, 0, seatBaseY + 0.02, cfg.seatFrontZ + 0.18, uphMat);
    addBox(benchW, backH, 0.13, 0, seatBaseY + backH * 0.48, cfg.seatFrontZ - 0.04, uphMat, -0.16);
    // Subtle vertical pleat ribs
    const ribs = 6;
    for (let i = 0; i < ribs; i++) {
      const rx = ((i / (ribs - 1)) - 0.5) * (benchW * 0.82);
      addBox(0.04, backH * 0.88, 0.02, rx, seatBaseY + backH * 0.48, cfg.seatFrontZ + 0.032, uphDarkMat, -0.16);
    }
  }

  // 6. Optional Rear Bench Seat & Rear Parcel Shelf
  if (cfg.hasRearBench && cfg.rearBenchZ !== undefined) {
    const rbZ = cfg.rearBenchZ;
    const rw = hw * 1.78;
    const rbH = Math.max(0.32, cfg.beltY - seatBaseY + 0.16);
    addBox(rw, 0.13, 0.42, 0, seatBaseY + 0.01, rbZ + 0.14, uphMat);
    addBox(rw, rbH, 0.12, 0, seatBaseY + rbH * 0.46, rbZ - 0.08, uphMat, -0.2);
    if (cfg.hasParcelShelf) {
      const shelfDepth = Math.max(0.18, rbZ - 0.08 - cfg.rearZ);
      addBox(rw * 1.04, 0.045, shelfDepth, 0, cfg.beltY - 0.02, (rbZ - 0.08 + cfg.rearZ) * 0.5, carpetMat);
    }
  }

  // 7. Interior Rearview Mirror hanging from upper windshield header
  addBox(0.018, 0.09, 0.018, 0, cfg.mirrorY, cfg.mirrorZ, mats.darkTrimMat, 0.2);
  addBox(0.18, 0.052, 0.024, 0, cfg.mirrorY - 0.052, cfg.mirrorZ - 0.012, mats.darkTrimMat);

  // 8. Static Steering Column & Turn-Signal Stalk leading directly to the rotating wheel
  const colEnd = new THREE.Vector3(cfg.steerX, cfg.steerY, cfg.steerZ);
  const colStart = new THREE.Vector3(cfg.steerX, cfg.steerY - 0.16, cfg.dashZ + 0.06);
  const colDir = new THREE.Vector3().subVectors(colEnd, colStart);
  const colLen = colDir.length();
  const colGeo = new THREE.CylinderGeometry(0.026, 0.032, colLen, 10);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), colDir.clone().normalize());
  colGeo.applyMatrix4(new THREE.Matrix4().compose(colStart.clone().addScaledVector(colDir, 0.5), q, new THREE.Vector3(1, 1, 1)));
  const colMesh = new THREE.Mesh(colGeo, cfg.brassBezels ? bezelMat : mats.darkTrimMat);
  bodyGroup.add(colMesh);
  register(colMesh);
  disposables.push(colGeo);

  // Turn signal stalk
  addBox(0.13, 0.014, 0.014, cfg.steerX + 0.07, cfg.steerY - 0.01, cfg.steerZ + 0.055, mats.darkTrimMat);

  // 9. Live-Rotating Steering Wheel Pivot (NOT registered so rotation never fights deformation!)
  const pivot = new THREE.Group();
  pivot.position.set(cfg.steerX, cfg.steerY, cfg.steerZ);
  pivot.rotation.x = cfg.steerTilt;

  const rimGeo = new THREE.TorusGeometry(cfg.steerRadius, 0.016, 10, 26);
  const rim = new THREE.Mesh(rimGeo, mats.darkTrimMat);
  const hubGeo = new THREE.CylinderGeometry(0.044, 0.038, 0.048, 14);
  hubGeo.rotateX(Math.PI * 0.5);
  const hub = new THREE.Mesh(hubGeo, mats.darkTrimMat);
  pivot.add(rim, hub);
  disposables.push(rimGeo, hubGeo);

  const spokeMat = cfg.steerSpokes === 2 ? mats.darkTrimMat : bezelMat;
  if (cfg.steerSpokes === 2) {
    const spGeo = new THREE.BoxGeometry(cfg.steerRadius * 1.9, 0.032, 0.018);
    const sp = new THREE.Mesh(spGeo, spokeMat);
    pivot.add(sp);
    disposables.push(spGeo);
  } else {
    for (let s = 0; s < cfg.steerSpokes; s++) {
      const a = cfg.steerSpokes === 3
        ? (s === 0 ? Math.PI : s === 1 ? Math.PI * 0.16 : -Math.PI * 0.16)
        : (s / 4) * Math.PI * 2 + Math.PI * 0.25;
      const spGeo = new THREE.BoxGeometry(cfg.steerRadius * 0.94, 0.022, 0.016);
      spGeo.translate(cfg.steerRadius * 0.46, 0, 0);
      spGeo.rotateZ(a);
      const sp = new THREE.Mesh(spGeo, spokeMat);
      pivot.add(sp);
      disposables.push(spGeo);
    }
  }
  const hornGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.052, 12);
  hornGeo.rotateX(Math.PI * 0.5);
  const horn = new THREE.Mesh(hornGeo, bezelMat);
  pivot.add(horn);
  disposables.push(hornGeo);

  bodyGroup.add(pivot);
  return pivot;
}

/**
 * Utility to compute default cabin floor height from VehicleSpec.
 */
export function getDefaultCabinFloorY(spec: VehicleSpec): number {
  if (spec.isCoupe || spec.isHypercar) return -0.08;
  if (spec.isTruck) return 0.42;
  if (spec.isPickup) return 0.14;
  if (spec.isClassic1934) return 0.09;
  return 0.04;
}
