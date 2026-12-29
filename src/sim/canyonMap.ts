import * as THREE from 'three';
import { createBoulderGeo } from './modelGeometry';
import { ProceduralTextureSet } from './textures';
import { RampSurface, SolidBox, SolidCylinder, WorldCollisionResult } from './world';

export const CANYON_NORTH_Y = 18.0;
export const CANYON_SOUTH_Y = 14.0;
export const CANYON_LANDING_LIP_Y = 19.6;
export const CANYON_FLOOR_Y = -20.0;
export const CANYON_RIVER_Y = -20.35;

export const CANYON_START_Z = -132;
export const CANYON_RAMP_START_Z = -46;
export const CANYON_RAMP_END_Z = -8;
export const CANYON_RAMP_TOP_Y = 26.4;

export const CANYON_GAP_START_Z = -8;
export const CANYON_GAP_END_Z = 34;
export const CANYON_LANDING_START_Z = 34;
export const CANYON_LANDING_END_Z = 74;
export const CANYON_WALL_Z = 164;

export const CANYON_HALF_ROAD = 12.5;
export const CANYON_LIMIT_X = 220;
export const CANYON_LIMIT_Z = 220;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Centerline height along Z for the main North-South canyon highway corridor:
 *  - z <= -8: flat North Mesa runway at y = 18m
 *  - -8 .. 0: sheer red-rock cliff plunge down to canyon riverbed (-20m)
 *  - 0 .. 28: canyon riverbed floor with shallow central river channel
 *  - 28 .. 34: steep sandstone wall rising to South Mesa catch lip (19.6m)
 *  - 34 .. 74: smooth downhill asphalt landing slope (19.6m -> 14.0m)
 *  - z >= 74: flat South Mesa crash test zone at y = 14m
 */
function corridorHeightZ(z: number): number {
  if (z <= CANYON_GAP_START_Z) return CANYON_NORTH_Y;
  if (z < 0) {
    const drop = smoothstep(CANYON_GAP_START_Z, -0.5, z);
    return THREE.MathUtils.lerp(CANYON_NORTH_Y, CANYON_FLOOR_Y, drop);
  }
  if (z <= 27) {
    // Gentle dip in the center of the gorge for the turquoise desert river channel
    const riverDip = Math.exp(-Math.pow((z - 13.5) / 6.2, 2)) * 1.15;
    return CANYON_FLOOR_Y - riverDip;
  }
  if (z < CANYON_LANDING_START_Z) {
    const rise = smoothstep(27, CANYON_LANDING_START_Z - 0.5, z);
    return THREE.MathUtils.lerp(CANYON_FLOOR_Y, CANYON_LANDING_LIP_Y, rise);
  }
  if (z <= CANYON_LANDING_END_Z) {
    const t = (z - CANYON_LANDING_START_Z) / (CANYON_LANDING_END_Z - CANYON_LANDING_START_Z);
    const ease = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(CANYON_LANDING_LIP_Y, CANYON_SOUTH_Y, ease * 0.65 + t * 0.35);
  }
  return CANYON_SOUTH_Y;
}

/**
 * Full 3D red-rock desert canyon terrain heightfield.
 * Terraced sandstone mesas frame both sides of a wide playable gorge & twin plateaus.
 */
export function canyonTerrainHeight(x: number, z: number): number {
  const ax = Math.abs(x);
  const inGorge = z > CANYON_GAP_START_Z && z < CANYON_LANDING_START_Z;
  const baseZ = corridorHeightZ(z);

  // Subtle multi-frequency sandstone noise for authentic ledges & wind-eroded ridges
  const n1 = Math.sin(x * 0.025 + z * 0.021) * Math.cos(z * 0.027 - x * 0.016);
  const n2 = Math.sin(x * 0.068 - z * 0.055) * 0.5 + Math.cos(z * 0.088 + x * 0.072) * 0.5;
  const mesaSteps = (rawH: number): number => {
    // Terraced horizontal sedimentary strata shelves
    const band = Math.floor(rawH / 12);
    const frac = rawH / 12 - band;
    const stepped = band + smoothstep(0.18, 0.72, frac);
    return stepped * 12;
  };

  // Wide sandy riverbed floor extending far East/West inside the gorge so cars can race down below!
  if (inGorge) {
    const riverDip = Math.exp(-Math.pow((z - 13.5) / 6.5, 2)) * 1.15;
    let gorgeH = baseZ;
    if (ax > 98) {
      const d = ax - 98;
      const cliffRise = Math.min(72, mesaSteps(d * 0.95 + n1 * 8));
      gorgeH = CANYON_FLOOR_Y - riverDip + cliffRise * smoothstep(0, 26, d) + n2 * 1.6 * smoothstep(8, 30, d);
    } else if (ax > 26) {
      // Gentle dry riverbed ripples on the outer canyon floor
      gorgeH = CANYON_FLOOR_Y - riverDip + (n1 * 1.4 + n2 * 0.55) * smoothstep(26, 48, ax);
    }
    return gorgeH;
  }

  // Far north/south perimeter sandstone cliffs rising naturally into golden horizon fog
  let endWall = 0;
  if (z < -176) {
    const d = -176 - z;
    endWall = mesaSteps(Math.min(58, d * 0.92 + n1 * 9)) * smoothstep(0, 24, d);
  } else if (z > 180) {
    const d = z - 180;
    endWall = mesaSteps(Math.min(62, d * 0.95 + n1 * 10)) * smoothstep(0, 26, d);
  }

  // Flat playable plateau apron (wider on South Mesa landing zone and near start)
  const southBonus = z >= CANYON_LANDING_START_Z ? 7.0 : 0;
  const sideClear = CANYON_HALF_ROAD + 12.5 + southBonus;
  if (ax <= sideClear) {
    return baseZ - 0.02 + endWall;
  }

  // Dramatic terraced red-rock mesa cliffs rising smoothly beyond the highway shoulders
  const d = ax - sideClear;
  const rawCliff = Math.min(68, d * 0.85 + Math.pow(d, 0.82) * 1.4 + n1 * 12);
  const terraced = mesaSteps(Math.max(0, rawCliff));
  const detail = (n1 * 2.5 + n2 * 1.2) * smoothstep(4, 24, d);
  const shoulder = smoothstep(0, 14, d);
  return baseZ + (terraced + detail) * shoulder + endWall;
}

