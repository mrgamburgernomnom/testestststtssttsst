import * as THREE from 'three';
import { createBoulderGeo, createSpruceCrownGeo } from './modelGeometry';
import { ProceduralTextureSet } from './textures';
import { RampSurface, SolidBox, SolidCylinder, WorldCollisionResult } from './world';

export const MOUNTAIN_HALF_ROAD = 11.0; // 22m wide high-speed mountain highway
export const MOUNTAIN_SUMMIT_Z = -605;
export const MOUNTAIN_DESCENT_END_Z = 280;
export const MOUNTAIN_ABYSS_EDGE_Z = 335; // sheer cliff drop-off at the end!
export const MOUNTAIN_VALLEY_Z = 300;
export const MOUNTAIN_PEAK_HEIGHT = 225; // towering 225m vertical drop!
export const MOUNTAIN_ABYSS_FLOOR = -140; // deep misty canyon floor below the cliff!
export const MOUNTAIN_LIMIT_X = 320;
export const MOUNTAIN_LIMIT_Z = 660;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Center X coordinate of the straight mountain descent highway at world Z.
 */
export function mountainRoadCenterX(_z: number): number {
  return 0;
}

export function mountainRoadSlopeX(_z: number): number {
  return 0;
}

/**
 * Long, steep downhill elevation curve ending at a cliff precipice:
 *  - z <= -580: flat summit launch platform at y = 225m
 *  - -580 .. +280: sweeping 860m plunging descent down to y = 0m
 *  - +280 .. +335: flat launch shelf right before the sheer abyss drop-off
 */
export function mountainRoadHeight(z: number): number {
  if (z <= -580) return MOUNTAIN_PEAK_HEIGHT;
  if (z >= MOUNTAIN_DESCENT_END_Z) return 0;
  const t = (z + 580) / (MOUNTAIN_DESCENT_END_Z + 580); // 0 at summit, 1 at flat shelf
  const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);
  const steepBias = Math.pow(t, 1.1);
  const blended = ease * 0.52 + steepBias * 0.48;
  return MOUNTAIN_PEAK_HEIGHT * (1 - blended);
}

export function mountainRoadSlopeZ(z: number): number {
  const eps = 0.5;
  return (mountainRoadHeight(z + eps) - mountainRoadHeight(z - eps)) / (2 * eps);
}

/**
 * Full 3D alpine terrain heightfield:
 *  - Wide straight paved highway deck across |dx| <= 11
 *  - Towering jagged rock crags rising sharply on +X (left side of descent)
 *  - Dramatic cliff plunge into misty gorge on -X (right side) with distant alpine peaks
 *  - Sheer abyss cliff drop-off past z = +335 down to y = -140m canyon floor!
 */
