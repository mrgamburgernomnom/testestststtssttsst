import * as THREE from 'three';
import {
  createBarrelDrumGeo,
  createBoulderGeo,
  createJerseyBarrierGeo,
  createSpruceCrownGeo,
  createTireLatheGeo,
} from './modelGeometry';
import {
  buildCanyonMap,
  CANYON_LIMIT_Z,
  canyonTerrainHeight,
  collideCanyonWalls,
  isOnCanyonAsphalt,
} from './canyonMap';
import {
  buildMountainMap,
  collideMountainWalls,
  isOnMountainAsphalt,
  MOUNTAIN_LIMIT_Z,
  mountainTerrainHeight,
} from './mountainMap';
import { PROP_CATALOG, PropKind, PropSpawnMode } from './propsCatalog';
import { PropPhysicsEngine } from './propPhysics';
import { ProceduralTextureSet } from './textures';
import { MapId } from './types';

export interface SolidBox {
  id: string;
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
}

export interface SolidCylinder {
  id: string;
  x: number;
  z: number;
  yMin: number;
  yMax: number;
  radius: number;
}

export interface RampSurface {
  id?: string;
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  axis: 'z' | 'x';
  isSolidWedge?: boolean;
  blockFront?: boolean;
  blockBack?: boolean;
  blockSides?: boolean;
  // returns height along the ramp, and unit normal
  heightAt: (x: number, z: number) => number;
  normalAt: (x: number, z: number) => [number, number, number];
}

export const RAGDOLL_NODE_COUNT = 15;
export const RD_PELVIS = 0;
export const RD_CHEST = 1;
export const RD_HEAD = 2;
export const RD_L_SHOULDER = 3;
export const RD_L_ELBOW = 4;
export const RD_L_HAND = 5;
export const RD_R_SHOULDER = 6;
export const RD_R_ELBOW = 7;
export const RD_R_HAND = 8;
export const RD_L_HIP = 9;
export const RD_L_KNEE = 10;
export const RD_L_FOOT = 11;
export const RD_R_HIP = 12;
export const RD_R_KNEE = 13;
export const RD_R_FOOT = 14;

export interface RagdollConstraint {
  a: number;
  b: number;
  rest: number;
  mode: 'exact' | 'min' | 'max';
  stiffness: number;
}

export interface RagdollVisuals {
  group: THREE.Group;
  pelvis: THREE.Mesh;
  torso: THREE.Mesh;
  chestMarker: THREE.Mesh;
  head: THREE.Mesh;
  neck: THREE.Mesh;
  headMarkerL: THREE.Mesh;
  headMarkerR: THREE.Mesh;
  waistJoint: THREE.Mesh;
  joints: THREE.Mesh[]; // 8 spheres: lSh, rSh, lEl, rEl, lHip, rHip, lKn, rKn
  lUpperArm: THREE.Mesh;
  lForearm: THREE.Mesh;
  rUpperArm: THREE.Mesh;
  rForearm: THREE.Mesh;
  lThigh: THREE.Mesh;
  lShin: THREE.Mesh;
  lFoot: THREE.Mesh;
  rThigh: THREE.Mesh;
  rShin: THREE.Mesh;
  rFoot: THREE.Mesh;
}

export interface RagdollData {
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  ox: Float32Array;
  oy: Float32Array;
  oz: Float32Array;
  invMass: Float32Array;
  radius: Float32Array;
  constraints: RagdollConstraint[];
  visuals: RagdollVisuals;
  /** Which node (if any) is currently held by the G grabber */
  grabNodeIdx: number;
  /** Last substep delta-t for exact Verlet velocity reading */
  lastDt: number;
  /** 0 = completely limp ragdoll, 1 = relaxed standing dummy held by invisible postural springs */
  activeBalance: number;
  /** Anchor position & yaw for invisible standing springs */
  anchorX: number;
  anchorGroundY: number;
  anchorZ: number;
  homeYaw: number;
  /** Subtle ambient sway phase so relaxed spawned dummies aren't frozen statues */
  swayPhase: number;
}

// Exact standing local coordinates matching buildDummyStanding (-0.88 feet bottom to +0.88 head top)
const RD_REST_LOCAL: ReadonlyArray<[number, number, number, number, number]> = [
  // [x, y, z, radius, mass]
  [0, 0.04, 0, 0.125, 14], // 0: pelvis
  [0, 0.44, 0, 0.145, 16], // 1: chest
  [0, 0.76, 0, 0.115, 6], // 2: head
  [0.21, 0.51, 0, 0.068, 3], // 3: lShoulder
  [0.24, 0.16, 0, 0.056, 2.5], // 4: lElbow
  [0.24, -0.17, 0, 0.05, 1.5], // 5: lHand
  [-0.21, 0.51, 0, 0.068, 3], // 6: rShoulder
  [-0.24, 0.16, 0, 0.056, 2.5], // 7: rElbow
  [-0.24, -0.17, 0, 0.05, 1.5], // 8: rHand
  [0.105, -0.02, 0, 0.068, 4], // 9: lHip
  [0.105, -0.43, 0, 0.062, 4.5], // 10: lKnee
  [0.105, -0.82, 0.02, 0.06, 3], // 11: lFoot
  [-0.105, -0.02, 0, 0.068, 4], // 12: rHip
  [-0.105, -0.43, 0, 0.062, 4.5], // 13: rKnee
  [-0.105, -0.82, 0.02, 0.06, 3], // 14: rFoot
];

export interface DynamicProp {
  id: string;
  kind: PropKind;
  shape: 'box' | 'cylinder' | 'cone';
  rollsOnSide: boolean;
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  prevVel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  halfX: number;
  halfY: number;
  halfZ: number;
  radius: number;
  halfHeight: number;
  mass: number;
  restitution: number;
  friction: number;
  sleeping: boolean;
  sleepTimer: number;
  activeIndex: number;
  /** Crash-test dummy ragdoll state: false = stiff standing posture, true = real 15-node 3D Verlet ragdoll */
  ragdoll: boolean;
  ragdollData: RagdollData | null;
}

export interface GroundSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  onAsphalt: boolean;
}

export interface WorldCollisionResult {
  hit: boolean;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  surfaceName: string;
}

export interface SeatedDummyRig {
  root: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  lArmPivot: THREE.Group;
  rArmPivot: THREE.Group;
  lLegPivot: THREE.Group;
  rLegPivot: THREE.Group;
}

export class ProvingGroundWorld {
  public readonly group = new THREE.Group();
  public readonly solidBoxes: SolidBox[] = [];
  public readonly solidCylinders: SolidCylinder[] = [];
  public readonly ramps: RampSurface[] = [];
  public readonly propPhysics!: PropPhysicsEngine;
  public readonly props: DynamicProp[] = [];
  private readonly activeProps: DynamicProp[] = [];
  private propSpawnCounter = 0;
  private propAssets: {
    coneGeo: THREE.BufferGeometry;
    coneBaseGeo: THREE.BufferGeometry;
    coneBandLowGeo: THREE.BufferGeometry;
    coneBandHighGeo: THREE.BufferGeometry;
    tireGeo: THREE.BufferGeometry;
    tireRimGeo: THREE.BufferGeometry;
    barrelGeo: THREE.BufferGeometry;
    barrelBungGeo: THREE.BufferGeometry;
    crateGeo: THREE.BufferGeometry;
    crateEdgeXGeo: THREE.BufferGeometry;
    crateEdgeYGeo: THREE.BufferGeometry;
    crateBraceGeo: THREE.BufferGeometry;
    barrierGeo: THREE.BufferGeometry;
    barrierStripeGeo: THREE.BufferGeometry;
    concreteGeo: THREE.BufferGeometry;
    concreteRebarGeo: THREE.BufferGeometry;
    concreteSlotGeo: THREE.BufferGeometry;
    steelGeo: THREE.BufferGeometry;
    steelGussetGeo: THREE.BufferGeometry;
    steelLiftGeo: THREE.BufferGeometry;
    dummyHeadGeo: THREE.BufferGeometry;
    dummyNeckGeo: THREE.BufferGeometry;
    dummyTorsoGeo: THREE.BufferGeometry;
    dummyPelvisGeo: THREE.BufferGeometry;
    dummyLimbGeo: THREE.BufferGeometry;
    dummyJointGeo: THREE.BufferGeometry;
    dummyFootGeo: THREE.BufferGeometry;
    dummyMarkerGeo: THREE.BufferGeometry;
    dummyStrapGeo: THREE.BufferGeometry;
    dummyVisorGeo: THREE.BufferGeometry;
    coneMat: THREE.Material;
    coneReflectMat: THREE.Material;
    rubberBaseMat: THREE.Material;
    tireMat: THREE.Material;
    tireBeadMat: THREE.Material;
    barrelMatRed: THREE.Material;
    barrelMatAmber: THREE.Material;
    brassBungMat: THREE.Material;
    crateMat: THREE.Material;
    crateFrameMat: THREE.Material;
    barrierMat: THREE.Material;
    barrierStripeMat: THREE.Material;
    concreteMat: THREE.Material;
    concreteSlotMat: THREE.Material;
    steelMat: THREE.Material;
    steelAccentMat: THREE.Material;
    dummyYellowMat: THREE.Material;
    dummyDarkMat: THREE.Material;
    dummyChestBandMat: THREE.Material;
    dummyTargetMat: THREE.Material;
  } | null = null;
  public readonly mapId: MapId;
  public readonly worldLimit: number;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  // Reusable scratch math objects (zero GC allocations during prop updates)
  private readonly _pLocalY = new THREE.Vector3();
  private readonly _pLocalX = new THREE.Vector3();
  private readonly _pLocalZ = new THREE.Vector3();
  private readonly _pAxis = new THREE.Vector3();
  private readonly _pQuatDelta = new THREE.Quaternion();
  private readonly _pTargetUp = new THREE.Vector3();
  private readonly _pTorque = new THREE.Vector3();
  private readonly _pQuatInv = new THREE.Quaternion();
  private readonly _rdA = new THREE.Vector3();
  private readonly _rdB = new THREE.Vector3();
  private readonly _rdC = new THREE.Vector3();
  private readonly _rdUp = new THREE.Vector3();
  private readonly _rdRight = new THREE.Vector3();
  private readonly _rdFwd = new THREE.Vector3();
  private readonly _rdUnitY = new THREE.Vector3(0, 1, 0);
  private readonly _rdMat = new THREE.Matrix4();
  private readonly _rdQuat = new THREE.Quaternion();
  private readonly _groundOut: GroundSample = { height: 0, nx: 0, ny: 1, nz: 0, onAsphalt: false };
  private readonly _colOut: WorldCollisionResult = {
    hit: true,
    px: 0,
    py: 0,
    pz: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    depth: 0,
    surfaceName: 'ground',
  };

  constructor(textures: ProceduralTextureSet, mapId: MapId = 'proving') {
    this.mapId = mapId;
    this.worldLimit =
      mapId === 'mountain' ? MOUNTAIN_LIMIT_Z : mapId === 'canyon' ? CANYON_LIMIT_Z : 148;
    if (mapId === 'mountain') {
      buildMountainMap(textures, this.group, this.solidBoxes, this.solidCylinders, this.ramps, this.disposables);
    } else if (mapId === 'canyon') {
      buildCanyonMap(textures, this.group, this.solidBoxes, this.solidCylinders, this.ramps, this.disposables);
    } else {
      this.buildTerrain(textures);
      this.buildTestPad(textures);
      this.buildCrashWallAndBollards(textures);
      this.buildRampsAndPlatform(textures);
      this.buildWashboard(textures);
      this.buildPerimeterFoliageAndRocks(textures);
    }
    this.group.traverse((obj) => {
      if (obj !== this.group) {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
      }
    });
    this.propPhysics = new PropPhysicsEngine(
      mapId !== 'proving',
      this.solidBoxes,
      this.solidCylinders,
      this.ramps,
      (x, z, refY, out) => this.sampleGround(x, z, refY, out),
    );
    this.buildDynamicProps(textures);
  }

  public terrainHeightRaw(x: number, z: number): number {
    if (this.mapId === 'mountain') {
      return mountainTerrainHeight(x, z);
    }
    if (this.mapId === 'canyon') {
      return canyonTerrainHeight(x, z);
    }
    // Flat proving ground pad within [-92, 92] x [-102, 102]
    const ax = Math.max(0, Math.abs(x) - 88);
    const az = Math.max(0, Math.abs(z) - 96);
    const dist = Math.hypot(ax, az);
    if (dist <= 0) return 0;

    // Gentle rolling hills rising smoothly around the proving ground
    const blend = Math.min(1, dist / 52);
    const smooth = blend * blend * (3 - 2 * blend);
    const ridge =
      Math.sin(x * 0.022 + 0.8) * Math.cos(z * 0.019 - 0.5) * 14 +
      Math.sin(x * 0.045 - z * 0.038) * 6.5 +
      Math.cos(x * 0.011 + z * 0.013) * 12;
    const outerRise = Math.max(0, dist - 22) * 0.28;
    return Math.max(0, (ridge + 14) * smooth * 0.72 + outerRise);
  }