export function isOnCanyonAsphalt(x: number, z: number): boolean {
  const ax = Math.abs(x);
  if (z >= -172 && z <= CANYON_GAP_START_Z && ax <= CANYON_HALF_ROAD + 1.0) return true;
  if (z >= CANYON_LANDING_START_Z && z <= 172 && ax <= 16.0) return true;
  // Cantilevered broken bridge stubs on the +X side
  if (x >= 12.5 && x <= 21.5 && ((z >= -8 && z <= 6.2) || (z >= 20.5 && z <= 34.5))) return true;
  return false;
}

export function collideCanyonWalls(
  x: number,
  y: number,
  z: number,
  radius: number,
  out?: WorldCollisionResult,
): WorldCollisionResult | null {
  if (z < -176) {
    const res = out ?? ({} as WorldCollisionResult);
    res.hit = true;
    res.px = x;
    res.py = y;
    res.pz = z;
    res.nx = 0;
    res.ny = 0;
    res.nz = 1;
    res.depth = -176 - z + radius;
    res.surfaceName = 'canyon_backwall';
    return res;
  }
  return null;
}

export function buildCanyonMap(
  textures: ProceduralTextureSet,
  group: THREE.Group,
  solidBoxes: SolidBox[],
  solidCylinders: SolidCylinder[],
  ramps: RampSurface[],
  disposables: Array<{ dispose: () => void }>,
): void {
  // 1. Stratified red-rock sandstone terrain mesh (520m × 520m), split into 8 frustum-cullable chunks
  const segX = 112;
  const segZ = 120;
  const width = 520;
  const length = 520;
  const geo = new THREE.PlaneGeometry(width, length, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const col = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = canyonTerrainHeight(x, z);
    posAttr.setXYZ(i, x, y, z);

    const ax = Math.abs(x);
    const inGorge = z > CANYON_GAP_START_Z && z < CANYON_LANDING_START_Z;
    const noise = 0.5 + 0.5 * Math.sin(x * 0.055 + z * 0.048) * Math.cos(z * 0.072 - x * 0.039);
    const strata = 0.5 + 0.5 * Math.sin(y * 0.42 + x * 0.035 + z * 0.025);
    const band = 0.5 + 0.5 * Math.sin(y * 0.14);

    if (inGorge && y < CANYON_FLOOR_Y - 0.35) {
      // Wet dark-amber riverbank sand under the shallow desert river
      col.setRGB(0.46 + noise * 0.08, 0.33 + noise * 0.06, 0.21 + noise * 0.04);
    } else if (inGorge && ax < 96) {
      // Warm sunlit ochre canyon riverbed sand & pebbles
      col.setRGB(0.76 + noise * 0.08, 0.54 + noise * 0.07, 0.34 + noise * 0.05);
    } else if (!inGorge && ax < CANYON_HALF_ROAD + 8 && z > -172 && z < 176) {
      // Compacted sandstone dust shoulder alongside the asphalt highway
      col.setRGB(0.70 + noise * 0.06, 0.51 + noise * 0.05, 0.34 + noise * 0.04);
    } else if (y > CANYON_NORTH_Y + 26) {
      // High sunlit terracotta/buff sandstone mesa tops
      col.setRGB(0.79 + strata * 0.09, 0.51 + strata * 0.08, 0.32 + band * 0.06);
    } else {
      // Iconic horizontal striped red-rock canyon walls (rust / ochre / sienna strata)
      const r = 0.62 + strata * 0.20 + band * 0.08 + noise * 0.05;
      const g = 0.32 + strata * 0.15 + band * 0.06 + noise * 0.04;
      const b = 0.19 + strata * 0.09 + band * 0.04;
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
  const chunks = 8;
  for (let c = 0; c < chunks; c++) {
    const r0 = Math.floor((c * segZ) / chunks);
    const r1 = Math.floor(((c + 1) * segZ) / chunks);
    const rowCount = r1 - r0 + 1;
    const cPos = new Float32Array(rowCount * colsPerRow * 3);
    const cNorm = new Float32Array(rowCount * colsPerRow * 3);
    const cCol = new Float32Array(rowCount * colsPerRow * 3);
    for (let r = r0; r <= r1; r++) {
      const dst = (r - r0) * colsPerRow * 3;
      const src = r * colsPerRow * 3;
      for (let k = 0; k < colsPerRow * 3; k++) {
        cPos[dst + k] = posAttr.array[src + k];
        cNorm[dst + k] = normAttr.array[src + k];
        cCol[dst + k] = colors[src + k];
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
    const cm = new THREE.Mesh(cGeo, terrainMat);
    cm.receiveShadow = true;
    group.add(cm);
    disposables.push(cGeo);
  }
  geo.dispose();

  // 2. Shimmering turquoise-blue desert river strip winding along the deep canyon floor
  const waterCanvas = document.createElement('canvas');
  waterCanvas.width = 256;
  waterCanvas.height = 256;
  const wctx = waterCanvas.getContext('2d');
  if (wctx) {
    const grad = wctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#1f6a7d');
    grad.addColorStop(0.25, '#2b8698');
    grad.addColorStop(0.5, '#3aa1ad');
    grad.addColorStop(0.75, '#2b8698');
    grad.addColorStop(1.0, '#1f6a7d');
    wctx.fillStyle = grad;
    wctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const rx = Math.random() * 256;
      const ry = Math.random() * 256;
      const rw = 12 + Math.random() * 34;
      wctx.fillStyle = i % 3 === 0 ? 'rgba(215, 248, 255, 0.22)' : 'rgba(18, 72, 88, 0.18)';
      wctx.fillRect(rx, ry, rw, 2);
    }
  }
  const waterTex = new THREE.CanvasTexture(waterCanvas);
  waterTex.wrapS = THREE.RepeatWrapping;
  waterTex.wrapT = THREE.RepeatWrapping;
  waterTex.repeat.set(16, 1);
  waterTex.colorSpace = THREE.SRGBColorSpace;
  waterTex.anisotropy = 8;

  const waterGeo = new THREE.PlaneGeometry(420, 14.5);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    map: waterTex,
    roughness: 0.12,
    metalness: 0.18,
    transparent: true,
    opacity: 0.9,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(0, CANYON_RIVER_Y, 13.5);
  waterMesh.receiveShadow = true;
  group.add(waterMesh);
  disposables.push(waterTex, waterGeo, waterMat);

  // 3. Procedural dusty canyon highway asphalt texture with double-yellow stripes & speed chevrons
  const roadCanvas = document.createElement('canvas');
  roadCanvas.width = 512;
  roadCanvas.height = 512;
  const rctx = roadCanvas.getContext('2d');
  if (rctx) {
    rctx.fillStyle = '#5c5856';
    rctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 6500; i++) {
      const gx = Math.random() * 512;
      const gy = Math.random() * 512;
      const isDust = Math.random() < 0.24;
      rctx.fillStyle = isDust
        ? `rgba(196, 138, 92, ${0.14 + Math.random() * 0.18})`
        : `rgba(${78 + Math.floor(Math.random() * 56)}, ${74 + Math.floor(Math.random() * 52)}, ${70 + Math.floor(Math.random() * 48)}, 0.34)`;
      rctx.fillRect(gx, gy, 2, 2);
    }
    // Worn tire tracks
    rctx.fillStyle = 'rgba(32, 30, 28, 0.25)';
    rctx.fillRect(112, 0, 56, 512);
    rctx.fillRect(344, 0, 56, 512);
    // Edge white lines
    rctx.fillStyle = '#e8e4dc';
    rctx.fillRect(16, 0, 10, 512);
    rctx.fillRect(486, 0, 10, 512);
    // Double amber center line
    rctx.fillStyle = '#f5b027';
    rctx.fillRect(247, 0, 6, 512);
    rctx.fillRect(259, 0, 6, 512);
  }
  const roadTex = new THREE.CanvasTexture(roadCanvas);
  roadTex.wrapS = THREE.ClampToEdgeWrapping;
  roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.repeat.set(1, 10);
  roadTex.colorSpace = THREE.SRGBColorSpace;
  roadTex.anisotropy = 8;

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.88,
    metalness: 0.03,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(roadTex, roadMat);

  // North Mesa launch runway slab
  const northRoadGeo = new THREE.PlaneGeometry(CANYON_HALF_ROAD * 2, 164);
  northRoadGeo.rotateX(-Math.PI / 2);
  const northRoad = new THREE.Mesh(northRoadGeo, roadMat);
  northRoad.position.set(0, CANYON_NORTH_Y + 0.04, -90);
  northRoad.receiveShadow = true;
  group.add(northRoad);
  disposables.push(northRoadGeo);

  // South Mesa landing slope ribbon + flat crash apron
  const sSeg = 32;
  const sZMin = CANYON_LANDING_START_Z;
  const sZMax = 172;
  const sWidth = 30.0;
  const sPos = new Float32Array((sSeg + 1) * 2 * 3);
  const sUv = new Float32Array((sSeg + 1) * 2 * 2);
  const sIdx: number[] = [];
  for (let i = 0; i <= sSeg; i++) {
    const t = i / sSeg;
    const z = THREE.MathUtils.lerp(sZMin, sZMax, t);
    const y = corridorHeightZ(z) + 0.05;
    const v = i * 2;
    sPos[v * 3] = -sWidth * 0.5;
    sPos[v * 3 + 1] = y;
    sPos[v * 3 + 2] = z;
    sPos[(v + 1) * 3] = sWidth * 0.5;
    sPos[(v + 1) * 3 + 1] = y;
    sPos[(v + 1) * 3 + 2] = z;
    sUv[v * 2] = 0;
    sUv[v * 2 + 1] = t;
    sUv[(v + 1) * 2] = 1;
    sUv[(v + 1) * 2 + 1] = t;
    if (i < sSeg) {
      sIdx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
  }
  const southRoadGeo = new THREE.BufferGeometry();
  southRoadGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  southRoadGeo.setAttribute('uv', new THREE.BufferAttribute(sUv, 2));
  southRoadGeo.setIndex(sIdx);
  southRoadGeo.computeVertexNormals();
  const southRoad = new THREE.Mesh(southRoadGeo, roadMat);
  southRoad.receiveShadow = true;
  group.add(southRoad);
  disposables.push(southRoadGeo);

  // Hazard warning painted strip at the North cliff edge & South landing lip
  const warnMat = new THREE.MeshStandardMaterial({
    map: textures.hazardStripeMap,
    color: 0xffffff,
    roughness: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const northWarnGeo = new THREE.PlaneGeometry(CANYON_HALF_ROAD * 2.0, 2.8);
  northWarnGeo.rotateX(-Math.PI / 2);
  const northWarn = new THREE.Mesh(northWarnGeo, warnMat);
  northWarn.position.set(0, CANYON_NORTH_Y + 0.06, CANYON_GAP_START_Z - 1.6);
  group.add(northWarn);

  const southWarnGeo = new THREE.PlaneGeometry(sWidth, 3.2);
  southWarnGeo.rotateX(-Math.PI / 2);
  const southWarn = new THREE.Mesh(southWarnGeo, warnMat);
  southWarn.position.set(0, CANYON_LANDING_LIP_Y + 0.08, CANYON_LANDING_START_Z + 1.8);
  southWarn.rotation.x = 0.14;
  group.add(southWarn);
  disposables.push(warnMat, northWarnGeo, southWarnGeo);

  // Speed chevron arrows painted along the North Mesa runway leading toward the Mega-Ramp
  const chevMat = new THREE.MeshStandardMaterial({
    color: 0xf5b82e,
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const chevBarGeo = new THREE.PlaneGeometry(4.2, 0.85);
  chevBarGeo.rotateX(-Math.PI / 2);
  for (let cz = -104; cz <= -54; cz += 12) {
    const leftC = new THREE.Mesh(chevBarGeo, chevMat);
    leftC.position.set(-1.55, CANYON_NORTH_Y + 0.07, cz);
    leftC.rotation.y = 0.58;
    const rightC = new THREE.Mesh(chevBarGeo, chevMat);
    rightC.position.set(1.55, CANYON_NORTH_Y + 0.07, cz);
    rightC.rotation.y = -0.58;
    group.add(leftC, rightC);
  }
  disposables.push(chevMat, chevBarGeo);

  // 4. Giant Curved Concrete & Steel MEGA-RAMP launching across the 42m chasm!
  const rampHalfW = 8.4;
  const rampLen = CANYON_RAMP_END_Z - CANYON_RAMP_START_Z; // 38m
  const rampRise = CANYON_RAMP_TOP_Y - CANYON_NORTH_Y; // 8.4m
  const rampHeightAt = (_x: number, z: number): number => {
    const t = THREE.MathUtils.clamp((z - CANYON_RAMP_START_Z) / rampLen, 0, 1);
    return CANYON_NORTH_Y + rampRise * Math.pow(t, 1.35);
  };
  const rampNormalAt = (_x: number, z: number): [number, number, number] => {
    const t = THREE.MathUtils.clamp((z - CANYON_RAMP_START_Z) / rampLen, 0.02, 1);
    const dydz = (rampRise * 1.35 * Math.pow(t, 0.35)) / rampLen;
    const inv = 1 / Math.hypot(dydz, 1);
    return [0, inv, -dydz * inv];
  };
  ramps.push({
    id: 'canyon_mega_ramp',
    xMin: -rampHalfW,
    xMax: rampHalfW,
    zMin: CANYON_RAMP_START_Z,
    zMax: CANYON_RAMP_END_Z,
    axis: 'z',
    isSolidWedge: true,
    blockBack: false,
    blockFront: false,
    blockSides: true,
    heightAt: rampHeightAt,
    normalAt: rampNormalAt,
  });

  // Visual curved extruded profile for the Mega-Ramp with side steel trusses & hazard lip
  const rampShape = new THREE.Shape();
  rampShape.moveTo(CANYON_RAMP_START_Z, CANYON_NORTH_Y);
  const rampSteps = 22;
  for (let i = 1; i <= rampSteps; i++) {
    const z = CANYON_RAMP_START_Z + (rampLen * i) / rampSteps;
    rampShape.lineTo(z, rampHeightAt(0, z));
  }
  rampShape.lineTo(CANYON_RAMP_END_Z, CANYON_NORTH_Y - 1.5);
  rampShape.lineTo(CANYON_RAMP_START_Z, CANYON_NORTH_Y - 1.5);
  rampShape.closePath();

  const rampExtGeo = new THREE.ExtrudeGeometry(rampShape, {
    depth: rampHalfW * 2,
    bevelEnabled: false,
  });
  // Map extruded +X -> +Z, +Y -> +Y, +Z -> -X centered on X=0
  rampExtGeo.rotateY(-Math.PI / 2);
  rampExtGeo.translate(rampHalfW, 0, 0);

  const rampSideMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    color: 0xa69b8d,
    roughness: 0.88,
    metalness: 0.04,
  });
  const rampBody = new THREE.Mesh(rampExtGeo, rampSideMat);
  rampBody.castShadow = true;
  rampBody.receiveShadow = true;
  group.add(rampBody);
  disposables.push(rampExtGeo, rampSideMat);

  // Textured deck overlay + glowing amber launch lip stripe
  const rDeckSegs = 22;
  const dPos = new Float32Array((rDeckSegs + 1) * 2 * 3);
  const dUv = new Float32Array((rDeckSegs + 1) * 2 * 2);
  const dIdx: number[] = [];
  for (let i = 0; i <= rDeckSegs; i++) {
    const t = i / rDeckSegs;
    const z = CANYON_RAMP_START_Z + rampLen * t;
    const y = rampHeightAt(0, z) + 0.04;
    const v = i * 2;
    dPos[v * 3] = -rampHalfW + 0.25;
    dPos[v * 3 + 1] = y;
    dPos[v * 3 + 2] = z;
    dPos[(v + 1) * 3] = rampHalfW - 0.25;
    dPos[(v + 1) * 3 + 1] = y;
    dPos[(v + 1) * 3 + 2] = z;
    dUv[v * 2] = 0;
    dUv[v * 2 + 1] = t * 2.5;
    dUv[(v + 1) * 2] = 1;
    dUv[(v + 1) * 2 + 1] = t * 2.5;
    if (i < rDeckSegs) dIdx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  const rDeckGeo = new THREE.BufferGeometry();
  rDeckGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  rDeckGeo.setAttribute('uv', new THREE.BufferAttribute(dUv, 2));
  rDeckGeo.setIndex(dIdx);
  rDeckGeo.computeVertexNormals();
  const rDeckMesh = new THREE.Mesh(rDeckGeo, roadMat);
  rDeckMesh.receiveShadow = true;
  group.add(rDeckMesh);
  disposables.push(rDeckGeo);

  // Ramp side hazard curb strips & twin launch beacon pylons
  const rustSteelMat = new THREE.MeshStandardMaterial({
    color: 0x5c3c2e,
    roughness: 0.62,
    metalness: 0.68,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x262c34,
    roughness: 0.52,
    metalness: 0.72,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffaa22,
    emissive: 0xff9214,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });
  const lipStripGeo = new THREE.BoxGeometry(rampHalfW * 2.02, 0.32, 0.9);
  const lipStrip = new THREE.Mesh(lipStripGeo, warnMat);
  lipStrip.position.set(0, CANYON_RAMP_TOP_Y - 0.12, CANYON_RAMP_END_Z - 0.35);
  group.add(lipStrip);

  const railPostGeo = new THREE.BoxGeometry(0.28, 1.35, 0.28);
  const beaconBulbGeo = new THREE.SphereGeometry(0.24, 12, 10);
  for (const sx of [-rampHalfW + 0.18, rampHalfW - 0.18]) {
    for (let z = CANYON_RAMP_START_Z + 4; z <= CANYON_RAMP_END_Z; z += 5.5) {
      const y = rampHeightAt(0, z);
      const post = new THREE.Mesh(railPostGeo, z > CANYON_RAMP_END_Z - 4 ? darkSteelMat : rustSteelMat);
      post.position.set(sx, y + 0.6, z);
      post.castShadow = true;
      group.add(post);
    }
    const topBeacon = new THREE.Mesh(beaconBulbGeo, beaconMat);
    topBeacon.position.set(sx, CANYON_RAMP_TOP_Y + 1.4, CANYON_RAMP_END_Z - 0.2);
    group.add(topBeacon);
  }
  disposables.push(rustSteelMat, darkSteelMat, beaconMat, lipStripGeo, railPostGeo, beaconBulbGeo);

  // 5. Collapsed Steel Truss Highway Bridge flanking the right (+X) side of the jump!
  // Twin cantilevered broken deck stubs with concrete piers reaching the canyon floor 38m below!
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    color: 0x9b9286,
    roughness: 0.88,
    metalness: 0.04,
  });
  const bridgeX = 17.0;
  const bridgeHalfW = 4.2;

  // North stub: z = -8 .. +6.2, gentle downward sag toward the broken gap
  const nStubLen = 14.2;
  const nStubHAt = (_x: number, z: number) => CANYON_NORTH_Y - smoothstep(-8, 6.2, z) * 1.1;
  const nStubNAt = (): [number, number, number] => [0, 0.997, 0.077];
  ramps.push({
    id: 'canyon_bridge_north',
    xMin: bridgeX - bridgeHalfW,
    xMax: bridgeX + bridgeHalfW,
    zMin: -8,
    zMax: 6.2,
    axis: 'z',
    isSolidWedge: false, // Hollow bridge deck — cars can fall beneath it!
    heightAt: nStubHAt,
    normalAt: nStubNAt,
  });
  const nStubDeckGeo = new THREE.BoxGeometry(bridgeHalfW * 2, 0.85, nStubLen);
  const nStubDeck = new THREE.Mesh(nStubDeckGeo, concreteMat);
  nStubDeck.position.set(bridgeX, CANYON_NORTH_Y - 0.95, -8 + nStubLen * 0.5);
  nStubDeck.rotation.x = 0.078;
  nStubDeck.castShadow = true;
  nStubDeck.receiveShadow = true;
  group.add(nStubDeck);

  // South stub: z = +20.5 .. +34.5, sloping up onto South Mesa catch lip
  const sStubLen = 14.0;
  const sStubHAt = (_x: number, z: number) => THREE.MathUtils.lerp(17.5, CANYON_LANDING_LIP_Y, (z - 20.5) / sStubLen);
  const sStubNAt = (): [number, number, number] => [0, 0.988, -0.15];
  ramps.push({
    id: 'canyon_bridge_south',
    xMin: bridgeX - bridgeHalfW,
    xMax: bridgeX + bridgeHalfW,
    zMin: 20.5,
    zMax: 34.5,
    axis: 'z',
    isSolidWedge: false,
    heightAt: sStubHAt,
    normalAt: sStubNAt,
  });
  const sStubDeckGeo = new THREE.BoxGeometry(bridgeHalfW * 2, 0.85, sStubLen);
  const sStubDeck = new THREE.Mesh(sStubDeckGeo, concreteMat);
  sStubDeck.position.set(bridgeX, 18.1, 20.5 + sStubLen * 0.5);
  sStubDeck.rotation.x = -0.15;
  sStubDeck.castShadow = true;
  sStubDeck.receiveShadow = true;
  group.add(sStubDeck);

  // Tall concrete bridge piers extending all the way into the canyon floor (-21m)
  const pierGeo = new THREE.BoxGeometry(2.6, 39.0, 2.8);
  const pierCapGeo = new THREE.BoxGeometry(9.6, 1.4, 3.4);
  for (const pz of [-1.5, 27.5]) {
    for (const pxOff of [-2.4, 2.4]) {
      const pier = new THREE.Mesh(pierGeo, concreteMat);
      pier.position.set(bridgeX + pxOff, CANYON_FLOOR_Y + 18.0, pz);
      pier.castShadow = true;
      pier.receiveShadow = true;
      group.add(pier);
      solidBoxes.push({
        id: `canyon_pier_${pz}_${pxOff}`,
        cx: bridgeX + pxOff,
        cy: CANYON_FLOOR_Y + 18.0,
        cz: pz,
        hx: 1.3,
        hy: 19.5,
        hz: 1.4,
      });
    }
    const cap = new THREE.Mesh(pierCapGeo, concreteMat);
    cap.position.set(bridgeX, pz < 10 ? CANYON_NORTH_Y - 1.65 : CANYON_LANDING_LIP_Y - 2.1, pz);
    cap.castShadow = true;
    group.add(cap);
  }

  // Rusty steel truss side girders & diagonal bracing along both bridge stubs
  const trussChordGeo = new THREE.BoxGeometry(0.32, 0.35, 13.6);
  const trussVertGeo = new THREE.BoxGeometry(0.24, 3.8, 0.24);
  const trussDiagGeo = new THREE.BoxGeometry(0.18, 4.9, 0.18);
  for (const stub of [
    { zMid: -0.9, yBase: CANYON_NORTH_Y - 0.55, rotX: 0.078 },
    { zMid: 27.5, yBase: 18.5, rotX: -0.15 },
  ]) {
    const trussGrp = new THREE.Group();
    trussGrp.position.set(bridgeX, stub.yBase, stub.zMid);
    trussGrp.rotation.x = stub.rotX;
    for (const sx of [-bridgeHalfW + 0.2, bridgeHalfW - 0.2]) {
      const topC = new THREE.Mesh(trussChordGeo, rustSteelMat);
      topC.position.set(sx, 3.8, 0);
      topC.castShadow = true;
      trussGrp.add(topC);
      for (let dz = -5.6; dz <= 5.6; dz += 2.8) {
        const vBar = new THREE.Mesh(trussVertGeo, rustSteelMat);
        vBar.position.set(sx, 1.9, dz);
        trussGrp.add(vBar);
        if (dz < 5.0) {
          const dBar = new THREE.Mesh(trussDiagGeo, rustSteelMat);
          dBar.position.set(sx, 1.9, dz + 1.4);
          dBar.rotation.x = dz % 5.6 === 0 ? 0.65 : -0.65;
          trussGrp.add(dBar);
        }
      }
    }
    group.add(trussGrp);
  }

  // Snapped overhanging broken girder chunks dangling into the open canyon chasm
  const dangleGeo = new THREE.BoxGeometry(0.65, 0.55, 4.2);
  const d1 = new THREE.Mesh(dangleGeo, rustSteelMat);
  d1.position.set(bridgeX - 3.6, 15.8, 7.6);
  d1.rotation.set(0.55, -0.18, 0.1);
  const d2 = new THREE.Mesh(dangleGeo, rustSteelMat);
  d2.position.set(bridgeX + 3.4, 15.2, 7.8);
  d2.rotation.set(0.68, 0.24, -0.15);
  const d3 = new THREE.Mesh(dangleGeo, rustSteelMat);
  d3.position.set(bridgeX - 2.9, 16.0, 19.3);
  d3.rotation.set(-0.52, 0.12, 0.08);
  group.add(d1, d2, d3);
  disposables.push(
    concreteMat, nStubDeckGeo, sStubDeckGeo, pierGeo, pierCapGeo,
    trussChordGeo, trussVertGeo, trussDiagGeo, dangleGeo,
  );

  // 6. Start Overhead Steel Truss Gantry Gate on the North Mesa (z = -114)
  const gateZ = -114;
  const gateY = CANYON_NORTH_Y;
  const gFootGeo = new THREE.BoxGeometry(1.7, 0.9, 1.7);
  const gColGeo = new THREE.BoxGeometry(0.45, 7.2, 0.45);
  const gBeamGeo = new THREE.BoxGeometry(27.0, 1.15, 0.35);
  const gChordGeo = new THREE.BoxGeometry(27.2, 0.24, 1.1);
  for (const sx of [-12.6, 12.6]) {
    const foot = new THREE.Mesh(gFootGeo, concreteMat);
    foot.position.set(sx, gateY + 0.45, gateZ);
    foot.castShadow = true;
    group.add(foot);
    for (const dz of [-0.42, 0.42]) {
      const col = new THREE.Mesh(gColGeo, darkSteelMat);
      col.position.set(sx, gateY + 4.0, gateZ + dz);
      col.castShadow = true;
      group.add(col);
    }
    const beacon = new THREE.Mesh(beaconBulbGeo, beaconMat);
    beacon.position.set(sx, gateY + 7.85, gateZ);
    group.add(beacon);
    solidBoxes.push({ id: `canyon_gate_${sx}`, cx: sx, cy: gateY + 3.6, cz: gateZ, hx: 0.72, hy: 3.6, hz: 0.72 });
  }
  const gTop = new THREE.Mesh(gChordGeo, darkSteelMat);
  gTop.position.set(0, gateY + 7.55, gateZ);
  gTop.castShadow = true;
  const gBot = new THREE.Mesh(gChordGeo, darkSteelMat);
  gBot.position.set(0, gateY + 6.25, gateZ);
  const gBanner = new THREE.Mesh(gBeamGeo, warnMat);
  gBanner.position.set(0, gateY + 6.9, gateZ + 0.42);
  const gBannerBack = new THREE.Mesh(gBeamGeo, warnMat);
  gBannerBack.position.set(0, gateY + 6.9, gateZ - 0.42);
  group.add(gTop, gBot, gBanner, gBannerBack);
  disposables.push(gFootGeo, gColGeo, gBeamGeo, gChordGeo);

  // 7. South Mesa Crash Test Wall & Yellow-Black Bollards Gauntlet
  const wallGeo = new THREE.BoxGeometry(28.0, 6.8, 3.2);
  const wallMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    color: 0xc2b8aa,
    roughness: 0.85,
  });
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.position.set(0, CANYON_SOUTH_Y + 3.4, CANYON_WALL_Z);
  wall.castShadow = true;
  wall.receiveShadow = true;
  group.add(wall);
  solidBoxes.push({
    id: 'canyon_crash_wall',
    cx: 0,
    cy: CANYON_SOUTH_Y + 3.4,
    cz: CANYON_WALL_Z,
    hx: 14.0,
    hy: 3.4,
    hz: 1.6,
  });

  // Base hazard bumper & twin target discs on the crash wall
  const bumperGeo = new THREE.BoxGeometry(28.1, 1.35, 0.25);
  const bumper = new THREE.Mesh(bumperGeo, warnMat);
  bumper.position.set(0, CANYON_SOUTH_Y + 0.68, CANYON_WALL_Z - 1.65);
  group.add(bumper);

  const targetCanvas = document.createElement('canvas');
  targetCanvas.width = 256;
  targetCanvas.height = 256;
  const tctx = targetCanvas.getContext('2d')!;
  tctx.fillStyle = '#f59e0b';
  tctx.beginPath();
  tctx.arc(128, 128, 120, 0, Math.PI * 2);
  tctx.fill();
  tctx.fillStyle = '#18181b';
  tctx.beginPath();
  tctx.moveTo(128, 128);
  tctx.arc(128, 128, 120, 0, Math.PI / 2);
  tctx.closePath();
  tctx.fill();
  tctx.beginPath();
  tctx.moveTo(128, 128);
  tctx.arc(128, 128, 120, Math.PI, Math.PI * 1.5);
  tctx.closePath();
  tctx.fill();
  const targetTex = new THREE.CanvasTexture(targetCanvas);
  targetTex.colorSpace = THREE.SRGBColorSpace;
  const targetGeo = new THREE.PlaneGeometry(3.8, 3.8);
  const targetMat = new THREE.MeshStandardMaterial({ map: targetTex, transparent: true, roughness: 0.5 });
  for (const tx of [-7.5, 0, 7.5]) {
    const disc = new THREE.Mesh(targetGeo, targetMat);
    disc.position.set(tx, CANYON_SOUTH_Y + 3.9, CANYON_WALL_Z - 1.63);
    disc.rotation.y = Math.PI;
    group.add(disc);
  }

  // Heavy yellow-black steel crash bollards along the South Mesa landing lane
  const bollardGeo = new THREE.CylinderGeometry(0.62, 0.72, 3.6, 14);
  const bollardCapGeo = new THREE.CylinderGeometry(0.68, 0.62, 0.25, 14);
  for (const [bx, bz] of [
    [-6.0, 114],
    [6.0, 114],
    [-11.2, 132],
    [11.2, 132],
  ]) {
    const b = new THREE.Mesh(bollardGeo, warnMat);
    b.position.set(bx, CANYON_SOUTH_Y + 1.8, bz);
    b.castShadow = true;
    b.receiveShadow = true;
    const cap = new THREE.Mesh(bollardCapGeo, darkSteelMat);
    cap.position.set(bx, CANYON_SOUTH_Y + 3.7, bz);
    group.add(b, cap);
    solidCylinders.push({
      id: `canyon_bollard_${bx}_${bz}`,
      x: bx,
      z: bz,
      yMin: CANYON_SOUTH_Y,
      yMax: CANYON_SOUTH_Y + 3.8,
      radius: 0.72,
    });
  }
  disposables.push(wallGeo, wallMat, bumperGeo, targetTex, targetGeo, targetMat, bollardGeo, bollardCapGeo);

  // 8. Dual canyon-floor dirt/rock kicker jumps for wild riverbed stunts!
  for (const kicker of [
    { x: -16, z: 4.5, yBase: CANYON_FLOOR_Y },
    { x: 34, z: 22.0, yBase: CANYON_FLOOR_Y },
  ]) {
    const kw = 6.2;
    const kl = 12.0;
    const kh = 3.2;
    ramps.push({
      id: `canyon_floor_kicker_${kicker.x}`,
      xMin: kicker.x - kl * 0.5,
      xMax: kicker.x + kl * 0.5,
      zMin: kicker.z - kw * 0.5,
      zMax: kicker.z + kw * 0.5,
      axis: 'x',
      isSolidWedge: false,
      heightAt: (x) => {
        const t = THREE.MathUtils.clamp((x - (kicker.x - kl * 0.5)) / kl, 0, 1);
        return kicker.yBase + kh * t;
      },
      normalAt: () => {
        const inv = 1 / Math.hypot(kh, kl);
        return [-kh * inv, kl * inv, 0];
      },
    });
    const ks = new THREE.Shape();
    ks.moveTo(-kl * 0.5, 0);
    ks.lineTo(kl * 0.5, kh);
    ks.lineTo(kl * 0.5, -0.5);
    ks.lineTo(-kl * 0.5, -0.5);
    ks.closePath();
    const kGeo = new THREE.ExtrudeGeometry(ks, { depth: kw, bevelEnabled: false });
    kGeo.translate(0, 0, -kw * 0.5);
    const kMesh = new THREE.Mesh(kGeo, concreteMat);
    kMesh.position.set(kicker.x, kicker.yBase, kicker.z);
    kMesh.castShadow = true;
    kMesh.receiveShadow = true;
    group.add(kMesh);
    disposables.push(kGeo);
  }

  // 9. Towering Natural Sandstone Arch spanning across the East canyon skyline (dramatic landmark!)
  const archMat = new THREE.MeshStandardMaterial({
    color: 0xb25c39,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
  });
  const archGeo = new THREE.TorusGeometry(28, 5.2, 8, 22, Math.PI);
  const archMesh = new THREE.Mesh(archGeo, archMat);
  archMesh.position.set(66, CANYON_FLOOR_Y - 1.5, 13.5);
  archMesh.rotation.y = Math.PI * 0.5;
  archMesh.scale.set(0.85, 1.35, 1.15);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  group.add(archMesh);
  disposables.push(archMat, archGeo);

  // 10. Instanced Red-Rock Boulders & Multi-Lobe Desert Sagebrush/Juniper Shrubs
  const dummy = new THREE.Object3D();
  let seed = 44219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const rockGeo = createBoulderGeo(1.15, 31);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xa45736, roughness: 0.96, flatShading: true });
  const rockItems: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sx: number; sy: number; sz: number; col: THREE.Color }> = [];
  for (let i = 0; i < 160; i++) {
    const z = -170 + rand() * 340;
    const inGorge = z > CANYON_GAP_START_Z + 1 && z < CANYON_LANDING_START_Z - 1;
    let x: number;
    if (inGorge) {
      // Scatter boulders across the gorge floor away from the central bridge/riverbed runway
      const side = rand() < 0.5 ? -1 : 1;
      x = side * (24 + rand() * 72);
      if (Math.abs(z - 13.5) < 7.5 && Math.abs(x) < 42) continue;
    } else {
      const side = rand() < 0.5 ? -1 : 1;
      x = side * (CANYON_HALF_ROAD + 8 + rand() * 115);
    }
    const y = canyonTerrainHeight(x, z);
    const s = 0.9 + rand() * 3.8;
    const c = new THREE.Color().setHSL(0.045 + (rand() - 0.5) * 0.02, 0.42 + rand() * 0.14, 0.36 + rand() * 0.18);
    rockItems.push({
      x,
      y,
      z,
      rx: rand() * Math.PI,
      ry: rand() * Math.PI,
      rz: rand() * Math.PI,
      sx: s * (0.9 + rand() * 0.6),
      sy: s * (0.55 + rand() * 0.45),
      sz: s * (0.85 + rand() * 0.6),
      col: c,
    });
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockItems.length);
  rockItems.forEach((b, i) => {
    dummy.position.set(b.x, b.y + b.sy * 0.28, b.z);
    dummy.rotation.set(b.rx, b.ry, b.rz);
    dummy.scale.set(b.sx, b.sy, b.sz);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    rockInst.setColorAt(i, b.col);
  });
  rockInst.computeBoundingSphere();
  group.add(rockInst);

  // Desert scrub/juniper tufts (instanced clusters hugging sandstone ledges & canyon floor)
  const bushGeo = new THREE.DodecahedronGeometry(0.65, 1);
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x677049, roughness: 0.92 });
  const bushCount = 150;
  const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
  let placed = 0;
  for (let i = 0; i < 260 && placed < bushCount; i++) {
    const z = -165 + rand() * 330;
    const inGorge = z > CANYON_GAP_START_Z + 2 && z < CANYON_LANDING_START_Z - 2;
    const side = rand() < 0.5 ? -1 : 1;
    const x = inGorge
      ? side * (16 + rand() * 80)
      : side * (CANYON_HALF_ROAD + 4 + rand() * 56);
    if (inGorge && Math.abs(z - 13.5) < 7.0) continue;
    const y = canyonTerrainHeight(x, z);
    const s = 0.6 + rand() * 1.1;
    dummy.position.set(x, y + 0.22 * s, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(s * 1.25, s * 0.68, s * 1.15);
    dummy.updateMatrix();
    bushInst.setMatrixAt(placed, dummy.matrix);
    bushInst.setColorAt(
      placed,
      new THREE.Color().setHSL(0.20 + (rand() - 0.5) * 0.05, 0.24 + rand() * 0.12, 0.30 + rand() * 0.12),
    );
    placed++;
  }
  bushInst.count = placed;
  bushInst.computeBoundingSphere();
  group.add(bushInst);

  // Towering background sandstone hoodoo spires rising high behind the cliffs
  const spireGeo = new THREE.CylinderGeometry(3.2, 10.5, 48, 7);
  const spireCapGeo = new THREE.CylinderGeometry(7.2, 4.0, 5.5, 7);
  const spireMat = new THREE.MeshStandardMaterial({ color: 0xa85232, roughness: 0.95, flatShading: true });
  const spirePos: Array<[number, number, number]> = [
    [-118, -82, 1.15],
    [-132, 18, 1.45],
    [-114, 122, 1.05],
    [126, -74, 1.28],
    [142, 62, 1.5],
    [118, 138, 1.12],
  ];
  for (const [sx, sz, sc] of spirePos) {
    const sy = canyonTerrainHeight(sx, sz);
    const shaft = new THREE.Mesh(spireGeo, spireMat);
    shaft.position.set(sx, sy + 18 * sc, sz);
    shaft.scale.set(sc, sc, sc);
    const cap = new THREE.Mesh(spireCapGeo, spireMat);
    cap.position.set(sx, sy + 42 * sc, sz);
    cap.scale.set(sc, sc, sc);
    group.add(shaft, cap);
  }

  disposables.push(rockGeo, rockMat, bushGeo, bushMat, spireGeo, spireCapGeo, spireMat);
}