export function mountainTerrainHeight(x: number, z: number): number {
  const cx = mountainRoadCenterX(z);
  const dx = x - cx;
  const roadY = mountainRoadHeight(z);

  // Beyond the end of the highway: sheer cliff abyss plunging into a vast misty canyon!
  const abyssT = smoothstep(MOUNTAIN_ABYSS_EDGE_Z - 3, MOUNTAIN_ABYSS_EDGE_Z + 44, z);

  // Noise helpers for authentic jagged crags & striated rock walls
  const n1 = Math.sin(z * 0.028 + x * 0.02) * Math.cos(x * 0.026 - z * 0.015);
  const n2 = Math.sin(z * 0.068 - x * 0.056) * 0.5 + Math.cos(z * 0.098 + x * 0.082) * 0.5;
  const ridge = Math.abs(Math.sin(z * 0.021 + x * 0.017));
  const spire = Math.pow(ridge, 1.8) * (0.65 + 0.55 * n2);

  // Summit launch pad & pre-abyss shelf wider flat apron
  const padExpand = Math.max(
    1 - smoothstep(-572, -520, z),
    smoothstep(262, 305, z) * (1 - abyssT),
  );
  const effectiveHalf = MOUNTAIN_HALF_ROAD + padExpand * 16;

  // Sheer cliff edge straight ahead past z = 335
  if (z >= MOUNTAIN_ABYSS_EDGE_Z - 3) {
    const past = z - (MOUNTAIN_ABYSS_EDGE_Z - 3);
    // Keep road lip flat for a tiny bit, then plunge almost vertically into the gorge!
    const steepDrop = smoothstep(0, 38, past) * Math.abs(MOUNTAIN_ABYSS_FLOOR);
    const gorgeFloor = -steepDrop + (n1 * 8 + n2 * 4) * smoothstep(24, 90, past);

    // Towering far canyon wall & distant peaks across the wide abyss (z > 520)
    const farRise = smoothstep(500, 620, z) * (110 + spire * 85 + n1 * 24);

    // Left cliff smoothly drops back slightly as it wraps around the abyss edge
    let sideOffset = 0;
    if (dx > effectiveHalf) {
      const d = dx - effectiveHalf;
      const wallRise = Math.min(115, d * 1.1 + Math.pow(d, 0.88) * 1.5);
      const crag = (spire * 46 + n1 * 14) * smoothstep(2, 28, d);
      sideOffset = (wallRise + crag) * smoothstep(0, 9, d) * (1 - smoothstep(25, 130, past) * 0.55);
    } else if (dx < -effectiveHalf) {
      const d = -dx - effectiveHalf;
      sideOffset = -smoothstep(0, 36, d) * Math.min(85, d * 1.35);
    }

    return Math.max(MOUNTAIN_ABYSS_FLOOR - 12, gorgeFloor + sideOffset + farRise);
  }

  // Flat smooth roadbed & paved shoulders
  if (Math.abs(dx) <= effectiveHalf) {
    return roadY - 0.02;
  }

  if (dx > effectiveHalf) {
    // Left side (+X): towering jagged rocky cliff walls rising up to +125m above the road
    const d = dx - effectiveHalf;
    const wallRise = Math.min(125, d * 1.18 + Math.pow(d, 0.88) * 1.6);
    const crag = (spire * 48 + n1 * 14) * smoothstep(2, 26, d);
    const shoulder = smoothstep(0, 8, d);
    return roadY + (wallRise + crag) * shoulder;
  } else {
    // Right side (-X): deep open cliff drop-off into misty alpine gorge + distant peaks
    const d = -dx - effectiveHalf;
    const dropSmooth = smoothstep(0, 38, d);
    const valleyDrop = dropSmooth * Math.min(115, d * 1.45);
    const scree = (n1 * 6.0 + n2 * 3.5) * smoothstep(2, 20, d);

    // Distant mountain peaks visible across the right-hand canyon
    let farPeak = 0;
    if (d > 82) {
      const pd = d - 82;
      const peakShape =
        Math.exp(-Math.pow((z + 280) / 115, 2)) * 1.2 +
        Math.exp(-Math.pow((z + 20) / 95, 2)) * 1.05 +
        Math.exp(-Math.pow((z - 220) / 90, 2)) * 0.95 +
        Math.exp(-Math.pow((z + 500) / 100, 2)) * 1.1;
      farPeak = (65 + peakShape * 92 + spire * 46) * smoothstep(0, 72, pd);
    }

    return Math.max(MOUNTAIN_ABYSS_FLOOR, roadY - valleyDrop + scree + farPeak);
  }
}

export function isOnMountainAsphalt(x: number, z: number): boolean {
  const cx = mountainRoadCenterX(z);
  const dx = Math.abs(x - cx);
  const padExpand = Math.max(
    1 - smoothstep(-572, -520, z),
    smoothstep(262, 305, z),
  );
  return z >= -642 && z <= MOUNTAIN_ABYSS_EDGE_Z && dx <= MOUNTAIN_HALF_ROAD + padExpand * 16;
}

/**
 * Rock cliff wall collision along the left (+X) side and summit backwall.
 * Right side (-X) and end of the descent (z > 335) are completely open abyss drop-offs!
 */