  /** Fast height-only ground query (skips 4x finite-difference normal evaluations). */
  public sampleGroundHeight(x: number, z: number, refY = Infinity): number {
    let bestY = this.terrainHeightRaw(x, z);
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (x >= r.xMin && x <= r.xMax && z >= r.zMin && z <= r.zMax) {
        const ry = r.heightAt(x, z);
        if (ry > refY + 0.58) continue;
        if (ry >= bestY - 0.05) {
          bestY = ry;
        }
      }
    }
    return bestY;
  }

  public sampleGround(x: number, z: number, refY = Infinity, out?: GroundSample): GroundSample {
    let bestY = this.terrainHeightRaw(x, z);
    let nx = 0;
    let ny = 1;
    let nz = 0;
    let onAsphalt =
      this.mapId === 'mountain'
        ? isOnMountainAsphalt(x, z)
        : this.mapId === 'canyon'
          ? isOnCanyonAsphalt(x, z)
          : Math.abs(x) <= 78 && Math.abs(z) <= 88;

    // Compute exact terrain normal on sloped mountain/canyon roads or surrounding hills
    if (this.mapId !== 'proving' || bestY > 0.001) {
      const eps = this.mapId !== 'proving' ? 0.6 : 1.0;
      const hx = this.terrainHeightRaw(x + eps, z) - this.terrainHeightRaw(x - eps, z);
      const hz = this.terrainHeightRaw(x, z + eps) - this.terrainHeightRaw(x, z - eps);
      const invLen = 1 / Math.hypot(-hx, 2 * eps, -hz);
      nx = -hx * invLen;
      ny = 2 * eps * invLen;
      nz = -hz * invLen;
      if (this.mapId === 'proving') onAsphalt = false;
    }

    // Check ramps & platforms (ignore vertical steps far above refY so wheels never teleport onto the back/side of a ramp!)
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (x >= r.xMin && x <= r.xMax && z >= r.zMin && z <= r.zMax) {
        const ry = r.heightAt(x, z);
        if (ry > refY + 0.58) continue;
        if (ry >= bestY - 0.05) {
          bestY = ry;
          const n = r.normalAt(x, z);
          nx = n[0];
          ny = n[1];
          nz = n[2];
          onAsphalt = true;
        }
      }
    }

    const res = out ?? ({} as GroundSample);
    res.height = bestY;
    res.nx = nx;
    res.ny = ny;
    res.nz = nz;
    res.onAsphalt = onAsphalt;
    return res;
  }

  private setColOut(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    depth: number,
    surfaceName: string,
  ): WorldCollisionResult {
    const res = this._colOut;
    res.hit = true;
    res.px = x;
    res.py = y;
    res.pz = z;
    res.nx = nx;
    res.ny = ny;
    res.nz = nz;
    res.depth = depth;
    res.surfaceName = surfaceName;
    return res;
  }

  public collidePoint(x: number, y: number, z: number, radius = 0.06): WorldCollisionResult | null {
    // 1. Check solid cylinders (crash bollards & pillars)
    for (let i = 0; i < this.solidCylinders.length; i++) {
      const c = this.solidCylinders[i];
      if (y + radius < c.yMin || y - radius > c.yMax) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const distSq = dx * dx + dz * dz;
      const minD = c.radius + radius;
      if (distSq < minD * minD) {
        const dist = Math.sqrt(distSq) || 0.0001;
        return this.setColOut(x, y, z, dx / dist, 0, dz / dist, minD - dist, c.id);
      }
    }

    // 2. Check solid boxes (crash wall, concrete barriers, support walls)
    for (let i = 0; i < this.solidBoxes.length; i++) {
      const b = this.solidBoxes[i];
      const dx = x - b.cx;
      const dy = y - b.cy;
      const dz = z - b.cz;
      const ox = b.hx + radius - Math.abs(dx);
      if (ox <= 0) continue;
      const oy = b.hy + radius - Math.abs(dy);
      if (oy <= 0) continue;
      const oz = b.hz + radius - Math.abs(dz);
      if (oz <= 0) continue;

      if (ox < oz && ox < oy) {
        return this.setColOut(x, y, z, dx < 0 ? -1 : 1, 0, 0, ox, b.id);
      } else if (oz < oy) {
        return this.setColOut(x, y, z, 0, 0, dz < 0 ? -1 : 1, oz, b.id);
      } else {
        return this.setColOut(x, y, z, 0, dy < 0 ? -1 : 1, 0, oy, b.id);
      }
    }

    // 2.5. Exact solid wedge/platform prism collision for ALL ramps & elevated decks
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (!r.isSolidWedge) continue;
      if (x < r.xMin - radius || x > r.xMax + radius || z < r.zMin - radius || z > r.zMax + radius) continue;

      const clampedZ = THREE.MathUtils.clamp(z, r.zMin, r.zMax);
      const rampY = r.heightAt(x, clampedZ);
      const dTop = rampY - (y - radius);
      if (dTop <= 0 || y + radius < -0.05) continue;

      let bestDepth = dTop;
      const topNorm = r.normalAt(x, clampedZ);
      let bnx = topNorm[0];
      let bny = topNorm[1];
      let bnz = topNorm[2];
      let surfaceName = 'ground';

      if (r.blockSides !== false && rampY > 0.28) {
        const dLeft = x + radius - r.xMin;
        if (dLeft > 0 && dLeft < bestDepth) {
          bestDepth = dLeft;
          bnx = -1;
          bny = 0;
          bnz = 0;
          surfaceName = r.id ? `${r.id}_side` : 'ramp_side';
        }
        const dRight = r.xMax - (x - radius);
        if (dRight > 0 && dRight < bestDepth) {
          bestDepth = dRight;
          bnx = 1;
          bny = 0;
          bnz = 0;
          surfaceName = r.id ? `${r.id}_side` : 'ramp_side';
        }
      }

      if (r.blockBack) {
        const dBack = r.zMax - (z - radius);
        if (dBack > 0 && dBack < bestDepth) {
          bestDepth = dBack;
          bnx = 0;
          bny = 0;
          bnz = 1;
          surfaceName = r.id ? `${r.id}_wall` : 'ramp_wall';
        }
      }

      if (r.blockFront) {
        const dFront = z + radius - r.zMin;
        if (dFront > 0 && dFront < bestDepth) {
          bestDepth = dFront;
          bnx = 0;
          bny = 0;
          bnz = -1;
          surfaceName = r.id ? `${r.id}_wall` : 'ramp_wall';
        }
      }

      return this.setColOut(x, surfaceName === 'ground' ? rampY : y, z, bnx, bny, bnz, bestDepth, surfaceName);
    }

    // 2.8. Curved steel guardrail & cliff wall on mountain / canyon maps
    if (this.mapId === 'mountain') {
      const mtHit = collideMountainWalls(x, y, z, radius, this._colOut);
      if (mtHit) return mtHit;
    } else if (this.mapId === 'canyon') {
      const cnHit = collideCanyonWalls(x, y, z, radius, this._colOut);
      if (cnHit) return cnHit;
    }

    // 3. Fast height pre-check before computing 4x normal finite differences!
    const fastH = this.sampleGroundHeight(x, z, y + 0.5);
    if (y - radius < fastH) {
      const g = this.sampleGround(x, z, y + 0.5, this._groundOut);
      if (y - radius < g.height) {
        return this.setColOut(x, g.height, z, g.nx, g.ny, g.nz, g.height - (y - radius), 'ground');
      }
    }

    // 4. Soft perimeter containment
    if (Math.abs(x) > this.worldLimit) {
      const sign = x > 0 ? -1 : 1;
      return this.setColOut(x, y, z, sign, 0, 0, Math.abs(x) - this.worldLimit, 'boundary');
    }
    if (Math.abs(z) > this.worldLimit) {
      const sign = z > 0 ? -1 : 1;
      return this.setColOut(x, y, z, 0, 0, sign, Math.abs(z) - this.worldLimit, 'boundary');
    }

    return null;
  }

  public wakeProp(p: DynamicProp, wakeAbove = true): void {
    p.sleepTimer = 0;
    if (!p.ragdoll) {
      this.propPhysics.wakePropBody(p.id);
    }
    if (!p.sleeping) return;
    p.sleeping = false;
    p.mesh.matrixAutoUpdate = true;
    if (p.ragdollData) {
      p.ragdollData.visuals.group.matrixAutoUpdate = true;
    }
    p.activeIndex = this.activeProps.length;
    this.activeProps.push(p);

    // Cascade wake-up to any sleeping props resting directly above this one (e.g., crate pyramid!)
    if (wakeAbove) {
      for (let i = 0; i < this.props.length; i++) {
        const q = this.props[i];
        if (!q.sleeping || q === p) continue;
        const dy = q.pos.y - p.pos.y;
        if (dy <= 0.1 || dy > p.halfHeight + q.halfHeight + 0.42) continue;
        const horizDist = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
        if (horizDist < (p.radius + q.radius) * 0.96) {
          this.wakeProp(q, true);
        }
      }
    }
  }

  private sleepProp(p: DynamicProp): void {
    if (p.sleeping) return;
    p.sleeping = true;
    p.sleepTimer = 0;
    p.vel.set(0, 0, 0);
    p.angVel.set(0, 0, 0);
    if (p.ragdoll && p.ragdollData) {
      const rd = p.ragdollData;
      for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
        rd.ox[i] = rd.px[i];
        rd.oy[i] = rd.py[i];
        rd.oz[i] = rd.pz[i];
      }
      rd.visuals.group.updateMatrixWorld(true);
      rd.visuals.group.matrixAutoUpdate = false;
    } else {
      p.mesh.position.copy(p.pos);
      p.mesh.quaternion.copy(p.quat);
      p.mesh.updateMatrix();
      p.mesh.matrixAutoUpdate = false;
    }

    const idx = p.activeIndex;
    const lastIdx = this.activeProps.length - 1;
    if (idx >= 0 && idx <= lastIdx) {
      const last = this.activeProps[lastIdx];
      this.activeProps[idx] = last;
      last.activeIndex = idx;
      this.activeProps.pop();
    }
    p.activeIndex = -1;
  }

  public getActivePropCount(): number {
    return this.activeProps.length;
  }

  public getPropCount(): number {
    return this.props.length;
  }

  public clearProps(): void {
    this.propPhysics.clearProps();
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      this.group.remove(p.mesh);
      if (p.ragdollData) {
        this.group.remove(p.ragdollData.visuals.group);
      }
    }
    this.props.length = 0;
    this.activeProps.length = 0;
  }

  private buildDummyStanding(matOverride?: THREE.Material): THREE.Group {
    const assets = this.propAssets!;
    const isGhost = Boolean(matOverride);
    const yMat = matOverride ?? assets.dummyYellowMat;
    const dMat = matOverride ?? assets.dummyDarkMat;
    const mMat = matOverride ?? assets.dummyChestBandMat;
    const tMat = matOverride ?? assets.dummyTargetMat;

    const root = new THREE.Group();

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      rz = 0,
      sx = 1,
      sy = 1,
      sz = 1,
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx !== 0 || rz !== 0) m.rotation.set(rx, 0, rz);
      if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
      m.castShadow = !isGhost;
      m.receiveShadow = !isGhost;
      root.add(m);
      return m;
    };

    // Exact standing height 1.76m centered at y = 0 (-0.88 feet bottom to +0.88 head top)
    addPart(assets.dummyPelvisGeo, dMat, 0, 0.08, 0);
    addPart(assets.dummyJointGeo, dMat, 0, 0.14, 0, 0, 0, 1.25, 0.85, 1.15);
    addPart(assets.dummyTorsoGeo, yMat, 0, 0.36, 0);
    if (!isGhost) {
      // EuroNCAP quadrant target disc on chest + harness shoulder straps & waist belt
      addPart(assets.dummyMarkerGeo, tMat, 0, 0.40, 0.106, Math.PI / 2, 0, 1.35, 1, 1.35);
      addPart(assets.dummyStrapGeo, dMat, 0.095, 0.37, 0.108, 0, -0.14);
      addPart(assets.dummyStrapGeo, dMat, -0.095, 0.37, 0.108, 0, 0.14);
      addPart(assets.dummyStrapGeo, dMat, 0.095, 0.37, -0.108, 0, -0.14);
      addPart(assets.dummyStrapGeo, dMat, -0.095, 0.37, -0.108, 0, 0.14);
      addPart(assets.dummyMarkerGeo, mMat, 0, 0.15, 0, 0, 0, 3.8, 2.2, 2.6);
    }
    addPart(assets.dummyNeckGeo, dMat, 0, 0.62, 0);
    addPart(assets.dummyHeadGeo, yMat, 0, 0.76, 0, 0, 0, 0.92, 1.06, 0.96);
    if (!isGhost) {
      addPart(assets.dummyVisorGeo, dMat, 0, 0.77, 0.068);
      addPart(assets.dummyMarkerGeo, tMat, 0.098, 0.76, 0, 0, Math.PI / 2, 0.95, 1, 0.95);
      addPart(assets.dummyMarkerGeo, tMat, -0.098, 0.76, 0, 0, Math.PI / 2, 0.95, 1, 0.95);
    }

    // Left arm
    addPart(assets.dummyJointGeo, dMat, 0.21, 0.51, 0);
    addPart(assets.dummyLimbGeo, yMat, 0.225, 0.335, 0, 0, 0.07, 0.9, 0.88, 0.9);
    addPart(assets.dummyJointGeo, dMat, 0.24, 0.16, 0, 0, 0, 0.85, 0.85, 0.85);
    addPart(assets.dummyLimbGeo, yMat, 0.24, -0.005, 0, -0.06, 0, 0.82, 0.82, 0.82);

    // Right arm
    addPart(assets.dummyJointGeo, dMat, -0.21, 0.51, 0);
    addPart(assets.dummyLimbGeo, yMat, -0.225, 0.335, 0, 0, -0.07, 0.9, 0.88, 0.9);
    addPart(assets.dummyJointGeo, dMat, -0.24, 0.16, 0, 0, 0, 0.85, 0.85, 0.85);
    addPart(assets.dummyLimbGeo, yMat, -0.24, -0.005, 0, -0.06, 0, 0.82, 0.82, 0.82);

    // Left leg
    addPart(assets.dummyJointGeo, dMat, 0.105, -0.02, 0, 0, 0, 1.05, 1.05, 1.05);
    addPart(assets.dummyLimbGeo, yMat, 0.105, -0.225, 0, 0, 0, 1.12, 1.05, 1.12);
    addPart(assets.dummyJointGeo, dMat, 0.105, -0.43, 0, 0, 0, 1.0, 1.0, 1.0);
    addPart(assets.dummyLimbGeo, yMat, 0.105, -0.63, 0, 0, 0, 0.98, 1.02, 0.98);
    addPart(assets.dummyFootGeo, dMat, 0.105, -0.83, 0.045);

    // Right leg
    addPart(assets.dummyJointGeo, dMat, -0.105, -0.02, 0, 0, 0, 1.05, 1.05, 1.05);
    addPart(assets.dummyLimbGeo, yMat, -0.105, -0.225, 0, 0, 0, 1.12, 1.05, 1.12);
    addPart(assets.dummyJointGeo, dMat, -0.105, -0.43, 0, 0, 0, 1.0, 1.0, 1.0);
    addPart(assets.dummyLimbGeo, yMat, -0.105, -0.63, 0, 0, 0, 0.98, 1.02, 0.98);
    addPart(assets.dummyFootGeo, dMat, -0.105, -0.83, 0.045);

    return root;
  }

  /**
   * Builds a seated, articulated crash-test dummy with origin at bottom of pelvis (y = 0)
   * facing +Z. Exposes anatomical pivots via `root.userData.seatedRig` for real-time
   * relaxed/floppy spring-damper inertia, whiplash, gravity sag, and crash slump!
   */
  public buildDummySeated(matOverride?: THREE.Material): THREE.Group {
    const assets = this.propAssets!;
    const isGhost = Boolean(matOverride);
    const yMat = matOverride ?? assets.dummyYellowMat;
    const dMat = matOverride ?? assets.dummyDarkMat;
    const mMat = matOverride ?? assets.dummyChestBandMat;
    const tMat = matOverride ?? assets.dummyTargetMat;

    const root = new THREE.Group();
    const addTo = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
      sx = 1,
      sy = 1,
      sz = 1,
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
      m.castShadow = !isGhost;
      m.receiveShadow = !isGhost;
      parent.add(m);
      return m;
    };

    // Slightly compact scale so seated dummy fits neatly inside every vehicle cabin roof
    root.scale.setScalar(0.86);

    // Pelvis resting directly on seat cushion (y ~ 0.075)
    addTo(root, assets.dummyPelvisGeo, dMat, 0, 0.075, 0);
    addTo(root, assets.dummyJointGeo, dMat, 0, 0.145, -0.02, 0, 0, 0, 1.25, 0.85, 1.15);

    // Articulated torso pivot at waist/spine joint (0, 0.145, -0.02)
    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.145, -0.02);
    root.add(torsoPivot);

    addTo(torsoPivot, assets.dummyTorsoGeo, yMat, 0, 0.22, -0.03, -0.14, 0, 0);
    if (!isGhost) {
      addTo(torsoPivot, assets.dummyMarkerGeo, tMat, 0, 0.26, 0.074, Math.PI / 2 - 0.14, 0, 0, 1.35, 1, 1.35);
      addTo(torsoPivot, assets.dummyStrapGeo, dMat, 0.095, 0.23, 0.078, -0.14, 0, -0.14);
      addTo(torsoPivot, assets.dummyStrapGeo, dMat, -0.095, 0.23, 0.078, -0.14, 0, 0.14);
      addTo(torsoPivot, assets.dummyMarkerGeo, mMat, 0, 0.02, 0, 0, 0, 0, 3.8, 2.2, 2.6);
    }

    // Articulated neck/head pivot at base of neck inside torsoPivot
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.44, -0.065);
    torsoPivot.add(headPivot);

    addTo(headPivot, assets.dummyNeckGeo, dMat, 0, 0.03, -0.005, -0.08, 0, 0);
    addTo(headPivot, assets.dummyHeadGeo, yMat, 0, 0.165, -0.015, 0, 0, 0, 0.92, 1.06, 0.96);
    if (!isGhost) {
      addTo(headPivot, assets.dummyVisorGeo, dMat, 0, 0.175, 0.053);
      addTo(headPivot, assets.dummyMarkerGeo, tMat, 0.098, 0.165, -0.015, 0, 0, Math.PI / 2, 0.95, 1, 0.95);
      addTo(headPivot, assets.dummyMarkerGeo, tMat, -0.098, 0.165, -0.015, 0, 0, Math.PI / 2, 0.95, 1, 0.95);
    }

    // Articulated shoulder/arm pivots attached to torsoPivot
    const makeArmPivot = (s: number): THREE.Group => {
      const p = new THREE.Group();
      p.position.set(s * 0.205, 0.36, -0.045);
      torsoPivot.add(p);
      addTo(p, assets.dummyJointGeo, dMat, 0, 0, 0);
      addTo(p, assets.dummyLimbGeo, yMat, 0, -0.11, 0.125, -0.78, 0, s * 0.08, 0.88, 0.82, 0.88);
      addTo(p, assets.dummyJointGeo, dMat, -s * 0.015, -0.21, 0.245, 0, 0, 0, 0.84, 0.84, 0.84);
      addTo(p, assets.dummyLimbGeo, yMat, -s * 0.045, -0.17, 0.385, -1.25, 0, -s * 0.18, 0.8, 0.82, 0.8);
      return p;
    };
    const lArmPivot = makeArmPivot(1);
    const rArmPivot = makeArmPivot(-1);

    // Articulated hip/leg pivots attached to root
    const makeLegPivot = (s: number): THREE.Group => {
      const p = new THREE.Group();
      p.position.set(s * 0.105, 0.075, 0.075);
      root.add(p);
      addTo(p, assets.dummyJointGeo, dMat, 0, 0, 0, 0, 0, 0, 1.05, 1.05, 1.05);
      addTo(p, assets.dummyLimbGeo, yMat, 0, 0, 0.175, Math.PI / 2, 0, 0, 1.1, 0.98, 1.1);
      addTo(p, assets.dummyJointGeo, dMat, 0, -0.005, 0.355, 0, 0, 0, 1.0, 1.0, 1.0);
      addTo(p, assets.dummyLimbGeo, yMat, 0, -0.185, 0.385, -0.18, 0, 0, 0.96, 1.0, 0.96);
      addTo(p, assets.dummyFootGeo, dMat, 0, -0.365, 0.465, 0.15, 0, 0);
      return p;
    };
    const lLegPivot = makeLegPivot(1);
    const rLegPivot = makeLegPivot(-1);

    const rig: {
      root: THREE.Group;
      torsoPivot: THREE.Group;
      headPivot: THREE.Group;
      lArmPivot: THREE.Group;
      rArmPivot: THREE.Group;
      lLegPivot: THREE.Group;
      rLegPivot: THREE.Group;
    } = { root, torsoPivot, headPivot, lArmPivot, rArmPivot, lLegPivot, rLegPivot };
    root.userData.seatedRig = rig;

    return root;
  }

  private buildDummyRagdollVisuals(): RagdollVisuals {
    const assets = this.propAssets!;
    const yMat = assets.dummyYellowMat;
    const dMat = assets.dummyDarkMat;
    const mMat = assets.dummyChestBandMat;

    const group = new THREE.Group();
    group.visible = false;

    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, sx = 1, sy = 1, sz = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
      return m;
    };

    const pelvis = mk(assets.dummyPelvisGeo, dMat);
    const torso = mk(assets.dummyTorsoGeo, yMat);
    const chestMarker = mk(assets.dummyMarkerGeo, assets.dummyTargetMat, 1.35, 1, 1.35);
    const head = mk(assets.dummyHeadGeo, yMat, 0.92, 1.06, 0.96);
    const neck = mk(assets.dummyNeckGeo, dMat);
    const headMarkerL = mk(assets.dummyMarkerGeo, assets.dummyTargetMat, 0.95, 1, 0.95);
    const headMarkerR = mk(assets.dummyMarkerGeo, assets.dummyTargetMat, 0.95, 1, 0.95);
    const waistJoint = mk(assets.dummyJointGeo, dMat, 1.25, 0.85, 1.15);

    const joints: THREE.Mesh[] = [
      mk(assets.dummyJointGeo, dMat), // lSh
      mk(assets.dummyJointGeo, dMat), // rSh
      mk(assets.dummyJointGeo, dMat, 0.85, 0.85, 0.85), // lEl
      mk(assets.dummyJointGeo, dMat, 0.85, 0.85, 0.85), // rEl
      mk(assets.dummyJointGeo, dMat, 1.05, 1.05, 1.05), // lHip
      mk(assets.dummyJointGeo, dMat, 1.05, 1.05, 1.05), // rHip
      mk(assets.dummyJointGeo, dMat, 1.0, 1.0, 1.0), // lKn
      mk(assets.dummyJointGeo, dMat, 1.0, 1.0, 1.0), // rKn
    ];

    const lUpperArm = mk(assets.dummyLimbGeo, yMat, 0.9, 1, 0.9);
    const lForearm = mk(assets.dummyLimbGeo, yMat, 0.82, 1, 0.82);
    const rUpperArm = mk(assets.dummyLimbGeo, yMat, 0.9, 1, 0.9);
    const rForearm = mk(assets.dummyLimbGeo, yMat, 0.82, 1, 0.82);
    const lThigh = mk(assets.dummyLimbGeo, yMat, 1.12, 1, 1.12);
    const lShin = mk(assets.dummyLimbGeo, yMat, 0.98, 1, 0.98);
    const lFoot = mk(assets.dummyFootGeo, dMat);
    const rThigh = mk(assets.dummyLimbGeo, yMat, 1.12, 1, 1.12);
    const rShin = mk(assets.dummyLimbGeo, yMat, 0.98, 1, 0.98);
    const rFoot = mk(assets.dummyFootGeo, dMat);

    this.group.add(group);
    return {
      group,
      pelvis,
      torso,
      chestMarker,
      head,
      neck,
      headMarkerL,
      headMarkerR,
      waistJoint,
      joints,
      lUpperArm,
      lForearm,
      rUpperArm,
      rForearm,
      lThigh,
      lShin,
      lFoot,
      rThigh,
      rShin,
      rFoot,
    };
  }

  private createRagdollData(totalMass: number): RagdollData {
    const px = new Float32Array(RAGDOLL_NODE_COUNT);
    const py = new Float32Array(RAGDOLL_NODE_COUNT);
    const pz = new Float32Array(RAGDOLL_NODE_COUNT);
    const ox = new Float32Array(RAGDOLL_NODE_COUNT);
    const oy = new Float32Array(RAGDOLL_NODE_COUNT);
    const oz = new Float32Array(RAGDOLL_NODE_COUNT);
    const invMass = new Float32Array(RAGDOLL_NODE_COUNT);
    const radius = new Float32Array(RAGDOLL_NODE_COUNT);

    let sumM = 0;
    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) sumM += RD_REST_LOCAL[i][4];
    const mScale = totalMass / sumM;

    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      radius[i] = RD_REST_LOCAL[i][3];
      invMass[i] = 1 / Math.max(0.25, RD_REST_LOCAL[i][4] * mScale);
    }

    const restDist = (a: number, b: number): number =>
      Math.hypot(
        RD_REST_LOCAL[a][0] - RD_REST_LOCAL[b][0],
        RD_REST_LOCAL[a][1] - RD_REST_LOCAL[b][1],
        RD_REST_LOCAL[a][2] - RD_REST_LOCAL[b][2],
      );

    const constraints: RagdollConstraint[] = [];
    const addBone = (a: number, b: number, stiffness = 1.0) => {
      constraints.push({ a, b, rest: restDist(a, b), mode: 'exact', stiffness });
    };
    const addMin = (a: number, b: number, minDist: number, stiffness = 0.85) => {
      constraints.push({ a, b, rest: minDist, mode: 'min', stiffness });
    };
    const addMax = (a: number, b: number, maxDist: number, stiffness = 0.75) => {
      constraints.push({ a, b, rest: maxDist, mode: 'max', stiffness });
    };

    // Rigid torso & shoulder frame (prevents pretzel twisting!)
    addBone(RD_PELVIS, RD_CHEST, 1.0);
    addBone(RD_CHEST, RD_HEAD, 1.0);
    addBone(RD_CHEST, RD_L_SHOULDER, 1.0);
    addBone(RD_CHEST, RD_R_SHOULDER, 1.0);
    addBone(RD_L_SHOULDER, RD_R_SHOULDER, 1.0);
    addBone(RD_PELVIS, RD_L_SHOULDER, 0.92);
    addBone(RD_PELVIS, RD_R_SHOULDER, 0.92);

    // Rigid pelvis/hip frame (keeps hips natural while allowing waist flex)
    addBone(RD_PELVIS, RD_L_HIP, 1.0);
    addBone(RD_PELVIS, RD_R_HIP, 1.0);
    addBone(RD_L_HIP, RD_R_HIP, 1.0);

    // Soft spine flex bounds so torso leans/bends organically without snapping backwards or squashing
    addMin(RD_CHEST, RD_L_HIP, restDist(RD_CHEST, RD_L_HIP) * 0.84, 0.75);
    addMax(RD_CHEST, RD_L_HIP, restDist(RD_CHEST, RD_L_HIP) * 1.12, 0.75);
    addMin(RD_CHEST, RD_R_HIP, restDist(RD_CHEST, RD_R_HIP) * 0.84, 0.75);
    addMax(RD_CHEST, RD_R_HIP, restDist(RD_CHEST, RD_R_HIP) * 1.12, 0.75);

    // Primary limbs
    addBone(RD_L_SHOULDER, RD_L_ELBOW, 1.0);
    addBone(RD_L_ELBOW, RD_L_HAND, 1.0);
    addBone(RD_R_SHOULDER, RD_R_ELBOW, 1.0);
    addBone(RD_R_ELBOW, RD_R_HAND, 1.0);
    addBone(RD_L_HIP, RD_L_KNEE, 1.0);
    addBone(RD_L_KNEE, RD_L_FOOT, 1.0);
    addBone(RD_R_HIP, RD_R_KNEE, 1.0);
    addBone(RD_R_KNEE, RD_R_FOOT, 1.0);

    // Anatomical min-distance limits (zero brick folding, zero self-collapse!)
    addMin(RD_HEAD, RD_PELVIS, 0.56, 0.85);
    addMin(RD_HEAD, RD_L_SHOULDER, 0.28, 0.8);
    addMin(RD_HEAD, RD_R_SHOULDER, 0.28, 0.8);
    addMin(RD_L_HAND, RD_L_SHOULDER, 0.28, 0.8);
    addMin(RD_R_HAND, RD_R_SHOULDER, 0.28, 0.8);
    addMin(RD_L_FOOT, RD_L_HIP, 0.38, 0.85);
    addMin(RD_R_FOOT, RD_R_HIP, 0.38, 0.85);
    addMin(RD_L_KNEE, RD_CHEST, 0.56, 0.85);
    addMin(RD_R_KNEE, RD_CHEST, 0.56, 0.85);
    addMin(RD_L_KNEE, RD_R_KNEE, 0.14, 0.65);
    addMin(RD_L_FOOT, RD_R_FOOT, 0.13, 0.6);

    const visuals = this.buildDummyRagdollVisuals();
    return {
      px,
      py,
      pz,
      ox,
      oy,
      oz,
      invMass,
      radius,
      constraints,
      visuals,
      grabNodeIdx: -1,
      lastDt: 1 / 60,
      activeBalance: 1,
      anchorX: 0,
      anchorGroundY: 0,
      anchorZ: 0,
      homeYaw: 0,
      swayPhase: Math.random() * Math.PI * 2,
    };
  }

  private initRagdollAtPose(
    p: DynamicProp,
    x: number,
    y: number,
    z: number,
    yawRad: number,
    activeBalance: number,
  ): void {
    const rd = p.ragdollData;
    if (!rd) return;
    const dt = 1 / 60;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);

    p.ragdoll = true;
    p.mesh.visible = false;
    rd.visuals.group.visible = true;
    rd.visuals.group.matrixAutoUpdate = true;
    rd.grabNodeIdx = -1;
    rd.lastDt = dt;
    rd.activeBalance = activeBalance;
    rd.anchorX = x;
    rd.anchorZ = z;
    rd.anchorGroundY = y - p.halfY;
    rd.homeYaw = yawRad;

    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const lx = RD_REST_LOCAL[i][0];
      const ly = RD_REST_LOCAL[i][1];
      const lz = RD_REST_LOCAL[i][2];
      // Slight relaxed droop on shoulders/arms/head so the dummy immediately looks loose & natural
      const relaxDropY =
        i === RD_L_ELBOW || i === RD_R_ELBOW
          ? -0.025
          : i === RD_L_HAND || i === RD_R_HAND
            ? -0.04
            : i === RD_HEAD
              ? -0.012
              : 0;
      const relaxFwdZ =
        i === RD_L_HAND || i === RD_R_HAND
          ? 0.06
          : i === RD_L_ELBOW || i === RD_R_ELBOW
            ? 0.025
            : i === RD_HEAD
              ? 0.025
              : 0;
      const rx = lx * cosY + (lz + relaxFwdZ) * sinY;
      const rz = -lx * sinY + (lz + relaxFwdZ) * cosY;
      const wx = x + rx;
      const wy = y + ly + relaxDropY;
      const wz = z + rz;
      rd.px[i] = wx;
      rd.py[i] = wy;
      rd.pz[i] = wz;
      rd.ox[i] = wx;
      rd.oy[i] = wy;
      rd.oz[i] = wz;
    }

    // Subtle initial limp sway velocity so invisible springs visibly catch the relaxed body
    if (activeBalance > 0.5) {
      const s = Math.sin(rd.swayPhase) * 0.004;
      const c = Math.cos(rd.swayPhase * 0.7) * 0.003;
      rd.ox[RD_HEAD] -= s * 1.4;
      rd.oz[RD_HEAD] -= c * 1.2;
      rd.ox[RD_CHEST] -= s * 0.7;
      rd.ox[RD_L_HAND] += s * 1.1;
      rd.ox[RD_R_HAND] -= s * 0.9;
    }

    this.syncRagdollVisuals(rd);
  }

  public createPropVisual(kind: PropKind, matOverride?: THREE.Material, variantIdx = 0): THREE.Object3D {
    if (!this.propAssets) return new THREE.Group();
    const assets = this.propAssets;
    const isGhost = Boolean(matOverride);

    if (kind === 'dummy') {
      return this.buildDummyStanding(matOverride);
    }

    const group = new THREE.Group();
    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
      rx = 0,
      ry = 0,
      rz = 0,
    ) => {
      const m = new THREE.Mesh(geo, matOverride ?? mat);
      if (x !== 0 || y !== 0 || z !== 0) m.position.set(x, y, z);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      m.castShadow = !isGhost;
      m.receiveShadow = !isGhost;
      group.add(m);
      return m;
    };

    if (kind === 'cone') {
      // Weighted square rubber base + tapered orange cone + twin reflective silver bands
      add(assets.coneBaseGeo, assets.rubberBaseMat, 0, -0.28, 0);
      add(assets.coneGeo, assets.coneMat, 0, 0.02, 0);
      if (!isGhost) {
        add(assets.coneBandLowGeo, assets.coneReflectMat, 0, -0.04, 0);
        add(assets.coneBandHighGeo, assets.coneReflectMat, 0, 0.14, 0);
      }
    } else if (kind === 'tire') {
      // Rounded lathe rubber tire + recessed dark inner bead lip
      add(assets.tireGeo, assets.tireMat, 0, 0, 0, 0, 0, Math.PI / 2);
      if (!isGhost) {
        add(assets.tireRimGeo, assets.tireBeadMat, 0, 0, 0);
      }
    } else if (kind === 'barrel') {
      // Ribbed industrial steel 200L oil drum + brass filler bung & vent cap
      add(assets.barrelGeo, variantIdx % 2 === 0 ? assets.barrelMatRed : assets.barrelMatAmber);
      if (!isGhost) {
        add(assets.barrelBungGeo, assets.brassBungMat, 0.16, 0.46, 0.06);
        add(assets.barrelBungGeo, assets.steelAccentMat, -0.17, 0.458, -0.04);
      }
    } else if (kind === 'crate') {
      // Wooden slat shipping crate with raised frame battens & diagonal cross braces
      add(assets.crateGeo, assets.crateMat);
      if (!isGhost) {
        for (const s of [-1, 1]) {
          add(assets.crateEdgeXGeo, assets.crateFrameMat, 0, s * 0.445, s * 0.462);
          add(assets.crateEdgeXGeo, assets.crateFrameMat, 0, s * 0.445, -s * 0.462);
          add(assets.crateEdgeXGeo, assets.crateFrameMat, 0, -s * 0.445, s * 0.462);
          add(assets.crateEdgeYGeo, assets.crateFrameMat, s * 0.445, 0, 0.462);
          add(assets.crateEdgeYGeo, assets.crateFrameMat, s * 0.445, 0, -0.462);
          add(assets.crateEdgeYGeo, assets.crateFrameMat, 0.462, 0, s * 0.445);
          add(assets.crateEdgeYGeo, assets.crateFrameMat, -0.462, 0, s * 0.445);
          // Diagonal braces on front/back faces
          add(assets.crateBraceGeo, assets.crateFrameMat, 0, 0, s * 0.465, 0, 0, s * 0.785);
          add(assets.crateBraceGeo, assets.crateFrameMat, s * 0.465, 0, 0, s * 0.785, Math.PI / 2, 0);
        }
      }
    } else if (kind === 'barrier') {
      // Flared New-Jersey concrete barrier with top hazard chevron strip & recessed forklift slots
      add(assets.barrierGeo, assets.barrierMat);
      if (!isGhost) {
        add(assets.barrierStripeGeo, assets.barrierStripeMat, 0, 0.30, 0);
        for (const sx of [-0.46, 0.46]) {
          add(assets.concreteSlotGeo, assets.concreteSlotMat, sx, -0.37, 0);
        }
      }
    } else if (kind === 'concrete') {
      // Heavy concrete block with recessed forklift channels & twin steel lifting rebar loops
      add(assets.concreteGeo, assets.concreteMat);
      if (!isGhost) {
        for (const sx of [-0.28, 0.28]) {
          add(assets.concreteSlotGeo, assets.concreteSlotMat, sx, -0.46, 0);
          add(assets.concreteRebarGeo, assets.steelAccentMat, sx, 0.52, 0, 0, Math.PI / 2, 0);
        }
      }
    } else if (kind === 'steel') {
      // Bolted diamond-plate industrial steel cube with corner gusset bumpers & central lift eye
      add(assets.steelGeo, assets.steelMat);
      if (!isGhost) {
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) {
              add(assets.steelGussetGeo, assets.steelAccentMat, sx * 0.51, sy * 0.51, sz * 0.51);
            }
          }
        }
        add(assets.steelLiftGeo, assets.steelAccentMat, 0, 0.58, 0);
      }
    }

    return group;
  }

  public getPlacementSurfaceY(x: number, z: number): number {
    let y = this.sampleGround(x, z).height;
    // Allow stacking single props directly on top of already-placed crates, blocks, barriers, barrels, or tires
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.shape === 'cone' || p.kind === 'dummy') continue;
      if (Math.abs(x - p.pos.x) < p.halfX * 0.92 && Math.abs(z - p.pos.z) < p.halfZ * 0.92) {
        const top = p.pos.y + p.halfY;
        if (top > y) y = top;
      }
    }
    return y;
  }

  public spawnProp(
    kind: PropKind,
    x: number,
    y: number,
    z: number,
    yawRad: number,
    customMass?: number,
    startSleeping = false,
  ): DynamicProp | null {
    if (!this.propAssets) return null;
    const def = PROP_CATALOG[kind];
    const idx = this.propSpawnCounter++;
    const mass = Math.max(1, Math.min(5000, customMass ?? def.defaultMass));
    const mesh =
      kind === 'dummy' ? this.buildDummyStanding() : this.createPropVisual(kind, undefined, idx);
    const ragdollData = kind === 'dummy' ? this.createRagdollData(mass) : null;
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    mesh.position.set(x, y, z);
    mesh.quaternion.copy(quat);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);

    const prop: DynamicProp = {
      id: `${kind}_${idx}`,
      kind,
      shape: def.shape,
      rollsOnSide: def.rollsOnSide,
      mesh,
      pos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(),
      prevVel: new THREE.Vector3(),
      quat: quat.clone(),
      angVel: new THREE.Vector3(),
      homePos: new THREE.Vector3(x, y, z),
      homeQuat: quat.clone(),
      halfX: def.halfX,
      halfY: def.halfY,
      halfZ: def.halfZ,
      radius: def.radius,
      halfHeight: def.halfY,
      mass,
      restitution: def.restitution,
      friction: def.friction,
      sleeping: true,
      sleepTimer: 0,
      activeIndex: -1,
      ragdoll: false,
      ragdollData,
    };
    this.props.push(prop);

    // Dummies spawn immediately relaxed as live 15-node Verlet ragdolls held upright by soft invisible springs!
    if (kind === 'dummy' && ragdollData) {
      this.initRagdollAtPose(prop, x, y, z, yawRad, 1.0);
      this.wakeProp(prop, false);
    } else {
      this.propPhysics.addPropBody(
        prop.id,
        kind,
        x,
        y,
        z,
        quat,
        def.halfX,
        def.halfY,
        def.halfZ,
        def.radius,
        mass,
        startSleeping,
      );
      if (!startSleeping) {
        this.wakeProp(prop, false);
      }
    }

    return prop;
  }

  public triggerRagdoll(
    p: DynamicProp,
    impactWorldX: number,
    impactWorldY: number,
    impactWorldZ: number,
    hitWorldY?: number,
  ): void {
    const rd = p.ragdollData;
    if (!rd) return;
    const dt = 1 / 60;
    const hitY = hitWorldY ?? p.pos.y - 0.12;

    if (!p.ragdoll) {
      // Seamless handoff: seed all 15 world-space nodes from the dummy's exact standing pose & velocity!
      p.ragdoll = true;
      p.mesh.visible = false;
      rd.visuals.group.visible = true;
      rd.visuals.group.matrixAutoUpdate = true;
      rd.grabNodeIdx = -1;
      rd.lastDt = dt;

      for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
        this._rdA.set(RD_REST_LOCAL[i][0], RD_REST_LOCAL[i][1], RD_REST_LOCAL[i][2]);
        this._rdB.copy(this._rdA).applyQuaternion(p.quat).add(p.pos);
        rd.px[i] = this._rdB.x;
        rd.py[i] = this._rdB.y;
        rd.pz[i] = this._rdB.z;

        // Point velocity v + omega x r
        this._rdC.crossVectors(p.angVel, this._rdA.applyQuaternion(p.quat));
        const vx = p.vel.x + this._rdC.x;
        const vy = p.vel.y + this._rdC.y;
        const vz = p.vel.z + this._rdC.z;
        rd.ox[i] = rd.px[i] - vx * dt;
        rd.oy[i] = rd.py[i] - vy * dt;
        rd.oz[i] = rd.pz[i] - vz * dt;
      }
      this.syncRagdollVisuals(rd);
    }

    // Hard knock turns off the invisible balance springs so the dummy flops completely limp!
    rd.activeBalance = 0;

    this.wakeProp(p, false);

    // Apply localized impulse around actual impact height (e.g. bumper blasts legs -> upper body whips onto hood!)
    const impScale = dt;
    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const dy = Math.abs(rd.py[i] - hitY);
      const w = Math.max(0.2, Math.exp(-dy * 1.45));
      // Slight organic asymmetry so limbs splay naturally instead of symmetrically
      const jitter = ((i % 2 === 0 ? 1 : -1) * 0.14 + (Math.random() - 0.5) * 0.18);
      rd.ox[i] -= (impactWorldX * w + jitter) * impScale;
      rd.oy[i] -= (impactWorldY * (0.45 + 0.55 * w)) * impScale;
      rd.oz[i] -= (impactWorldZ * w + jitter) * impScale;
    }
  }

  private resetRagdoll(p: DynamicProp): void {
    if (p.kind === 'dummy' && p.ragdollData) {
      const e = new THREE.Euler().setFromQuaternion(p.homeQuat, 'YXZ');
      this.initRagdollAtPose(p, p.homePos.x, p.homePos.y, p.homePos.z, e.y, 1.0);
      this.wakeProp(p, false);
      return;
    }
    p.ragdoll = false;
    p.mesh.visible = true;
    if (p.ragdollData) {
      p.ragdollData.grabNodeIdx = -1;
      p.ragdollData.visuals.group.visible = false;
      p.ragdollData.visuals.group.matrixAutoUpdate = false;
    }
  }

  public resolveRagdollCarCollision(
    p: DynamicProp,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carVel: THREE.Vector3,
    carAngVel: THREE.Vector3,
    carHalfW: number,
    carHalfL: number,
    hoodHeight: number,
    cabinHeight: number,
    zCabinFront: number,
    zCabinRear: number,
  ): number {
    const rd = p.ragdollData;
    if (!p.ragdoll || !rd) return 0;

    this._pQuatInv.copy(carQuat).invert();
    let maxImpact = 0;
    const dt = Math.max(0.008, rd.lastDt);

    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const r = rd.radius[i];
      const dxW = rd.px[i] - carPos.x;
      const dyW = rd.py[i] - carPos.y;
      const dzW = rd.pz[i] - carPos.z;

      this._rdA.set(dxW, dyW, dzW).applyQuaternion(this._pQuatInv);
      const lx = this._rdA.x;
      const ly = this._rdA.y;
      const lz = this._rdA.z;

      // Realistic stepped vehicle profile height: low hood/trunk, taller cabin
      const inCabin = lz >= zCabinRear && lz <= zCabinFront;
      const topY = inCabin ? cabinHeight : hoodHeight;
      const botY = -0.18;

      if (Math.abs(lx) >= carHalfW + r || Math.abs(lz) >= carHalfL + r) continue;
      if (ly <= botY - r || ly >= topY + r) continue;

      // Minimum penetration axis out of the car body shell
      const pxPos = carHalfW + r - lx;
      const pxNeg = carHalfW + r + lx;
      const pzPos = carHalfL + r - lz;
      const pzNeg = carHalfL + r + lz;
      const pyTop = topY + r - ly;

      let lnx = 0;
      let lny = 0;
      let lnz = 0;
      let pen = pyTop;
      lny = 1;

      // Prefer horizontal push when node is near bumper/side height (unless node is already riding on top of hood/roof)
      if (pxPos < pen) {
        pen = pxPos;
        lnx = 1;
        lny = 0;
        lnz = 0;
      }
      if (pxNeg < pen) {
        pen = pxNeg;
        lnx = -1;
        lny = 0;
        lnz = 0;
      }
      if (pzPos < pen) {
        pen = pzPos;
        lnx = 0;
        lny = 0;
        lnz = 1;
      }
      if (pzNeg < pen) {
        pen = pzNeg;
        lnx = 0;
        lny = 0;
        lnz = -1;
      }

      if (pen <= 0) continue;

      // Transform normal to world space & push particle cleanly outside car sheet metal
      this._rdB.set(lnx, lny, lnz).applyQuaternion(carQuat).normalize();
      rd.px[i] += this._rdB.x * pen;
      rd.py[i] += this._rdB.y * pen;
      rd.pz[i] += this._rdB.z * pen;

      // Car point velocity at node contact: v + omega x r
      this._rdC.set(dxW, dyW, dzW);
      this._rdA.crossVectors(carAngVel, this._rdC).add(carVel);

      // Node Verlet velocity
      const nvx = (rd.px[i] - rd.ox[i]) / dt;
      const nvy = (rd.py[i] - rd.oy[i]) / dt;
      const nvz = (rd.pz[i] - rd.oz[i]) / dt;

      const rvx = nvx - this._rdA.x;
      const rvy = nvy - this._rdA.y;
      const rvz = nvz - this._rdA.z;
      const rvn = rvx * this._rdB.x + rvy * this._rdB.y + rvz * this._rdB.z;

      if (rvn < 0) {
        const impact = -rvn;
        if (impact > maxImpact) maxImpact = impact;
        const bounce = lny > 0.5 ? 0.14 : 0.24;
        let outVx = nvx - (1 + bounce) * rvn * this._rdB.x;
        let outVy = nvy - (1 + bounce) * rvn * this._rdB.y;
        let outVz = nvz - (1 + bounce) * rvn * this._rdB.z;

        // Tangential friction so dummy slides across hood/roof naturally instead of sticking
        const tx = rvx - rvn * this._rdB.x;
        const ty = rvy - rvn * this._rdB.y;
        const tz = rvz - rvn * this._rdB.z;
        outVx -= tx * 0.35;
        outVy -= ty * 0.35;
        outVz -= tz * 0.35;

        // Slight upward pop when front bumper scoops legs
        if (lny < 0.4 && impact > 3.5 && ly < hoodHeight) {
          outVy = Math.max(outVy, Math.min(5.2, impact * 0.24));
        }

        rd.ox[i] = rd.px[i] - outVx * dt;
        rd.oy[i] = rd.py[i] - outVy * dt;
        rd.oz[i] = rd.pz[i] - outVz * dt;
      }
    }

    if (maxImpact > 0.5) {
      // Strong car impact breaks the invisible postural springs so the dummy ragdolls fully limp
      if (maxImpact > 2.2) {
        rd.activeBalance = 0;
      } else if (maxImpact > 0.85) {
        rd.activeBalance = Math.max(0, rd.activeBalance - maxImpact * 0.25);
      }
      this.wakeProp(p, false);
    }
    return maxImpact;
  }

  private placeBoneMesh(
    mesh: THREE.Mesh,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    restGeoHeight: number,
    baseScaleXZ: number,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 0.001;
    mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    this._rdUp.set(dx / len, dy / len, dz / len);
    mesh.quaternion.setFromUnitVectors(this._rdUnitY, this._rdUp);
    mesh.scale.set(baseScaleXZ, Math.max(0.45, len / restGeoHeight), baseScaleXZ);
  }

  private syncRagdollVisuals(rd: RagdollData): void {
    const v = rd.visuals;
    const px = rd.px;
    const py = rd.py;
    const pz = rd.pz;

    // Spine UP vector (pelvis -> chest)
    this._rdUp
      .set(px[RD_CHEST] - px[RD_PELVIS], py[RD_CHEST] - py[RD_PELVIS], pz[RD_CHEST] - pz[RD_PELVIS])
      .normalize();

    // Torso basis (Right-handed: X = left, Y = up, Z = forward)
    this._rdRight.set(
      px[RD_L_SHOULDER] - px[RD_R_SHOULDER],
      py[RD_L_SHOULDER] - py[RD_R_SHOULDER],
      pz[RD_L_SHOULDER] - pz[RD_R_SHOULDER],
    );
    this._rdFwd.crossVectors(this._rdRight, this._rdUp).normalize();
    this._rdRight.crossVectors(this._rdUp, this._rdFwd).normalize();
    this._rdMat.makeBasis(this._rdRight, this._rdUp, this._rdFwd);
    this._rdQuat.setFromRotationMatrix(this._rdMat);

    // Chest block & crash marker
    v.torso.position.set(
      px[RD_PELVIS] * 0.2 + px[RD_CHEST] * 0.8,
      py[RD_PELVIS] * 0.2 + py[RD_CHEST] * 0.8,
      pz[RD_PELVIS] * 0.2 + pz[RD_CHEST] * 0.8,
    );
    v.torso.quaternion.copy(this._rdQuat);

    v.chestMarker.position
      .copy(v.torso.position)
      .addScaledVector(this._rdUp, 0.04)
      .addScaledVector(this._rdFwd, 0.112);
    v.chestMarker.quaternion.copy(this._rdQuat);
    v.chestMarker.rotateX(Math.PI / 2);

    // Waist joint sphere
    v.waistJoint.position.set(
      px[RD_PELVIS] * 0.72 + px[RD_CHEST] * 0.28,
      py[RD_PELVIS] * 0.72 + py[RD_CHEST] * 0.28,
      pz[RD_PELVIS] * 0.72 + pz[RD_CHEST] * 0.28,
    );

    // Pelvis basis (aligned to hips + spine)
    this._rdA.set(px[RD_L_HIP] - px[RD_R_HIP], py[RD_L_HIP] - py[RD_R_HIP], pz[RD_L_HIP] - pz[RD_R_HIP]);
    this._rdB.crossVectors(this._rdA, this._rdUp).normalize();
    this._rdA.crossVectors(this._rdUp, this._rdB).normalize();
    this._rdMat.makeBasis(this._rdA, this._rdUp, this._rdB);
    v.pelvis.position.set(
      px[RD_PELVIS] * 0.88 + px[RD_CHEST] * 0.12,
      py[RD_PELVIS] * 0.88 + py[RD_CHEST] * 0.12,
      pz[RD_PELVIS] * 0.88 + pz[RD_CHEST] * 0.12,
    );
    v.pelvis.quaternion.setFromRotationMatrix(this._rdMat);

    // Neck + Head aligned to (chest -> head) with torso facing
    this.placeBoneMesh(
      v.neck,
      px[RD_CHEST] + this._rdUp.x * 0.12,
      py[RD_CHEST] + this._rdUp.y * 0.12,
      pz[RD_CHEST] + this._rdUp.z * 0.12,
      px[RD_HEAD],
      py[RD_HEAD],
      pz[RD_HEAD],
      0.16,
      1.0,
    );
    this._rdA
      .set(px[RD_HEAD] - px[RD_CHEST], py[RD_HEAD] - py[RD_CHEST], pz[RD_HEAD] - pz[RD_CHEST])
      .normalize();
    this._rdB.crossVectors(this._rdRight, this._rdA).normalize();
    this._rdC.crossVectors(this._rdA, this._rdB).normalize();
    this._rdMat.makeBasis(this._rdC, this._rdA, this._rdB);
    v.head.position.set(px[RD_HEAD], py[RD_HEAD], pz[RD_HEAD]);
    v.head.quaternion.setFromRotationMatrix(this._rdMat);

    v.headMarkerL.position.copy(v.head.position).addScaledVector(this._rdC, 0.098);
    v.headMarkerL.quaternion.copy(v.head.quaternion);
    v.headMarkerL.rotateZ(Math.PI / 2);

    v.headMarkerR.position.copy(v.head.position).addScaledVector(this._rdC, -0.098);
    v.headMarkerR.quaternion.copy(v.head.quaternion);
    v.headMarkerR.rotateZ(Math.PI / 2);

    // Joint spheres at exact particle coordinates
    const jIds = [
      RD_L_SHOULDER,
      RD_R_SHOULDER,
      RD_L_ELBOW,
      RD_R_ELBOW,
      RD_L_HIP,
      RD_R_HIP,
      RD_L_KNEE,
      RD_R_KNEE,
    ];
    for (let i = 0; i < 8; i++) {
      const id = jIds[i];
      v.joints[i].position.set(px[id], py[id], pz[id]);
    }

    // Limbs stretched precisely between parent-child ragdoll particles (zero gaps!)
    this.placeBoneMesh(v.lUpperArm, px[RD_L_SHOULDER], py[RD_L_SHOULDER], pz[RD_L_SHOULDER], px[RD_L_ELBOW], py[RD_L_ELBOW], pz[RD_L_ELBOW], 0.36, 0.9);
    this.placeBoneMesh(v.lForearm, px[RD_L_ELBOW], py[RD_L_ELBOW], pz[RD_L_ELBOW], px[RD_L_HAND], py[RD_L_HAND], pz[RD_L_HAND], 0.36, 0.82);
    this.placeBoneMesh(v.rUpperArm, px[RD_R_SHOULDER], py[RD_R_SHOULDER], pz[RD_R_SHOULDER], px[RD_R_ELBOW], py[RD_R_ELBOW], pz[RD_R_ELBOW], 0.36, 0.9);
    this.placeBoneMesh(v.rForearm, px[RD_R_ELBOW], py[RD_R_ELBOW], pz[RD_R_ELBOW], px[RD_R_HAND], py[RD_R_HAND], pz[RD_R_HAND], 0.36, 0.82);

    this.placeBoneMesh(v.lThigh, px[RD_L_HIP], py[RD_L_HIP], pz[RD_L_HIP], px[RD_L_KNEE], py[RD_L_KNEE], pz[RD_L_KNEE], 0.36, 1.12);
    this.placeBoneMesh(v.lShin, px[RD_L_KNEE], py[RD_L_KNEE], pz[RD_L_KNEE], px[RD_L_FOOT], py[RD_L_FOOT], pz[RD_L_FOOT], 0.36, 0.98);
    this.placeBoneMesh(v.rThigh, px[RD_R_HIP], py[RD_R_HIP], pz[RD_R_HIP], px[RD_R_KNEE], py[RD_R_KNEE], pz[RD_R_KNEE], 0.36, 1.12);
    this.placeBoneMesh(v.rShin, px[RD_R_KNEE], py[RD_R_KNEE], pz[RD_R_KNEE], px[RD_R_FOOT], py[RD_R_FOOT], pz[RD_R_FOOT], 0.36, 0.98);

    // Feet aligned along shin up axis and torso forward direction (no sideways spinning)
    const placeFoot = (footMesh: THREE.Mesh, kneeIdx: number, footIdx: number) => {
      this._rdA
        .set(px[kneeIdx] - px[footIdx], py[kneeIdx] - py[footIdx], pz[kneeIdx] - pz[footIdx])
        .normalize();
      this._rdB.copy(this._rdFwd).addScaledVector(this._rdA, -this._rdFwd.dot(this._rdA));
      if (this._rdB.lengthSq() < 1e-4) this._rdB.copy(this._rdRight);
      this._rdB.normalize();
      this._rdC.crossVectors(this._rdA, this._rdB).normalize();
      this._rdMat.makeBasis(this._rdC, this._rdA, this._rdB);
      footMesh.position.set(
        px[footIdx] + this._rdB.x * 0.04,
        py[footIdx] + this._rdB.y * 0.04,
        pz[footIdx] + this._rdB.z * 0.04,
      );
      footMesh.quaternion.setFromRotationMatrix(this._rdMat);
    };
    placeFoot(v.lFoot, RD_L_KNEE, RD_L_FOOT);
    placeFoot(v.rFoot, RD_R_KNEE, RD_R_FOOT);
  }

  private updateRagdoll(p: DynamicProp, frameDt: number): { maxSpeed: number; supported: boolean } {
    const rd = p.ragdollData!;
    const substeps = 2;
    const dt = frameDt / substeps;
    rd.lastDt = dt;

    const px = rd.px;
    const py = rd.py;
    const pz = rd.pz;
    const ox = rd.ox;
    const oy = rd.oy;
    const oz = rd.oz;
    const invM = rd.invMass;
    const rad = rd.radius;
    const gravityDtSq = -9.81 * dt * dt;
    const airDrag = 0.992;
    const constraints = rd.constraints;
    const cCount = constraints.length;

    let maxSpeed = 0;
    let supportedNodes = 0;

    const cosY = Math.cos(rd.homeYaw);
    const sinY = Math.sin(rd.homeYaw);
    const anchorY = rd.anchorGroundY + p.halfY;

    // If pulled/knocked far away from standing anchor, release invisible springs completely
    if (rd.activeBalance > 0) {
      const disp = Math.hypot(px[RD_PELVIS] - rd.anchorX, pz[RD_PELVIS] - rd.anchorZ);
      const dropY = anchorY + RD_REST_LOCAL[RD_PELVIS][1] - py[RD_PELVIS];
      if (disp > 0.95 || dropY > 0.45) {
        rd.activeBalance = 0;
      } else if (disp > 0.42 && rd.grabNodeIdx < 0) {
        rd.activeBalance = Math.max(0, rd.activeBalance - frameDt * 1.4);
      }
    }

    const bal = rd.activeBalance;
    const isGrabbed = rd.grabNodeIdx >= 0;
    if (bal > 0.01) {
      rd.swayPhase += frameDt * 1.5;
    }
    // Softer air drag when spring-balanced so gentle sway settles organically without jitter
    const effDrag = bal > 0.01 ? 0.968 : airDrag;

    for (let step = 0; step < substeps; step++) {
      // 1. Verlet integration + soft invisible postural springs (relaxed suspension feel!)
      for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
        let vx = (px[i] - ox[i]) * effDrag;
        let vy = (py[i] - oy[i]) * effDrag;
        let vz = (pz[i] - oz[i]) * effDrag;

        // Hard velocity safety clamp (prevents explosions on massive hits)
        const vLen = Math.hypot(vx, vy, vz);
        if (vLen > 0.65) {
          const s = 0.65 / vLen;
          vx *= s;
          vy *= s;
          vz *= s;
        }

        ox[i] = px[i];
        oy[i] = py[i];
        oz[i] = pz[i];

        px[i] += vx;
        py[i] += vy + gravityDtSq;
        pz[i] += vz;

        if (bal > 0.01 && i !== rd.grabNodeIdx) {
          // Per-node invisible spring stiffness: torso/head gently suspended, limbs very loose & floppy!
          let kHoriz = 0;
          let kVert = 0;
          if (i === RD_PELVIS) {
            kHoriz = 26;
            kVert = 95;
          } else if (i === RD_CHEST) {
            kHoriz = 22;
            kVert = 85;
          } else if (i === RD_HEAD) {
            kHoriz = 11;
            kVert = 42;
          } else if (i === RD_L_SHOULDER || i === RD_R_SHOULDER) {
            kHoriz = 8;
            kVert = 24;
          } else if (i === RD_L_HIP || i === RD_R_HIP) {
            kHoriz = 12;
            kVert = 35;
          } else if (i === RD_L_KNEE || i === RD_R_KNEE) {
            kHoriz = 10;
            kVert = 16;
          } else if (i === RD_L_FOOT || i === RD_R_FOOT) {
            kHoriz = 16;
            kVert = 18;
          } else {
            // Elbows & hands: ultra-soft so arms hang loosely & swing when pushed/grabbed!
            kHoriz = 2.6;
            kVert = 2.0;
          }

          // When the user grabs a limb with G, soften springs further so the whole dummy stretches lazily!
          const grabMul = isGrabbed ? (i === RD_PELVIS || i === RD_CHEST ? 0.35 : 0.08) : 1.0;
          const sMul = bal * grabMul * dt * dt;

          const lx = RD_REST_LOCAL[i][0];
          const ly = RD_REST_LOCAL[i][1];
          const lz = RD_REST_LOCAL[i][2];
          // Tiny organic breathing/idle sway on upper body & arms
          const sway =
            i === RD_HEAD || i === RD_CHEST || i === RD_L_HAND || i === RD_R_HAND
              ? Math.sin(rd.swayPhase + i * 0.6) * 0.025
              : 0;
          const tx = rd.anchorX + lx * cosY + lz * sinY + sway;
          const ty = anchorY + ly;
          const tz = rd.anchorZ - lx * sinY + lz * cosY + sway * 0.6;

          px[i] += (tx - px[i]) * Math.min(0.45, kHoriz * sMul);
          py[i] += (ty - py[i]) * Math.min(0.45, kVert * sMul);
          pz[i] += (tz - pz[i]) * Math.min(0.45, kHoriz * sMul);
        }
      }

      // 2. Bone length + anatomical min/max constraint solver (7 iterations per substep)
      for (let iter = 0; iter < 7; iter++) {
        for (let ci = 0; ci < cCount; ci++) {
          const c = constraints[ci];
          const a = c.a;
          const b = c.b;
          const dx = px[b] - px[a];
          const dy = py[b] - py[a];
          const dz = pz[b] - pz[a];
          const d = Math.hypot(dx, dy, dz);
          if (d < 1e-5) continue;

          if (c.mode === 'min' && d >= c.rest) continue;
          if (c.mode === 'max' && d <= c.rest) continue;

          const wA = invM[a];
          const wB = invM[b];
          const wSum = wA + wB;
          if (wSum <= 0) continue;

          const diff = ((d - c.rest) / d) * c.stiffness;
          const corrA = (wA / wSum) * diff;
          const corrB = (wB / wSum) * diff;

          px[a] += dx * corrA;
          py[a] += dy * corrA;
          pz[a] += dz * corrA;
          px[b] -= dx * corrB;
          py[b] -= dy * corrB;
          pz[b] -= dz * corrB;
        }

        // Prevent backward "bird-knee" bending using live torso forward vector
        if (iter === 2 || iter === 5) {
          this._rdUp.set(px[RD_CHEST] - px[RD_PELVIS], py[RD_CHEST] - py[RD_PELVIS], pz[RD_CHEST] - pz[RD_PELVIS]);
          this._rdRight.set(px[RD_L_SHOULDER] - px[RD_R_SHOULDER], py[RD_L_SHOULDER] - py[RD_R_SHOULDER], pz[RD_L_SHOULDER] - pz[RD_R_SHOULDER]);
          this._rdFwd.crossVectors(this._rdRight, this._rdUp);
          const fLen = this._rdFwd.length();
          if (fLen > 1e-4) {
            this._rdFwd.divideScalar(fLen);
            // Left knee should stay slightly forward of hip->foot midpoint
            const lkDx = px[RD_L_KNEE] - (px[RD_L_HIP] + px[RD_L_FOOT]) * 0.5;
            const lkDy = py[RD_L_KNEE] - (py[RD_L_HIP] + py[RD_L_FOOT]) * 0.5;
            const lkDz = pz[RD_L_KNEE] - (pz[RD_L_HIP] + pz[RD_L_FOOT]) * 0.5;
            const lkDot = lkDx * this._rdFwd.x + lkDy * this._rdFwd.y + lkDz * this._rdFwd.z;
            if (lkDot < -0.02) {
              const push = (-0.02 - lkDot) * 0.5;
              px[RD_L_KNEE] += this._rdFwd.x * push;
              py[RD_L_KNEE] += this._rdFwd.y * push;
              pz[RD_L_KNEE] += this._rdFwd.z * push;
            }
            const rkDx = px[RD_R_KNEE] - (px[RD_R_HIP] + px[RD_R_FOOT]) * 0.5;
            const rkDy = py[RD_R_KNEE] - (py[RD_R_HIP] + py[RD_R_FOOT]) * 0.5;
            const rkDz = pz[RD_R_KNEE] - (pz[RD_R_HIP] + pz[RD_R_FOOT]) * 0.5;
            const rkDot = rkDx * this._rdFwd.x + rkDy * this._rdFwd.y + rkDz * this._rdFwd.z;
            if (rkDot < -0.02) {
              const push = (-0.02 - rkDot) * 0.5;
              px[RD_R_KNEE] += this._rdFwd.x * push;
              py[RD_R_KNEE] += this._rdFwd.y * push;
              pz[RD_R_KNEE] += this._rdFwd.z * push;
            }
          }
        }
      }

      // 3. Per-node ground, ramp, wall, bollard, and world perimeter collisions
      supportedNodes = 0;
      for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
        const r = rad[i];
        const g = this.sampleGround(px[i], pz[i], py[i] + 0.45, this._groundOut);
        if (py[i] - r < g.height) {
          supportedNodes++;
          const pen = g.height - (py[i] - r);
          px[i] += g.nx * pen;
          py[i] += g.ny * pen;
          pz[i] += g.nz * pen;

          // Ground bounce + heavy Coulomb asphalt friction so limbs rest flat & stop cleanly
          const vx = px[i] - ox[i];
          const vy = py[i] - oy[i];
          const vz = pz[i] - oz[i];
          const vn = vx * g.nx + vy * g.ny + vz * g.nz;
          if (vn < 0) {
            const bounce = Math.abs(vn / dt) > 1.8 ? 0.14 : 0.0;
            const tx = vx - g.nx * vn;
            const ty = vy - g.ny * vn;
            const tz = vz - g.nz * vn;
            const fric = Math.abs(vn / dt) > 2.0 ? 0.62 : 0.28;
            ox[i] = px[i] - (tx * fric - bounce * vn * g.nx);
            oy[i] = py[i] - (ty * fric - bounce * vn * g.ny);
            oz[i] = pz[i] - (tz * fric - bounce * vn * g.nz);
          }
        }

        // Solid boxes (crash wall, offset blocks, gantry posts — supports landing ON TOP too!)
        for (let b = 0; b < this.solidBoxes.length; b++) {
          const box = this.solidBoxes[b];
          const dx = px[i] - box.cx;
          const dz = pz[i] - box.cz;
          const oxB = box.hx + r - Math.abs(dx);
          if (oxB <= 0) continue;
          const ozB = box.hz + r - Math.abs(dz);
          if (ozB <= 0) continue;
          const topY = box.cy + box.hy;
          const oyTop = topY + r - py[i];
          if (oyTop <= 0) continue;
          if (oyTop < Math.min(oxB, ozB) && py[i] > box.cy) {
            py[i] += oyTop;
            supportedNodes++;
            const vy = py[i] - oy[i];
            if (vy < 0) oy[i] = py[i];
            const vx = (px[i] - ox[i]) * 0.45;
            const vz = (pz[i] - oz[i]) * 0.45;
            ox[i] = px[i] - vx;
            oz[i] = pz[i] - vz;
          } else if (oxB < ozB) {
            const sx = dx < 0 ? -1 : 1;
            px[i] += sx * oxB;
            const vx = px[i] - ox[i];
            if (vx * sx < 0) ox[i] = px[i] + vx * 0.2;
          } else {
            const sz = dz < 0 ? -1 : 1;
            pz[i] += sz * ozB;
            const vz = pz[i] - oz[i];
            if (vz * sz < 0) oz[i] = pz[i] + vz * 0.2;
          }
        }

        // Solid cylinders (bollards & poles)
        for (let c = 0; c < this.solidCylinders.length; c++) {
          const cyl = this.solidCylinders[c];
          if (py[i] - r > cyl.yMax) continue;
          const dx = px[i] - cyl.x;
          const dz = pz[i] - cyl.z;
          const minD = cyl.radius + r;
          const dSq = dx * dx + dz * dz;
          if (dSq >= minD * minD) continue;
          const d = Math.sqrt(dSq) || 0.001;
          px[i] += (dx / d) * (minD - d);
          pz[i] += (dz / d) * (minD - d);
        }

        if (Math.abs(px[i]) > this.worldLimit - 1) {
          px[i] = Math.sign(px[i]) * (this.worldLimit - 1);
          ox[i] = px[i];
        }
        if (Math.abs(pz[i]) > this.worldLimit - 1) {
          pz[i] = Math.sign(pz[i]) * (this.worldLimit - 1);
          oz[i] = pz[i];
        }
      }
    }

    // Track pelvis position/velocity & max particle speed for sleeping/camera/UI
    p.pos.set(px[RD_PELVIS], py[RD_PELVIS], pz[RD_PELVIS]);
    p.vel.set(
      (px[RD_PELVIS] - ox[RD_PELVIS]) / dt,
      (py[RD_PELVIS] - oy[RD_PELVIS]) / dt,
      (pz[RD_PELVIS] - oz[RD_PELVIS]) / dt,
    );
    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const sp = Math.hypot(px[i] - ox[i], py[i] - oy[i], pz[i] - oz[i]) / dt;
      if (sp > maxSpeed) maxSpeed = sp;
    }

    this.syncRagdollVisuals(rd);
    return { maxSpeed, supported: supportedNodes >= 2 };
  }

  public spawnPropFormationAt(
    kind: PropKind,
    mode: PropSpawnMode,
    centerX: number,
    centerZ: number,
    yawRad: number,
    customMass?: number,
  ): number {
    const def = PROP_CATALOG[kind];
    const rx = Math.cos(yawRad);
    const rz = -Math.sin(yawRad);
    const baseX = THREE.MathUtils.clamp(centerX, -this.worldLimit + 4, this.worldLimit - 4);
    const baseZ = THREE.MathUtils.clamp(centerZ, -this.worldLimit + 4, this.worldLimit - 4);

    let spawned = 0;
    const effectiveMode: PropSpawnMode = mode === 'pyramid' && !def.supportsPyramid ? 'row' : mode;

    if (effectiveMode === 'single') {
      const sy = this.getPlacementSurfaceY(baseX, baseZ);
      // Single props start awake so cubes dropped above cars or on slopes immediately obey gravity!
      if (this.spawnProp(kind, baseX, sy + def.halfY, baseZ, yawRad, customMass, false)) spawned++;
      return spawned;
    }

    if (effectiveMode === 'row') {
      const count = 5;
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) * 0.5) * def.spacingX;
        const px = THREE.MathUtils.clamp(baseX + rx * offset, -this.worldLimit + 4, this.worldLimit - 4);
        const pz = THREE.MathUtils.clamp(baseZ + rz * offset, -this.worldLimit + 4, this.worldLimit - 4);
        const g = this.sampleGround(px, pz);
        if (this.spawnProp(kind, px, g.height + def.halfY, pz, yawRad, customMass, g.ny > 0.99)) spawned++;
      }
      return spawned;
    }

    // Pyramid stack aligned flush on ground
    const rows = kind === 'concrete' || kind === 'steel' ? 3 : 4;
    for (let row = 0; row < rows; row++) {
      const count = rows - row;
      for (let col = 0; col < count; col++) {
        const offset = (col - (count - 1) * 0.5) * def.spacingX;
        const px = THREE.MathUtils.clamp(baseX + rx * offset, -this.worldLimit + 4, this.worldLimit - 4);
        const pz = THREE.MathUtils.clamp(baseZ + rz * offset, -this.worldLimit + 4, this.worldLimit - 4);
        const g = this.sampleGround(px, pz);
        const py = g.height + def.halfY + row * (def.halfY * 2);
        if (this.spawnProp(kind, px, py, pz, yawRad, customMass, g.ny > 0.99)) spawned++;
      }
    }
    return spawned;
  }

  public spawnPropFormation(
    kind: PropKind,
    mode: PropSpawnMode,
    carX: number,
    carZ: number,
    dirX: number,
    dirZ: number,
    customMass?: number,
  ): number {
    const def = PROP_CATALOG[kind];
    const len = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / len;
    const fz = dirZ / len;
    const yawRad = Math.atan2(fx, fz);
    const distAhead = Math.min(this.worldLimit - 8, 7.2 + def.halfZ);
    return this.spawnPropFormationAt(
      kind,
      mode,
      carX + fx * distAhead,
      carZ + fz * distAhead,
      yawRad,
      customMass,
    );
  }

  /**
   * Exact vertical half-extent of a rotated prop projected onto the world surface normal.
   */
  private getPropSupportExtent(p: DynamicProp, nx: number, ny: number, nz: number): number {
    this._pLocalY.set(0, 1, 0).applyQuaternion(p.quat);
    const dotY = Math.abs(this._pLocalY.x * nx + this._pLocalY.y * ny + this._pLocalY.z * nz);

    if (p.shape === 'box') {
      // Exact rotated OBB half-extent along normal for any rectangular box (crate, barrier, block)
      this._pLocalX.set(1, 0, 0).applyQuaternion(p.quat);
      this._pLocalZ.set(0, 0, 1).applyQuaternion(p.quat);
      const dotX = Math.abs(this._pLocalX.x * nx + this._pLocalX.y * ny + this._pLocalX.z * nz);
      const dotZ = Math.abs(this._pLocalZ.x * nx + this._pLocalZ.y * ny + this._pLocalZ.z * nz);
      return p.halfX * dotX + p.halfY * dotY + p.halfZ * dotZ;
    }

    // Exact rotated cylinder / cone support distance along normal
    const sinY = Math.sqrt(Math.max(0, 1 - dotY * dotY));
    return p.halfY * dotY + p.radius * sinY;
  }

  /**
   * Exact world-space AABB half-extents for a rotated prop (box, cylinder, or cone).
   */
  public getWorldHalfExtents(p: DynamicProp, out: THREE.Vector3): THREE.Vector3 {
    this._pLocalY.set(0, 1, 0).applyQuaternion(p.quat);
    if (p.shape === 'box') {
      this._pLocalX.set(1, 0, 0).applyQuaternion(p.quat);
      this._pLocalZ.set(0, 0, 1).applyQuaternion(p.quat);
      out.set(
        Math.abs(this._pLocalX.x) * p.halfX + Math.abs(this._pLocalY.x) * p.halfY + Math.abs(this._pLocalZ.x) * p.halfZ,
        Math.abs(this._pLocalX.y) * p.halfX + Math.abs(this._pLocalY.y) * p.halfY + Math.abs(this._pLocalZ.y) * p.halfZ,
        Math.abs(this._pLocalX.z) * p.halfX + Math.abs(this._pLocalY.z) * p.halfY + Math.abs(this._pLocalZ.z) * p.halfZ,
      );
      return out;
    }
    const ayX = Math.abs(this._pLocalY.x);
    const ayY = Math.abs(this._pLocalY.y);
    const ayZ = Math.abs(this._pLocalY.z);
    out.set(
      p.halfY * ayX + p.radius * Math.sqrt(Math.max(0, 1 - ayX * ayX)),
      p.halfY * ayY + p.radius * Math.sqrt(Math.max(0, 1 - ayY * ayY)),
      p.halfY * ayZ + p.radius * Math.sqrt(Math.max(0, 1 - ayZ * ayZ)),
    );
    return out;
  }

  /**
   * Critically-damped gentle settling torque so slow resting props settle cleanly onto a flat face
   * instead of balancing on a corner or snapping like springy Weeble-wobble toys.
   */
  private applyRestingTippingTorque(p: DynamicProp, gnx: number, gny: number, gnz: number, dt: number): void {
    const angSpd = p.angVel.length();
    // Only settle props that are actually slowing down (never hijack fast tumbles/impacts!)
    if (angSpd > 3.2) return;
    const speedFade = 1 - THREE.MathUtils.clamp(angSpd / 3.2, 0, 1);

    this._pLocalY.set(0, 1, 0).applyQuaternion(p.quat);
    const upDot = this._pLocalY.x * gnx + this._pLocalY.y * gny + this._pLocalY.z * gnz;

    if (p.shape === 'box') {
      this._pLocalX.set(1, 0, 0).applyQuaternion(p.quat);
      this._pLocalZ.set(0, 0, 1).applyQuaternion(p.quat);
      const axes = [this._pLocalX, this._pLocalY, this._pLocalZ];
      let bestAxis = axes[1];
      let bestDot = -1;
      let bestSign = 1;
      for (let i = 0; i < 3; i++) {
        const d = axes[i].x * gnx + axes[i].y * gny + axes[i].z * gnz;
        if (Math.abs(d) > bestDot) {
          bestDot = Math.abs(d);
          bestAxis = axes[i];
          bestSign = d >= 0 ? 1 : -1;
        }
      }
      // If already nearly flush on a face, damp residual tilt smoothly to stop micro-wobble
      if (bestDot > 0.996) {
        p.angVel.multiplyScalar(Math.pow(0.05, dt));
        return;
      }
      this._pTargetUp.copy(bestAxis).multiplyScalar(bestSign);
      this._pTorque.set(
        this._pTargetUp.y * gnz - this._pTargetUp.z * gny,
        this._pTargetUp.z * gnx - this._pTargetUp.x * gnz,
        this._pTargetUp.x * gny - this._pTargetUp.y * gnx,
      );
      p.angVel.addScaledVector(this._pTorque, 9.5 * speedFade * dt);
      p.angVel.multiplyScalar(Math.pow(0.18, dt));
      return;
    }

    const absUp = Math.abs(upDot);
    const uprightThreshold = p.shape === 'cone' ? 0.65 : 0.72;
    if (absUp > uprightThreshold && (p.shape !== 'cone' || upDot > 0)) {
      const sign = p.shape === 'cone' ? 1 : upDot >= 0 ? 1 : -1;
      if (absUp > 0.995) {
        p.angVel.multiplyScalar(Math.pow(0.06, dt));
        return;
      }
      this._pTargetUp.copy(this._pLocalY).multiplyScalar(sign);
      this._pTorque.set(
        this._pTargetUp.y * gnz - this._pTargetUp.z * gny,
        this._pTargetUp.z * gnx - this._pTargetUp.x * gnz,
        this._pTargetUp.x * gny - this._pTargetUp.y * gnx,
      );
      p.angVel.addScaledVector(this._pTorque, 10.5 * speedFade * dt);
      p.angVel.multiplyScalar(Math.pow(0.2, dt));
    } else if (Math.abs(upDot) > 0.04) {
      // Gently let a tipped barrel/tire/cone lie flat without interfering with its rolling axis
      const perpX = this._pLocalY.x - gnx * upDot;
      const perpY = this._pLocalY.y - gny * upDot;
      const perpZ = this._pLocalY.z - gnz * upDot;
      const pLen = Math.hypot(perpX, perpY, perpZ);
      if (pLen > 0.05) {
        const tx = perpX / pLen;
        const ty = perpY / pLen;
        const tz = perpZ / pLen;
        this._pTorque.set(
          this._pLocalY.y * tz - this._pLocalY.z * ty,
          this._pLocalY.z * tx - this._pLocalY.x * tz,
          this._pLocalY.x * ty - this._pLocalY.y * tx,
        );
        p.angVel.addScaledVector(this._pTorque, 8.5 * speedFade * dt);
      }
    }
  }

  public resetProps(): void {
    this.activeProps.length = 0;
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      p.pos.copy(p.homePos);
      p.vel.set(0, 0, 0);
      p.prevVel.set(0, 0, 0);
      p.quat.copy(p.homeQuat);
      p.angVel.set(0, 0, 0);
      p.sleeping = true;
      p.sleepTimer = 0;
      p.activeIndex = -1;
      this.resetRagdoll(p);
      if (!p.ragdoll) {
        this.propPhysics.resetPropBody(p.id, p.homePos.x, p.homePos.y, p.homePos.z, p.homeQuat);
      }
      p.mesh.position.copy(p.pos);
      p.mesh.quaternion.copy(p.quat);
      p.mesh.updateMatrix();
      p.mesh.matrixAutoUpdate = false;
    }
  }

  public updateProps(dt: number): void {
    if (this.props.length === 0) return;

    const clampedDt = Math.min(0.05, dt);

    // 1. Step REAL 3D rigid-body physics (cannon-es: true inertia, corner tumbling, OBB stacking, rolling & cars!)
    this.propPhysics.step(clampedDt);

    // 2. Sync cannon-es transforms back onto every rigid prop & wake/sleep Three.js matrices cleanly
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.ragdoll) continue;
      p.prevVel.copy(p.vel);
      const awake = this.propPhysics.syncPropToThree(p.id, p.pos, p.quat, p.vel, p.angVel);
      if (awake) {
        if (p.sleeping) {
          p.sleeping = false;
          p.mesh.matrixAutoUpdate = true;
          p.activeIndex = this.activeProps.length;
          this.activeProps.push(p);
        }
        p.mesh.position.copy(p.pos);
        p.mesh.quaternion.copy(p.quat);
      } else if (!p.sleeping) {
        this.sleepProp(p);
      }
    }

    // 3. Step 15-node Verlet ragdoll dummies & collide them against exact oriented cannon-es prop bodies!
    const toSleep: DynamicProp[] = [];
    for (let i = 0; i < this.props.length; i++) {
      const d = this.props[i];
      if (!d.ragdoll || !d.ragdollData) continue;

      if (!d.sleeping) {
        const res = this.updateRagdoll(d, clampedDt);
        const balanced = d.ragdollData.activeBalance > 0.05;
        if (!balanced && res.supported && res.maxSpeed < 0.16 && d.ragdollData.grabNodeIdx < 0) {
          d.sleepTimer += clampedDt;
          if (d.sleepTimer >= 0.5) {
            toSleep.push(d);
          }
        } else {
          d.sleepTimer = 0;
        }
      }

      // Check exact oriented dynamic prop bodies against this ragdoll dummy
      for (let j = 0; j < this.props.length; j++) {
        const p = this.props[j];
        if (p === d || p.ragdoll) continue;
        const dx = p.pos.x - d.pos.x;
        const dz = p.pos.z - d.pos.z;
        const maxR = Math.max(p.halfX, p.halfZ, p.radius) + 1.35;
        if (dx > maxR || dx < -maxR || dz > maxR || dz < -maxR) continue;
        this.resolvePropRagdollCollision(p, d, clampedDt);
      }
    }

    for (let i = 0; i < toSleep.length; i++) {
      this.sleepProp(toSleep[i]);
    }
  }

  /**
   * Collides an exact oriented cannon-es rigid prop directly against a 15-node Verlet ragdoll dummy.
   */
  private resolvePropRagdollCollision(
    p: DynamicProp,
    dummy: DynamicProp,
    dt: number,
  ): void {
    const rd = dummy.ragdollData;
    const body = this.propPhysics.getPropBody(p.id);
    if (!rd || !body) return;
    const px = rd.px;
    const py = rd.py;
    const pz = rd.pz;
    const ox = rd.ox;
    const oy = rd.oy;
    const oz = rd.oz;
    const rad = rd.radius;
    const rdt = Math.max(0.008, rd.lastDt);
    let maxImpact = 0;
    const invMassP = 1 / Math.max(1, p.mass);
    const dummyNodeMass = Math.max(2, dummy.mass / RAGDOLL_NODE_COUNT);
    const massRatioDummy = p.mass / (p.mass + dummy.mass * 0.45);
    const nOut = this._pAxis;

    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const pen = this.propPhysics.resolveBodyVsRagdollPoint(
        body,
        p.kind,
        p.halfX,
        p.halfY,
        p.halfZ,
        p.radius,
        px[i],
        py[i],
        pz[i],
        rad[i],
        nOut,
      );
      if (pen <= 0) continue;

      const nx = nOut.x;
      const ny = nOut.y;
      const nz = nOut.z;

      px[i] += nx * pen * massRatioDummy;
      py[i] += ny * pen * massRatioDummy;
      pz[i] += nz * pen * massRatioDummy;

      const nvx = (px[i] - ox[i]) / rdt;
      const nvy = (py[i] - oy[i]) / rdt;
      const nvz = (pz[i] - oz[i]) / rdt;
      const rvx = nvx - body.velocity.x;
      const rvy = nvy - body.velocity.y;
      const rvz = nvz - body.velocity.z;
      const rvn = rvx * nx + rvy * ny + rvz * nz;

      if (rvn < 0) {
        const impSpeed = -rvn;
        if (impSpeed > maxImpact) maxImpact = impSpeed;
        const bounce = p.mass >= 400 ? 0.08 : 0.2;
        const outVx = nvx - (1 + bounce) * rvn * nx * massRatioDummy;
        const outVy = nvy - (1 + bounce) * rvn * ny * massRatioDummy;
        const outVz = nvz - (1 + bounce) * rvn * nz * massRatioDummy;
        ox[i] = px[i] - outVx * rdt;
        oy[i] = py[i] - outVy * rdt;
        oz[i] = pz[i] - outVz * rdt;

        const react = impSpeed * dummyNodeMass * invMassP * Math.min(1, dt * 35);
        if (react > 0.08) {
          body.wakeUp();
        }
        body.velocity.x -= nx * react;
        body.velocity.y -= ny * react;
        body.velocity.z -= nz * react;
      }
    }

    if (maxImpact > 0.35 || (p.mass >= 250 && maxImpact > 0.1)) {
      if (maxImpact > 1.8 || p.mass >= 400) {
        rd.activeBalance = 0;
      } else if (maxImpact > 0.7) {
        rd.activeBalance = Math.max(0, rd.activeBalance - maxImpact * 0.35);
      }
      this.wakeProp(dummy, false);
    }
  }

  private buildTerrain(textures: ProceduralTextureSet): void {
    const geo = new THREE.PlaneGeometry(420, 420, 88, 88);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.terrainHeightRaw(x, z);
      // Drop terrain very slightly under asphalt pad to prevent z-fighting
      pos.setY(i, h === 0 ? -0.06 : h - 0.06);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: textures.terrainMap,
      roughness: 0.96,
      metalness: 0.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  private buildTestPad(textures: ProceduralTextureSet): void {
    // Main asphalt proving ground pad
    const padGeo = new THREE.PlaneGeometry(156, 176);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshStandardMaterial({
      map: textures.asphaltMap,
      roughnessMap: textures.asphaltRoughness,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0;
    pad.receiveShadow = true;
    this.group.add(pad);
    this.disposables.push(padGeo, padMat);

    // Painted launch runway stripe leading straight to the crash wall (+Z direction)
    const laneMat = new THREE.MeshStandardMaterial({
      color: 0xe8eaed,
      roughness: 0.85,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const amberLineMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.78,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.disposables.push(laneMat, amberLineMat);

    const stripeGeo = new THREE.PlaneGeometry(0.28, 128);
    stripeGeo.rotateX(-Math.PI / 2);
    for (const sx of [-4.2, 4.2]) {
      const m = new THREE.Mesh(stripeGeo, amberLineMat);
      m.position.set(sx, 0.02, 10);
      m.receiveShadow = true;
      this.group.add(m);
    }
    this.disposables.push(stripeGeo);

    // Distance markers leading toward the crash wall at z = +56
    const markGeo = new THREE.PlaneGeometry(3.2, 0.35);
    markGeo.rotateX(-Math.PI / 2);
    for (let z = -30; z < 54; z += 8) {
      const m = new THREE.Mesh(markGeo, laneMat);
      m.position.set(0, 0.008, z);
      m.receiveShadow = true;
      this.group.add(m);
    }
    this.disposables.push(markGeo);

    // Slalom / drift circle painted on the west side
    const ringGeo = new THREE.RingGeometry(14.5, 14.9, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, laneMat);
    ring.position.set(-42, 0.02, 8);
    ring.receiveShadow = true;
    this.group.add(ring);
    this.disposables.push(ringGeo);

    // Concrete perimeter curbing around asphalt pad
    const curbMat = new THREE.MeshStandardMaterial({
      map: textures.concreteMap,
      roughness: 0.88,
      metalness: 0.05,
    });
    this.disposables.push(curbMat);
    const curbNS = new THREE.BoxGeometry(158, 0.34, 0.8);
    const curbEW = new THREE.BoxGeometry(0.8, 0.34, 176);
    for (const z of [-88.4, 88.4]) {
      const c = new THREE.Mesh(curbNS, curbMat);
      c.position.set(0, 0.14, z);
      c.receiveShadow = true;
      c.castShadow = false;
      this.group.add(c);
    }
    for (const x of [-78.4, 78.4]) {
      const c = new THREE.Mesh(curbEW, curbMat);
      c.position.set(x, 0.14, 0);
      c.receiveShadow = true;
      c.castShadow = false;
      this.group.add(c);
    }
    this.disposables.push(curbNS, curbEW);
  }

  private buildCrashWallAndBollards(textures: ProceduralTextureSet): void {
    const concreteMat = new THREE.MeshStandardMaterial({
      map: textures.concreteMap,
      roughness: 0.86,
      metalness: 0.04,
    });
    const wallFrontMat = new THREE.MeshStandardMaterial({
      map: textures.crashWallMap,
      roughness: 0.72,
      metalness: 0.06,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      map: textures.hazardStripeMap,
      roughness: 0.62,
      metalness: 0.25,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4149,
      roughness: 0.38,
      metalness: 0.84,
    });
    this.disposables.push(concreteMat, wallFrontMat, hazardMat, steelMat);

    // 1. Primary calibrated crash test wall straight ahead (+Z)
    const wallGeo = new THREE.BoxGeometry(16, 4.2, 2.2);
    const wallMats = [concreteMat, concreteMat, concreteMat, concreteMat, concreteMat, wallFrontMat];
    const wall = new THREE.Mesh(wallGeo, wallMats);
    wall.position.set(0, 2.1, 56);
    wall.castShadow = true;
    wall.receiveShadow = true;
    this.group.add(wall);
    this.disposables.push(wallGeo);

    this.solidBoxes.push({ id: 'crash_wall', cx: 0, cy: 2.1, cz: 56, hx: 8, hy: 2.1, hz: 1.1 });

    // Heavy buttress supports behind wall
    const butGeo = new THREE.BoxGeometry(1.4, 3.0, 2.8);
    for (const bx of [-6, 0, 6]) {
      const b = new THREE.Mesh(butGeo, concreteMat);
      b.position.set(bx, 1.5, 58.3);
      b.castShadow = true;
      b.receiveShadow = true;
      this.group.add(b);
    }
    this.disposables.push(butGeo);

    // Overhead steel speed-trap / crash-test gantry truss above the launch runway
    const gantryMat = new THREE.MeshStandardMaterial({ color: 0x2c323b, roughness: 0.42, metalness: 0.82 });
    const postGeo = new THREE.BoxGeometry(0.55, 7.6, 0.55);
    const beamGeo = new THREE.BoxGeometry(12.2, 0.72, 0.68);
    const camBoxGeo = new THREE.BoxGeometry(0.45, 0.32, 0.45);
    const gantryZ = 24;
    for (const gx of [-5.8, 5.8]) {
      const post = new THREE.Mesh(postGeo, gantryMat);
      post.position.set(gx, 3.8, gantryZ);
      post.castShadow = true;
      this.group.add(post);
      this.solidBoxes.push({ id: `gantry_${gx}`, cx: gx, cy: 3.8, cz: gantryZ, hx: 0.32, hy: 3.8, hz: 0.32 });
    }
    const gBeam = new THREE.Mesh(beamGeo, gantryMat);
    gBeam.position.set(0, 7.45, gantryZ);
    gBeam.castShadow = true;
    this.group.add(gBeam);
    const gStripeGeo = new THREE.BoxGeometry(11.6, 0.22, 0.72);
    const gStripe = new THREE.Mesh(gStripeGeo, hazardMat);
    gStripe.position.set(0, 7.15, gantryZ);
    this.group.add(gStripe);
    for (const cx of [-2.5, 2.5]) {
      const cam = new THREE.Mesh(camBoxGeo, steelMat);
      cam.position.set(cx, 6.85, gantryZ - 0.32);
      cam.rotation.x = 0.28;
      this.group.add(cam);
    }
    this.disposables.push(gantryMat, postGeo, beamGeo, gStripeGeo, camBoxGeo);

    // Tire stacks lining the flanks of the crash wall (instanced into 1 draw call)
    const tireGeo = new THREE.TorusGeometry(0.32, 0.14, 8, 16);
    tireGeo.rotateX(Math.PI / 2);
    const tireStackMat = new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.94, metalness: 0.04 });
    const tireXList = [-9.4, -10.3, 9.4, 10.3];
    const tireInstanced = new THREE.InstancedMesh(tireGeo, tireStackMat, tireXList.length * 4);
    tireInstanced.castShadow = true;
    tireInstanced.receiveShadow = true;
    const tireDummy = new THREE.Object3D();
    let tireIdx = 0;
    for (const tx of tireXList) {
      for (let ty = 0; ty < 4; ty++) {
        tireDummy.position.set(tx, 0.16 + ty * 0.27, 55.2);
        tireDummy.updateMatrix();
        tireInstanced.setMatrixAt(tireIdx++, tireDummy.matrix);
      }
    }
    tireInstanced.computeBoundingSphere();
    this.group.add(tireInstanced);
    this.disposables.push(tireGeo, tireStackMat);

    // Painted Cyrillic zone labels directly on asphalt
    const makeLabelPlane = (text: string, x: number, z: number, color = '#f59e0b') => {
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 128;
      const ctx = cv.getContext('2d')!;
      ctx.clearRect(0, 0, 512, 128);
      ctx.fillStyle = color;
      ctx.font = 'bold 64px "Oswald", "Manrope", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 66);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const pGeo = new THREE.PlaneGeometry(7.2, 1.8);
      pGeo.rotateX(-Math.PI / 2);
      const pMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const pm = new THREE.Mesh(pGeo, pMat);
      pm.position.set(x, 0.03, z);
      pm.rotation.y = Math.PI; // readable when driving along +Z
      this.group.add(pm);
      this.disposables.push(tex, pGeo, pMat);
    };
    makeLabelPlane('КРАШ-ТЕСТ', 0, -14, '#f59e0b');
    makeLabelPlane('СТОЛБЫ', -12, 10, '#e5e7eb');
    makeLabelPlane('КОЧКИ', 13.5, -24, '#f59e0b');
    makeLabelPlane('ТРАМПЛИН', 44, -32, '#f59e0b');
    makeLabelPlane('ДРИФТ', -42, -10, '#e5e7eb');

    // 2. Iconic BeamNG crash bollards (poles!) for crisp V-shaped crashes
    const bollardSpecs = [
      { x: -12, z: 36, r: 0.42, h: 3.4 },
      { x: -18, z: 44, r: 0.42, h: 3.4 },
      { x: 14, z: 34, r: 0.46, h: 3.6 },
      { x: 18, z: 48, r: 0.34, h: 3.2 },
      // Trio of slender poles in the west crash zone
      { x: -42, z: 8, r: 0.52, h: 4.0 },
      { x: -32, z: 36, r: 0.38, h: 3.4 },
      { x: -50, z: 36, r: 0.38, h: 3.4 },
    ];
    const baseGeo = new THREE.CylinderGeometry(0.65, 0.72, 0.16, 16);
    for (let i = 0; i < bollardSpecs.length; i++) {
      const bs = bollardSpecs[i];
      const cylGeo = new THREE.CylinderGeometry(bs.r, bs.r, bs.h, 20);
      const pole = new THREE.Mesh(cylGeo, i % 2 === 0 ? hazardMat : steelMat);
      pole.position.set(bs.x, bs.h / 2, bs.z);
      pole.castShadow = true;
      pole.receiveShadow = true;
      this.group.add(pole);

      const base = new THREE.Mesh(baseGeo, steelMat);
      base.position.set(bs.x, 0.08, bs.z);
      base.receiveShadow = true;
      this.group.add(base);

      this.solidCylinders.push({
        id: `bollard_${i}`,
        x: bs.x,
        z: bs.z,
        yMin: 0,
        yMax: bs.h,
        radius: bs.r,
      });
      this.disposables.push(cylGeo);
    }
    this.disposables.push(baseGeo);

    // 3. Offset rigid impact blocks (half-overlap crash barrier)
    const blkGeo = new THREE.BoxGeometry(3.2, 1.8, 1.8);
    const offsetBlocks = [
      { x: -24, z: 18 },
      { x: -24, z: 24 },
      { x: -16, z: -26 },
      { x: -26, z: -26 },
    ];
    for (let i = 0; i < offsetBlocks.length; i++) {
      const ob = offsetBlocks[i];
      const m = new THREE.Mesh(blkGeo, [hazardMat, hazardMat, concreteMat, concreteMat, hazardMat, hazardMat]);
      m.position.set(ob.x, 0.9, ob.z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      this.solidBoxes.push({ id: `block_${i}`, cx: ob.x, cy: 0.9, cz: ob.z, hx: 1.6, hy: 0.9, hz: 0.9 });
    }
    this.disposables.push(blkGeo);
  }

  private buildRampsAndPlatform(textures: ProceduralTextureSet): void {
    const concreteMat = new THREE.MeshStandardMaterial({
      map: textures.concreteMap,
      roughness: 0.84,
      metalness: 0.05,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      map: textures.hazardStripeMap,
      roughness: 0.65,
      metalness: 0.15,
    });
    this.disposables.push(concreteMat, edgeMat);

    // Helper: create smooth wedge ramp rising toward +Z with solid back & side wall collisions
    const addRamp = (
      id: string,
      cx: number,
      zStart: number,
      length: number,
      width: number,
      height: number,
      curved = false,
      blockBack = true,
    ) => {
      const zEnd = zStart + length;
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      const segs = curved ? 16 : 1;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const y = curved ? height * Math.pow(t, 1.55) : height * t;
        shape.lineTo(length * t, y);
      }
      shape.lineTo(length, 0);
      shape.closePath();

      const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
      // Shape is in XY (+X is along ramp length, +Y is up). Rotate so shape +X maps to world +Z.
      geo.rotateY(-Math.PI / 2);
      // After rotateY(-PI/2): (x,y,z) -> (-z, y, x). Depth goes 0..width -> -width..0 on X
      geo.translate(cx + width / 2, 0, zStart);
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, concreteMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(geo);

      // Visible hazard stripe plate on vertical back wall so players clearly see it's solid crash concrete
      if (blockBack) {
        const backPlateGeo = new THREE.BoxGeometry(width - 0.12, Math.min(height, 1.15), 0.12);
        const backPlate = new THREE.Mesh(backPlateGeo, edgeMat);
        backPlate.position.set(cx, Math.min(height * 0.5, 0.9), zEnd + 0.02);
        backPlate.receiveShadow = true;
        this.group.add(backPlate);
        this.disposables.push(backPlateGeo);
      }

      // Painted safety side rails on edges (follows curved or linear profile cleanly)
      const railSegs = curved ? 12 : 1;
      for (const side of [-1, 1]) {
        const rx = cx + side * (width / 2 - 0.14);
        for (let si = 0; si < railSegs; si++) {
          const t0 = si / railSegs;
          const t1 = (si + 1) / railSegs;
          const y0 = curved ? height * Math.pow(t0, 1.55) : height * t0;
          const y1 = curved ? height * Math.pow(t1, 1.55) : height * t1;
          const z0 = zStart + length * t0;
          const z1 = zStart + length * t1;
          const segLen = Math.hypot(z1 - z0, y1 - y0);
          const segGeo = new THREE.BoxGeometry(0.28, 0.22, segLen + 0.04);
          const rail = new THREE.Mesh(segGeo, edgeMat);
          rail.position.set(rx, (y0 + y1) * 0.5 + 0.1, (z0 + z1) * 0.5);
          rail.rotation.x = -Math.atan2(y1 - y0, z1 - z0);
          this.group.add(rail);
          this.disposables.push(segGeo);
        }
      }

      this.ramps.push({
        id,
        xMin: cx - width / 2,
        xMax: cx + width / 2,
        zMin: zStart,
        zMax: zEnd,
        axis: 'z',
        isSolidWedge: true,
        blockFront: false,
        blockBack,
        blockSides: true,
        heightAt: (_x: number, z: number) => {
          const t = THREE.MathUtils.clamp((z - zStart) / length, 0, 1);
          return curved ? height * Math.pow(t, 1.55) : height * t;
        },
        normalAt: (_x: number, z: number) => {
          const t = THREE.MathUtils.clamp((z - zStart) / length, 0.02, 1);
          const slope = curved ? (height * 1.55 * Math.pow(t, 0.55)) / length : height / length;
          const inv = 1 / Math.hypot(0, 1, slope);
          return [0, inv, -slope * inv];
        },
      });
    };

    // 1. Medium straight launch ramp (east lane)
    addRamp('ramp_med', 28, -28, 13, 6.4, 2.7, false, true);

    // 2. High curved mega jump ramp (far east lane)
    addRamp('ramp_mega', 44, -22, 22, 7.6, 5.8, true, true);

    // 3. Elevated drop platform with approach ramp (south-east side)
    addRamp('ramp_plat_up', 28, 12, 14, 7.2, 3.2, false, false);
    const platGeo = new THREE.BoxGeometry(7.2, 3.2, 14);
    const plat = new THREE.Mesh(platGeo, concreteMat);
    plat.position.set(28, 1.6, 33);
    plat.castShadow = true;
    plat.receiveShadow = true;
    this.group.add(plat);
    this.disposables.push(platGeo);
    this.ramps.push({
      id: 'ramp_plat',
      xMin: 28 - 3.6,
      xMax: 28 + 3.6,
      zMin: 26,
      zMax: 40,
      axis: 'z',
      isSolidWedge: true,
      blockFront: false,
      blockBack: false,
      blockSides: true,
      heightAt: () => 3.2,
      normalAt: () => [0, 1, 0],
    });
    // Landing ramp descending back down
    const zDownStart = 40;
    const downLen = 12;
    const downShape = new THREE.Shape();
    downShape.moveTo(0, 3.2);
    downShape.lineTo(downLen, 0);
    downShape.lineTo(0, 0);
    downShape.closePath();
    const downGeo = new THREE.ExtrudeGeometry(downShape, { depth: 7.2, bevelEnabled: false });
    downGeo.rotateY(-Math.PI / 2);
    downGeo.translate(28 + 3.6, 0, zDownStart);
    downGeo.computeVertexNormals();
    const downMesh = new THREE.Mesh(downGeo, concreteMat);
    downMesh.castShadow = true;
    downMesh.receiveShadow = true;
    this.group.add(downMesh);
    this.disposables.push(downGeo);
    this.ramps.push({
      id: 'ramp_plat_down',
      xMin: 28 - 3.6,
      xMax: 28 + 3.6,
      zMin: zDownStart,
      zMax: zDownStart + downLen,
      axis: 'z',
      isSolidWedge: true,
      blockFront: false,
      blockBack: false,
      blockSides: true,
      heightAt: (_x: number, z: number) => {
        const t = THREE.MathUtils.clamp((z - zDownStart) / downLen, 0, 1);
        return 3.2 * (1 - t);
      },
      normalAt: () => {
        const slope = -3.2 / downLen;
        const inv = 1 / Math.hypot(0, 1, slope);
        return [0, inv, -slope * inv];
      },
    });

    // 4. Small corkscrew / side-tilt stunt ramp (west-south lane)
    const tiltShape = new THREE.Shape();
    tiltShape.moveTo(0, 0);
    tiltShape.lineTo(10, 1.9);
    tiltShape.lineTo(10, 0);
    tiltShape.closePath();
    const tiltGeo = new THREE.ExtrudeGeometry(tiltShape, { depth: 3.4, bevelEnabled: false });
    tiltGeo.rotateY(-Math.PI / 2);
    tiltGeo.translate(-14 + 1.7, 0, 8);
    tiltGeo.computeVertexNormals();
    const tiltMesh = new THREE.Mesh(tiltGeo, edgeMat);
    tiltMesh.castShadow = true;
    tiltMesh.receiveShadow = true;
    this.group.add(tiltMesh);
    this.disposables.push(tiltGeo);
    this.ramps.push({
      id: 'ramp_tilt',
      xMin: -14 - 1.7,
      xMax: -14 + 1.7,
      zMin: 8,
      zMax: 18,
      axis: 'z',
      isSolidWedge: true,
      blockFront: false,
      blockBack: true,
      blockSides: true,
      heightAt: (_x: number, z: number) => THREE.MathUtils.clamp((z - 8) / 10, 0, 1) * 1.9,
      normalAt: () => {
        const slope = 1.9 / 10;
        const inv = 1 / Math.hypot(0, 1, slope);
        return [0, inv, -slope * inv];
      },
    });
  }

  private buildWashboard(textures: ProceduralTextureSet): void {
    const bumpMat = new THREE.MeshStandardMaterial({
      map: textures.hazardStripeMap,
      roughness: 0.7,
      metalness: 0.1,
    });
    this.disposables.push(bumpMat);

    // 7 rounded speed bumps along x = 14, z = -16..+14 to test suspension articulation!
    const bumpWidth = 6.2;
    const bumpLen = 1.5;
    const bumpH = 0.28;
    const cylGeo = new THREE.CylinderGeometry(bumpH, bumpH, bumpWidth, 16, 1, false, 0, Math.PI);
    cylGeo.rotateZ(Math.PI / 2);
    // flatten along z
    cylGeo.scale(1, 0.85, bumpLen / (bumpH * 2));

    for (let i = 0; i < 7; i++) {
      const bz = -18 + i * 4.2;
      const bx = 13.5;
      const m = new THREE.Mesh(cylGeo, bumpMat);
      m.position.set(bx, 0, bz);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);

      this.ramps.push({
        xMin: bx - bumpWidth / 2,
        xMax: bx + bumpWidth / 2,
        zMin: bz - bumpLen / 2,
        zMax: bz + bumpLen / 2,
        axis: 'z',
        heightAt: (_x: number, z: number) => {
          const u = (z - bz) / (bumpLen / 2);
          return Math.max(0, Math.cos(u * Math.PI * 0.5) * (bumpH * 0.85));
        },
        normalAt: (_x: number, z: number) => {
          const u = THREE.MathUtils.clamp((z - bz) / (bumpLen / 2), -1, 1);
          const slope = -Math.sin(u * Math.PI * 0.5) * (Math.PI / bumpLen) * (bumpH * 0.85);
          const inv = 1 / Math.hypot(0, 1, slope);
          return [0, inv, -slope * inv];
        },
      });
    }
    this.disposables.push(cylGeo);
  }

  private buildPerimeterFoliageAndRocks(textures: ProceduralTextureSet): void {
    // Instanced 4-tier alpine spruce trees around the proving ground hills
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.38, 3.4, 8);
    trunkGeo.translate(0, 1.65, 0);
    const foliageGeo = createSpruceCrownGeo(2.25, 7.2, 1.85);

    const trunkMat = new THREE.MeshStandardMaterial({ map: textures.barkMap, color: 0xffffff, roughness: 0.96, metalness: 0.0 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x3b5f3b, roughness: 0.88, metalness: 0.0 });

    const dummy = new THREE.Object3D();
    let seed = 888;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const treeCount = 120;
    const treeQuads: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; s: number; sy: number; col: THREE.Color }>> = [
      [], [], [], [],
    ];
    let idx = 0;
    for (let attempt = 0; attempt < 400 && idx < treeCount; attempt++) {
      const ang = rand() * Math.PI * 2;
      const rad = 98 + rand() * 88;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      if (Math.abs(x) < 88 && Math.abs(z) < 98) continue;
      const y = this.terrainHeightRaw(x, z) - 0.15;
      const s = 0.8 + rand() * 0.75;
      const q = (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0);
      treeQuads[q].push({
        x,
        y,
        z,
        rx: (rand() - 0.5) * 0.06,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.06,
        s,
        sy: s * (0.9 + rand() * 0.3),
        col: new THREE.Color().setHSL(0.26 + (rand() - 0.5) * 0.05, 0.28 + rand() * 0.12, 0.25 + rand() * 0.1),
      });
      idx++;
    }
    for (const bucket of treeQuads) {
      if (bucket.length === 0) continue;
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, bucket.length);
      const foliages = new THREE.InstancedMesh(foliageGeo, foliageMat, bucket.length);
      trunks.castShadow = false;
      foliages.castShadow = true;
      foliages.receiveShadow = true;
      for (let i = 0; i < bucket.length; i++) {
        const b = bucket[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx, b.ry, b.rz);
        dummy.scale.set(b.s, b.sy, b.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        foliages.setMatrixAt(i, dummy.matrix);
        foliages.setColorAt(i, b.col);
      }
      trunks.computeBoundingSphere();
      foliages.computeBoundingSphere();
      this.group.add(trunks, foliages);
    }

    // Instanced craggy granite boulders scattered along hillsides, chunked into 4 quadrants
    const rockGeo = createBoulderGeo(1.4, 13);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7b7870, roughness: 0.95, metalness: 0.04, flatShading: true });
    const rockQuads: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; s: number; col: THREE.Color }>> = [
      [], [], [], [],
    ];
    const rockCount = 64;
    for (let i = 0; i < rockCount; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = 92 + rand() * 82;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const y = this.terrainHeightRaw(x, z) + 0.1;
      const s = 0.7 + rand() * 2.1;
      const q = (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0);
      rockQuads[q].push({
        x,
        y,
        z,
        rx: rand() * 3,
        ry: rand() * 3,
        rz: rand() * 3,
        s,
        col: new THREE.Color().setHSL(0.08, 0.06, 0.44 + rand() * 0.18),
      });
    }
    for (const bucket of rockQuads) {
      if (bucket.length === 0) continue;
      const rocks = new THREE.InstancedMesh(rockGeo, rockMat, bucket.length);
      rocks.castShadow = false;
      rocks.receiveShadow = true;
      for (let i = 0; i < bucket.length; i++) {
        const b = bucket[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx, b.ry, b.rz);
        dummy.scale.set(b.s * 1.2, b.s * 0.75, b.s);
        dummy.updateMatrix();
        rocks.setMatrixAt(i, dummy.matrix);
        rocks.setColorAt(i, b.col);
      }
      rocks.computeBoundingSphere();
      this.group.add(rocks);
    }

    this.disposables.push(trunkGeo, foliageGeo, trunkMat, foliageMat, rockGeo, rockMat);
  }

  private buildDynamicProps(textures: ProceduralTextureSet): void {
    // Multi-part shared geometries & materials for crisp, realistic crash props
    const coneGeo = new THREE.CylinderGeometry(0.045, 0.21, 0.56, 16);
    const coneBaseGeo = new THREE.BoxGeometry(0.46, 0.06, 0.46);
    const coneBandLowGeo = new THREE.CylinderGeometry(0.145, 0.165, 0.095, 16, 1, true);
    const coneBandHighGeo = new THREE.CylinderGeometry(0.095, 0.115, 0.085, 16, 1, true);

    const tireGeo = createTireLatheGeo(0.38, 0.20, 0.27, 26);
    const tireRimGeo = new THREE.CylinderGeometry(0.205, 0.205, 0.17, 20);

    const barrelGeo = createBarrelDrumGeo(0.31, 0.92, 20);
    const barrelBungGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.03, 10);

    const crateGeo = new THREE.BoxGeometry(0.91, 0.91, 0.91);
    const crateEdgeXGeo = new THREE.BoxGeometry(0.95, 0.075, 0.035);
    const crateEdgeYGeo = new THREE.BoxGeometry(0.075, 0.95, 0.035);
    const crateBraceGeo = new THREE.BoxGeometry(1.18, 0.065, 0.03);

    const barrierGeo = createJerseyBarrierGeo(1.76, 0.84, 0.56);
    const barrierStripeGeo = new THREE.BoxGeometry(1.78, 0.16, 0.245);

    const concreteGeo = new THREE.BoxGeometry(1.06, 1.02, 1.06);
    const concreteRebarGeo = new THREE.TorusGeometry(0.075, 0.015, 6, 14, Math.PI);
    const concreteSlotGeo = new THREE.BoxGeometry(0.22, 0.11, 1.09);

    const steelGeo = new THREE.BoxGeometry(1.08, 1.08, 1.08);
    const steelGussetGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const steelLiftGeo = new THREE.TorusGeometry(0.09, 0.022, 8, 16);

    // Crash-test dummy reusable part geometries
    const dummyHeadGeo = new THREE.SphereGeometry(0.112, 16, 12);
    const dummyNeckGeo = new THREE.CylinderGeometry(0.055, 0.06, 0.1, 10);
    const dummyTorsoGeo = new THREE.BoxGeometry(0.32, 0.44, 0.21);
    const dummyPelvisGeo = new THREE.BoxGeometry(0.28, 0.15, 0.19);
    const dummyLimbGeo = new THREE.CylinderGeometry(0.058, 0.052, 0.36, 12);
    const dummyJointGeo = new THREE.SphereGeometry(0.058, 12, 8);
    const dummyFootGeo = new THREE.BoxGeometry(0.105, 0.10, 0.22);
    const dummyMarkerGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.018, 16);
    const dummyStrapGeo = new THREE.BoxGeometry(0.036, 0.43, 0.018);
    const dummyVisorGeo = new THREE.BoxGeometry(0.16, 0.045, 0.075);

    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.44, metalness: 0.04 });
    const coneReflectMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.18, metalness: 0.35, emissive: 0x334155, emissiveIntensity: 0.3 });
    const rubberBaseMat = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.94, metalness: 0.02 });
    const tireMat = new THREE.MeshStandardMaterial({ map: textures.tireTreadMap, color: 0x2a2e34, roughness: 0.92, metalness: 0.04 });
    const tireBeadMat = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.85, metalness: 0.15 });
    const barrelMatRed = new THREE.MeshStandardMaterial({ map: textures.barrelSideMap, color: 0xffffff, roughness: 0.44, metalness: 0.45 });
    const barrelMatAmber = new THREE.MeshStandardMaterial({ map: textures.barrelSideMap, color: 0xf59e0b, roughness: 0.44, metalness: 0.42 });
    const brassBungMat = new THREE.MeshStandardMaterial({ color: 0xd4a64a, roughness: 0.3, metalness: 0.88 });
    const crateMat = new THREE.MeshStandardMaterial({ map: textures.woodCrateMap, color: 0xffffff, roughness: 0.86, metalness: 0.0 });
    const crateFrameMat = new THREE.MeshStandardMaterial({ color: 0x7b5835, roughness: 0.88, metalness: 0.0 });
    const barrierMat = new THREE.MeshStandardMaterial({ map: textures.concreteMap, color: 0xd1d5db, roughness: 0.92, metalness: 0.02 });
    const barrierStripeMat = new THREE.MeshStandardMaterial({ map: textures.hazardStripeMap, color: 0xffffff, roughness: 0.52, metalness: 0.06 });
    const concreteMat = new THREE.MeshStandardMaterial({ map: textures.concreteMap, color: 0xb6bbc0, roughness: 0.95, metalness: 0.02 });
    const concreteSlotMat = new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.96, metalness: 0.05 });
    const steelMat = new THREE.MeshStandardMaterial({ map: textures.steelPlateMap, color: 0xffffff, roughness: 0.32, metalness: 0.82 });
    const steelAccentMat = new THREE.MeshStandardMaterial({ color: 0x1f252c, roughness: 0.36, metalness: 0.88 });
    const dummyYellowMat = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.46, metalness: 0.08 });
    const dummyDarkMat = new THREE.MeshStandardMaterial({ color: 0x1b2129, roughness: 0.68, metalness: 0.25 });
    const dummyChestBandMat = new THREE.MeshStandardMaterial({ map: textures.hazardStripeMap, color: 0xffffff, roughness: 0.5, metalness: 0.05 });
    const dummyTargetMat = new THREE.MeshStandardMaterial({ map: textures.dummyTargetMap, color: 0xffffff, roughness: 0.38, metalness: 0.1 });

    this.propAssets = {
      coneGeo,
      coneBaseGeo,
      coneBandLowGeo,
      coneBandHighGeo,
      tireGeo,
      tireRimGeo,
      barrelGeo,
      barrelBungGeo,
      crateGeo,
      crateEdgeXGeo,
      crateEdgeYGeo,
      crateBraceGeo,
      barrierGeo,
      barrierStripeGeo,
      concreteGeo,
      concreteRebarGeo,
      concreteSlotGeo,
      steelGeo,
      steelGussetGeo,
      steelLiftGeo,
      dummyHeadGeo,
      dummyNeckGeo,
      dummyTorsoGeo,
      dummyPelvisGeo,
      dummyLimbGeo,
      dummyJointGeo,
      dummyFootGeo,
      dummyMarkerGeo,
      dummyStrapGeo,
      dummyVisorGeo,
      coneMat,
      coneReflectMat,
      rubberBaseMat,
      tireMat,
      tireBeadMat,
      barrelMatRed,
      barrelMatAmber,
      brassBungMat,
      crateMat,
      crateFrameMat,
      barrierMat,
      barrierStripeMat,
      concreteMat,
      concreteSlotMat,
      steelMat,
      steelAccentMat,
      dummyYellowMat,
      dummyDarkMat,
      dummyChestBandMat,
      dummyTargetMat,
    };

    this.disposables.push(
      coneGeo, coneBaseGeo, coneBandLowGeo, coneBandHighGeo,
      tireGeo, tireRimGeo,
      barrelGeo, barrelBungGeo,
      crateGeo, crateEdgeXGeo, crateEdgeYGeo, crateBraceGeo,
      barrierGeo, barrierStripeGeo,
      concreteGeo, concreteRebarGeo, concreteSlotGeo,
      steelGeo, steelGussetGeo, steelLiftGeo,
      dummyHeadGeo, dummyNeckGeo, dummyTorsoGeo, dummyPelvisGeo,
      dummyLimbGeo, dummyJointGeo, dummyFootGeo, dummyMarkerGeo,
      dummyStrapGeo, dummyVisorGeo,
      coneMat, coneReflectMat, rubberBaseMat,
      tireMat, tireBeadMat,
      barrelMatRed, barrelMatAmber, brassBungMat,
      crateMat, crateFrameMat,
      barrierMat, barrierStripeMat,
      concreteMat, concreteSlotMat,
      steelMat, steelAccentMat,
      dummyYellowMat, dummyDarkMat, dummyChestBandMat, dummyTargetMat,
    );
  }

  public dispose(): void {
    this.propPhysics.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