export function collideMountainWalls(
  x: number,
  y: number,
  z: number,
  radius: number,
  out?: WorldCollisionResult,
): WorldCollisionResult | null {
  if (z < -642) {
    const res = out ?? ({} as WorldCollisionResult);
    res.hit = true;
    res.px = x;
    res.py = y;
    res.pz = z;
    res.nx = 0;
    res.ny = 0;
    res.nz = 1;
    res.depth = -642 - z + radius;
    res.surfaceName = 'mountain_backwall';
    return res;
  }

  // Beyond the abyss edge there are NO walls — cars plunge into the open canyon!
  if (z > MOUNTAIN_ABYSS_EDGE_Z + 12) return null;

  const cx = mountainRoadCenterX(z);
  const roadY = mountainRoadHeight(z);
  const dx = x - cx;

  const padExpand = Math.max(
    1 - smoothstep(-572, -520, z),
    smoothstep(262, 305, z),
  );
  const leftCliffOffset = MOUNTAIN_HALF_ROAD + 0.65 + padExpand * 15;

  // Solid rocky mountain cliff base (+X side)
  if (dx + radius > leftCliffOffset && y < roadY + 60) {
    const res = out ?? ({} as WorldCollisionResult);
    res.hit = true;
    res.px = x;
    res.py = y;
    res.pz = z;
    res.nx = -1;
    res.ny = 0;
    res.nz = 0;
    res.depth = dx + radius - leftCliffOffset;
    res.surfaceName = 'mountain_cliff';
    return res;
  }

  return null;
}

export function buildMountainMap(
  textures: ProceduralTextureSet,
  group: THREE.Group,
  solidBoxes: SolidBox[],
  _solidCylinders: SolidCylinder[],
  _ramps: RampSurface[],
  disposables: Array<{ dispose: () => void }>,
): void {
  // 1. Large vertex-colored alpine mountain terrain mesh (560m wide × 1280m long!)
  // Sliced into 10 frustum-cullable Z-chunks with seamless precomputed normals for high FPS.
  const segX = 112;
  const segZ = 200;
  const width = 560;
  const length = 1280; // spans z = -660 .. +620
  const geo = new THREE.PlaneGeometry(width, length, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const col = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i) - 20; // -660 .. +620
    const y = mountainTerrainHeight(x, z);
    posAttr.setXYZ(i, x, y, z);

    const cx = mountainRoadCenterX(z);
    const dx = x - cx;
    const roadY = mountainRoadHeight(z);
    const aboveRoad = y - roadY;
    const noise = 0.5 + 0.5 * Math.sin(x * 0.068 + z * 0.056) * Math.cos(z * 0.082 - x * 0.045);

    if (z > MOUNTAIN_ABYSS_EDGE_Z + 12 && y < -45) {
      // Deep canyon rock floor tinted cool misty slate
      col.setRGB(0.26 + noise * 0.06, 0.29 + noise * 0.06, 0.31 + noise * 0.07);
    } else if (z > MOUNTAIN_ABYSS_EDGE_Z - 3 && z <= MOUNTAIN_ABYSS_EDGE_Z + 55 && Math.abs(dx) < MOUNTAIN_HALF_ROAD + 22) {
      // Sheer exposed limestone/granite cliff face directly beneath the drop-off lip
      const strata = 0.5 + 0.5 * Math.sin(y * 0.26 + x * 0.08);
      col.setRGB(0.38 + strata * 0.14, 0.34 + strata * 0.11, 0.29 + strata * 0.09);
    } else if (Math.abs(dx) < MOUNTAIN_HALF_ROAD + 2.8 && z >= -642 && z <= MOUNTAIN_ABYSS_EDGE_Z) {
      // Gravel bed beneath the highway
      col.setRGB(0.36 + noise * 0.06, 0.36 + noise * 0.05, 0.35 + noise * 0.04);
    } else if (dx > 0 && aboveRoad < 8 && z <= MOUNTAIN_ABYSS_EDGE_Z) {
      // Green alpine grass shoulder climbing the cliff base
      col.setRGB(0.27 + noise * 0.08, 0.43 + noise * 0.1, 0.21 + noise * 0.06);
    } else if (dx < 0 && aboveRoad > -12 && z <= MOUNTAIN_ABYSS_EDGE_Z) {
      // Open grassy cliff rim overlooking the gorge
      col.setRGB(0.28 + noise * 0.07, 0.44 + noise * 0.09, 0.22 + noise * 0.05);
    } else if (dx < -95 && aboveRoad > 8) {
      // Distant hazy mountain peaks across the gorge
      col.setRGB(0.47 + noise * 0.08, 0.48 + noise * 0.08, 0.46 + noise * 0.07);
    } else {
      // Striated brown/grey alpine rock crags
      const strata = 0.5 + 0.5 * Math.sin(y * 0.28 + z * 0.032);
      const grassPatch = noise > 0.78 && aboveRoad < 55 ? 0.35 : 0;
      const r = 0.44 + strata * 0.14 + noise * 0.08;
      const g = 0.39 + strata * 0.12 + noise * 0.07 + grassPatch * 0.14;
      const b = 0.29 + strata * 0.09 + noise * 0.05;
      col.setRGB(r, g, b);
    }
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });
  disposables.push(terrainMat);

  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  const colsPerRow = segX + 1;
  const terrainChunks = 10;
  for (let c = 0; c < terrainChunks; c++) {
    const r0 = Math.floor((c * segZ) / terrainChunks);
    const r1 = Math.floor(((c + 1) * segZ) / terrainChunks);
    const rowCount = r1 - r0 + 1;
    const cPos = new Float32Array(rowCount * colsPerRow * 3);
    const cNorm = new Float32Array(rowCount * colsPerRow * 3);
    const cCol = new Float32Array(rowCount * colsPerRow * 3);
    for (let r = r0; r <= r1; r++) {
      const dstBase = (r - r0) * colsPerRow * 3;
      const srcBase = r * colsPerRow * 3;
      for (let k = 0; k < colsPerRow * 3; k++) {
        cPos[dstBase + k] = posAttr.array[srcBase + k];
        cNorm[dstBase + k] = normAttr.array[srcBase + k];
        cCol[dstBase + k] = colors[srcBase + k];
      }
    }
    const cIdx: number[] = [];
    for (let r = 0; r < rowCount - 1; r++) {
      for (let x = 0; x < segX; x++) {
        const a = r * colsPerRow + x;
        const b = a + 1;
        const d = a + colsPerRow;
        const e = d + 1;
        cIdx.push(a, d, b, b, d, e);
      }
    }
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    cGeo.setAttribute('normal', new THREE.BufferAttribute(cNorm, 3));
    cGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
    cGeo.setIndex(cIdx);
    cGeo.computeBoundingSphere();
    const chunkMesh = new THREE.Mesh(cGeo, terrainMat);
    chunkMesh.receiveShadow = true;
    group.add(chunkMesh);
    disposables.push(cGeo);
  }
  geo.dispose();

  // 2. Long straight mountain asphalt highway ribbon ending right at the cliff precipice!
  const roadCanvas = document.createElement('canvas');
  roadCanvas.width = 512;
  roadCanvas.height = 512;
  const rctx = roadCanvas.getContext('2d');
  if (rctx) {
    rctx.fillStyle = '#8b9094';
    rctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 6500; i++) {
      const gx = Math.random() * 512;
      const gy = Math.random() * 512;
      const lum = 105 + Math.floor(Math.random() * 72);
      rctx.fillStyle = `rgba(${lum},${lum + 2},${lum + 4},0.34)`;
      rctx.fillRect(gx, gy, 2, 2);
    }
    rctx.fillStyle = 'rgba(42,46,50,0.22)';
    rctx.fillRect(108, 0, 58, 512);
    rctx.fillRect(346, 0, 58, 512);
    rctx.fillStyle = '#eef2f5';
    rctx.fillRect(18, 0, 10, 512);
    rctx.fillRect(484, 0, 10, 512);
    rctx.fillStyle = '#f2b824';
    rctx.fillRect(247, 0, 6, 512);
    rctx.fillRect(259, 0, 6, 512);
  }
  const roadTex = new THREE.CanvasTexture(roadCanvas);
  roadTex.wrapS = THREE.ClampToEdgeWrapping;
  roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.repeat.set(1, 52);
  roadTex.colorSpace = THREE.SRGBColorSpace;
  roadTex.anisotropy = 8;

  const rSegZ = 240;
  const rZMin = -636;
  const rZMax = MOUNTAIN_ABYSS_EDGE_Z - 1;
  const rPositions = new Float32Array((rSegZ + 1) * 2 * 3);
  const rUvs = new Float32Array((rSegZ + 1) * 2 * 2);
  const rIndices: number[] = [];

  for (let i = 0; i <= rSegZ; i++) {
    const t = i / rSegZ;
    const z = THREE.MathUtils.lerp(rZMin, rZMax, t);
    const cx = mountainRoadCenterX(z);
    const y = mountainRoadHeight(z) + 0.035;
    const vIdx = i * 2;
    rPositions[vIdx * 3] = cx - MOUNTAIN_HALF_ROAD;
    rPositions[vIdx * 3 + 1] = y;
    rPositions[vIdx * 3 + 2] = z;
    rPositions[(vIdx + 1) * 3] = cx + MOUNTAIN_HALF_ROAD;
    rPositions[(vIdx + 1) * 3 + 1] = y;
    rPositions[(vIdx + 1) * 3 + 2] = z;

    rUvs[vIdx * 2] = 0;
    rUvs[vIdx * 2 + 1] = t;
    rUvs[(vIdx + 1) * 2] = 1;
    rUvs[(vIdx + 1) * 2 + 1] = t;

    if (i < rSegZ) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const d = vIdx + 3;
      rIndices.push(a, c, b, b, c, d);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(rPositions, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(rUvs, 2));
  roadGeo.setIndex(rIndices);
  roadGeo.computeVertexNormals();

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.88,
    metalness: 0.03,
  });
  disposables.push(roadMat, roadTex);

  const roadChunks = 10;
  const rNormAttr = roadGeo.attributes.normal as THREE.BufferAttribute;
  for (let c = 0; c < roadChunks; c++) {
    const s0 = Math.floor((c * rSegZ) / roadChunks);
    const s1 = Math.floor(((c + 1) * rSegZ) / roadChunks);
    const count = s1 - s0 + 1;
    const cp = new Float32Array(count * 2 * 3);
    const cn = new Float32Array(count * 2 * 3);
    const cu = new Float32Array(count * 2 * 2);
    const ci: number[] = [];
    for (let i = s0; i <= s1; i++) {
      const local = (i - s0) * 2;
      const src = i * 2;
      for (let k = 0; k < 6; k++) {
        cp[local * 3 + k] = rPositions[src * 3 + k];
        cn[local * 3 + k] = rNormAttr.array[src * 3 + k];
      }
      for (let k = 0; k < 4; k++) {
        cu[local * 2 + k] = rUvs[src * 2 + k];
      }
      if (i < s1) {
        const a = local;
        ci.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const cRoadGeo = new THREE.BufferGeometry();
    cRoadGeo.setAttribute('position', new THREE.BufferAttribute(cp, 3));
    cRoadGeo.setAttribute('normal', new THREE.BufferAttribute(cn, 3));
    cRoadGeo.setAttribute('uv', new THREE.BufferAttribute(cu, 2));
    cRoadGeo.setIndex(ci);
    cRoadGeo.computeBoundingSphere();
    const rm = new THREE.Mesh(cRoadGeo, roadMat);
    rm.receiveShadow = true;
    group.add(rm);
    disposables.push(cRoadGeo);
  }
  roadGeo.dispose();

  // Flat summit launch apron & pre-abyss ledge apron
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x767b80,
    roughness: 0.9,
    metalness: 0.02,
  });
  const summitPadGeo = new THREE.BoxGeometry(50, 0.3, 60);
  const summitPad = new THREE.Mesh(summitPadGeo, apronMat);
  summitPad.position.set(0, MOUNTAIN_PEAK_HEIGHT - 0.14, -610);
  summitPad.receiveShadow = true;
  group.add(summitPad);

  const ledgePadGeo = new THREE.BoxGeometry(50, 0.3, 56);
  const ledgePad = new THREE.Mesh(ledgePadGeo, apronMat);
  ledgePad.position.set(0, -0.14, MOUNTAIN_ABYSS_EDGE_Z - 29);
  ledgePad.receiveShadow = true;
  group.add(ledgePad);
  disposables.push(apronMat, summitPadGeo, ledgePadGeo);

  // Hazard warning strip painted flat on the cliff precipice lip (NO wall — sheer drop-off!)
  const warnGeo = new THREE.PlaneGeometry(MOUNTAIN_HALF_ROAD * 2.15, 4.5);
  warnGeo.rotateX(-Math.PI / 2);
  const warnMat = new THREE.MeshStandardMaterial({
    map: textures.hazardStripeMap,
    color: 0xffffff,
    roughness: 0.85,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const warnStrip = new THREE.Mesh(warnGeo, warnMat);
  warnStrip.position.set(0, 0.06, MOUNTAIN_ABYSS_EDGE_Z - 3.2);
  warnStrip.receiveShadow = true;
  group.add(warnStrip);
  disposables.push(warnGeo, warnMat);

  // 3. Start Summit Steel Truss Gantry Gate with concrete footings & amber beacons
  const gateZ = -580;
  const gateY = MOUNTAIN_PEAK_HEIGHT;
  const footingGeo = new THREE.BoxGeometry(1.75, 0.9, 1.75);
  const pillarGeo = new THREE.BoxGeometry(0.45, 6.9, 0.45);
  const braceGeo = new THREE.BoxGeometry(0.16, 0.16, 1.25);
  const diagGeo = new THREE.BoxGeometry(0.12, 1.35, 0.12);
  const beamGeo = new THREE.BoxGeometry(24.4, 1.15, 0.35);
  const topChordGeo = new THREE.BoxGeometry(24.6, 0.22, 1.15);
  const beaconGeo = new THREE.SphereGeometry(0.24, 12, 10);
  const beaconCapGeo = new THREE.CylinderGeometry(0.28, 0.32, 0.16, 10);

  const footingMat = new THREE.MeshStandardMaterial({ map: textures.concreteMap, color: 0x9ca3af, roughness: 0.9 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x262c34, roughness: 0.55, metalness: 0.68 });
  const bannerMat = new THREE.MeshStandardMaterial({
    map: textures.hazardStripeMap,
    color: 0xffffff,
    roughness: 0.48,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });

  for (const sx of [-11.4, 11.4]) {
    const foot = new THREE.Mesh(footingGeo, footingMat);
    foot.position.set(sx, gateY + 0.45, gateZ);
    foot.castShadow = true;
    foot.receiveShadow = true;
    group.add(foot);
    // Twin steel truss columns per side
    for (const dz of [-0.45, 0.45]) {
      const col = new THREE.Mesh(pillarGeo, pillarMat);
      col.position.set(sx, gateY + 3.85, gateZ + dz);
      col.castShadow = true;
      group.add(col);
    }
    // Horizontal & diagonal truss cross-braces
    for (let h = 1.4; h <= 6.2; h += 1.6) {
      const br = new THREE.Mesh(braceGeo, pillarMat);
      br.position.set(sx, gateY + h, gateZ);
      group.add(br);
      const dg = new THREE.Mesh(diagGeo, pillarMat);
      dg.position.set(sx, gateY + h + 0.72, gateZ);
      dg.rotation.x = h % 3.2 < 1.5 ? 0.6 : -0.6;
      group.add(dg);
    }
    // Overhead warning beacon housing
    const cap = new THREE.Mesh(beaconCapGeo, pillarMat);
    cap.position.set(sx, gateY + 7.55, gateZ);
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(sx, gateY + 7.78, gateZ);
    group.add(cap, beacon);
  }
  const topChord = new THREE.Mesh(topChordGeo, pillarMat);
  topChord.position.set(0, gateY + 7.38, gateZ);
  topChord.castShadow = true;
  const botChord = new THREE.Mesh(topChordGeo, pillarMat);
  botChord.position.set(0, gateY + 6.08, gateZ);
  const beam = new THREE.Mesh(beamGeo, bannerMat);
  beam.position.set(0, gateY + 6.73, gateZ + 0.42);
  beam.castShadow = true;
  const beamBack = new THREE.Mesh(beamGeo, bannerMat);
  beamBack.position.set(0, gateY + 6.73, gateZ - 0.42);
  group.add(topChord, botChord, beam, beamBack);

  solidBoxes.push(
    { id: 'mt_gate_l', cx: -11.4, cy: gateY + 3.5, cz: gateZ, hx: 0.72, hy: 3.5, hz: 0.72 },
    { id: 'mt_gate_r', cx: 11.4, cy: gateY + 3.5, cz: gateZ, hx: 0.72, hy: 3.5, hz: 0.72 },
  );
  disposables.push(
    footingGeo, pillarGeo, braceGeo, diagGeo, beamGeo, topChordGeo, beaconGeo, beaconCapGeo,
    footingMat, pillarMat, bannerMat, beaconMat,
  );

  // 4. Instanced 4-tier alpine spruces & craggy boulders chunked into 10 frustum-cullable Z-bands!
  const dummy = new THREE.Object3D();
  let seed = 71331;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.32, 3.2, 8);
  const foliageGeo = createSpruceCrownGeo(1.9, 6.2, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0xffffff, roughness: 0.96 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x35583c, roughness: 0.88 });

  const propChunkCount = 10;
  const zBandMin = -625;
  const zBandMax = 340;
  const chunkOfZ = (z: number) =>
    Math.max(0, Math.min(propChunkCount - 1, Math.floor(((z - zBandMin) / (zBandMax - zBandMin)) * propChunkCount)));

  const treeBuckets: Array<Array<{ tx: number; ty: number; tz: number; rotY: number; s: number; sx: number; sy: number; sz: number; col: THREE.Color }>> =
    Array.from({ length: propChunkCount }, () => []);
  const treeCount = 190;
  for (let i = 0; i < treeCount; i++) {
    const z = -618 + rand() * 945;
    const side = rand() > 0.28 ? 1 : -1;
    const dist = side > 0 ? 14 + rand() * 48 : 15 + rand() * 18;
    const tx = side * dist;
    const ty = mountainTerrainHeight(tx, z);
    const s = 0.75 + rand() * 1.05;
    const c = new THREE.Color().setHSL(0.32 + (rand() - 0.5) * 0.04, 0.28, 0.22 + rand() * 0.12);
    treeBuckets[chunkOfZ(z)].push({
      tx,
      ty,
      tz: z,
      rotY: rand() * Math.PI * 2,
      s,
      sx: s * (0.9 + rand() * 0.25),
      sy: s * (0.95 + rand() * 0.3),
      sz: s * (0.9 + rand() * 0.25),
      col: c,
    });
  }

  for (const bucket of treeBuckets) {
    if (bucket.length === 0) continue;
    const tMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, bucket.length);
    const fMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, bucket.length);
    for (let i = 0; i < bucket.length; i++) {
      const b = bucket[i];
      dummy.position.set(b.tx, b.ty + 1.45 * b.s, b.tz);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.s, b.s, b.s);
      dummy.updateMatrix();
      tMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(b.tx, b.ty + 1.55 * b.s, b.tz);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      fMesh.setMatrixAt(i, dummy.matrix);
      fMesh.setColorAt(i, b.col);
    }
    tMesh.computeBoundingSphere();
    fMesh.computeBoundingSphere();
    group.add(tMesh, fMesh);
  }

  const rockGeo = createBoulderGeo(1.15, 29);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x766e60, roughness: 0.96, flatShading: true });
  const rockBuckets: Array<Array<{ tx: number; ty: number; tz: number; rx: number; ry: number; rz: number; s: number; col: THREE.Color }>> =
    Array.from({ length: propChunkCount }, () => []);
  const rockCount = 150;
  for (let i = 0; i < rockCount; i++) {
    const z = -618 + rand() * 945;
    const tx = 13.5 + rand() * 62;
    const ty = mountainTerrainHeight(tx, z);
    const s = 0.8 + rand() * 2.8;
    const c = new THREE.Color().setHSL(0.09, 0.12, 0.38 + rand() * 0.18);
    rockBuckets[chunkOfZ(z)].push({
      tx,
      ty,
      tz: z,
      rx: rand() * 3,
      ry: rand() * 3,
      rz: rand() * 3,
      s,
      col: c,
    });
  }
  for (const bucket of rockBuckets) {
    if (bucket.length === 0) continue;
    const rMesh = new THREE.InstancedMesh(rockGeo, rockMat, bucket.length);
    for (let i = 0; i < bucket.length; i++) {
      const b = bucket[i];
      dummy.position.set(b.tx, b.ty + b.s * 0.25, b.tz);
      dummy.rotation.set(b.rx, b.ry, b.rz);
      dummy.scale.set(b.s * 1.35, b.s * 0.85, b.s * 1.1);
      dummy.updateMatrix();
      rMesh.setMatrixAt(i, dummy.matrix);
      rMesh.setColorAt(i, b.col);
    }
    rMesh.computeBoundingSphere();
    group.add(rMesh);
  }

  disposables.push(trunkGeo, foliageGeo, trunkMat, foliageMat, rockGeo, rockMat);
}
