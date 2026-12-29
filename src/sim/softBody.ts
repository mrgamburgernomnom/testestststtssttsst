import * as THREE from 'three';
import { DamageZones, VehicleSpec } from './types';

export interface LatticeNode {
  ix: number; // 0..6 (right -X .. left +X)
  iy: number; // 0..3 (sill, mid-panel, belt/hood, roof)
  iz: number; // 0..12 (rear -Z .. front +Z)
  rest: THREE.Vector3; // undeformed local rest coordinate
  pos: THREE.Vector3; // live deformed local coordinate (relative to extracted chassis frame)
  zone:
    | 'frontLeft'
    | 'frontCenter'
    | 'frontRight'
    | 'sideLeft'
    | 'sideRight'
    | 'roof'
    | 'rearLeft'
    | 'rearCenter'
    | 'rearRight';
  stiffness: number;
  enabled: boolean;
  strain: number;
}

export interface LatticeBeam {
  a: number;
  b: number;
  restLen: number;
  strain: number;
  broken: boolean;
}

export interface VertexSkinBinding {
  k: number;
  indices: Int16Array;
  weights: Float32Array;
}

export interface SoftBodyCollisionHit {
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  surfaceName: string;
}

export interface SoftBodyCylinderObstacle {
  x: number;
  z: number;
  yMin: number;
  yMax: number;
  radius: number;
}

export interface SoftBodyBoxObstacle {
  id: string;
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
}

export interface SoftBodyVehicleObstacle {
  index: number;
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  iqx: number;
  iqy: number;
  iqz: number;
  iqw: number;
  vx: number;
  vy: number;
  vz: number;
  avx: number;
  avy: number;
  avz: number;
  mass: number;
  hw: number;
  hl: number;
  botY: number;
  hoodHeight: number;
  trunkHeight: number;
  cabinHeight: number;
  cabinStartZ: number;
  cabinEndZ: number;
}

export interface SoftBodyStepStats {
  maxImpactSpeed: number;
  impactX: number;
  impactY: number;
  impactZ: number;
  impactNx: number;
  impactNy: number;
  impactNz: number;
  contactCount: number;
  roofContactCount: number;
  newYieldWork: number;
  brokenThisStep: number;
  isRigidWallHit: boolean;
  hitCarIndex: number;
}

const NX = 7;
const NY = 4;
const NZ = 13;

// Scratch vectors for zero-allocation shape matching & node queries
const _qInv = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _rMat = new THREE.Matrix3();
const _m4 = new THREE.Matrix4();
const _qStep = new THREE.Quaternion();

/**
 * Real-Time Dynamic BeamNG-Style XPBD Soft-Body Physics Lattice.
 *
 * Every node in the 7x4x13 grid (364 nodes) is a true physical mass particle in
 * world space with velocity, gravity, world collisions, and Coulomb friction.
 * Thousands of typed-array beams enforce structural rigidity, symmetric X-shear
 * bracing, Rayleigh damping (zero jelly wobble!), permanent plastic yielding,
 * and beam rupture at extreme strain.
 */
export class SoftBodyLattice {
  public readonly nodes: LatticeNode[] = [];
  public readonly beams: LatticeBeam[] = [];
  public readonly spec: VehicleSpec;

  // Flat Structure-of-Arrays (SoA) node buffers for zero-GC 240Hz XPBD simulation
  public readonly nodeCount: number;
  public readonly restX: Float32Array;
  public readonly restY: Float32Array;
  public readonly restZ: Float32Array;
  public readonly wx: Float32Array;
  public readonly wy: Float32Array;
  public readonly wz: Float32Array;
  public readonly prevWx: Float32Array;
  public readonly prevWy: Float32Array;
  public readonly prevWz: Float32Array;
  public readonly vx: Float32Array;
  public readonly vy: Float32Array;
  public readonly vz: Float32Array;
  public readonly fx: Float32Array;
  public readonly fy: Float32Array;
  public readonly fz: Float32Array;
  public readonly mass: Float32Array;
  public readonly invMass: Float32Array;
  public readonly nodeStiff: Float32Array;
  public readonly nodeIz: Uint8Array;
  public readonly nodeIy: Uint8Array;
  public readonly nodeCore: Uint8Array; // 1 = part of passenger safety-cell frame fit
  public readonly nodeStrain: Float32Array;

  // Flat SoA beam buffers
  public readonly beamCount: number;
  public readonly beamA: Int32Array;
  public readonly beamB: Int32Array;
  public readonly beamInitLen: Float32Array;
  public readonly beamRestLen: Float32Array;
  public readonly beamCompliance: Float32Array;
  public readonly beamYield: Float32Array;
  public readonly beamBreak: Float32Array;
  public readonly beamStrain: Float32Array;
  public readonly beamBroken: Uint8Array;

  // Weighted wheel suspension mount clusters (nearest nodes for each wheel corner)
  public readonly wheelClusters: Array<{
    indices: Int32Array;
    weights: Float32Array;
    restMountY: number;
  }> = [];
  // Front fifth-wheel kingpin node cluster (used when spec.isTrailer)
  public readonly kingpinCluster: {
    indices: Int32Array;
    weights: Float32Array;
    restMountY: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
  } | null = null;
  // Core centroid offset in local rest space
  private readonly coreRestCx: number;
  private readonly coreRestCy: number;
  private readonly coreRestCz: number;
  private readonly coreTotalMass: number;
  // Last extracted frame state (persists smooth quaternion across frames)
  public readonly framePos = new THREE.Vector3();
  public readonly frameQuat = new THREE.Quaternion();
  public readonly frameVel = new THREE.Vector3();
  public readonly frameAngVel = new THREE.Vector3();

  // Secondary damage telemetry & visual triggers
  public engineDamage = 0;
  public roofCollapse = 0;
  public hoodPop = 0;
  public hoodDetached = false;
  public bumperDetachFront = false;
  public bumperDetachRear = false;
  public windshieldCrack = 0;
  public headlightsBroken = [false, false];
  public taillightsBroken = [false, false];
  public wheelsDetached: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  public wheelBend: [number, number, number, number] = [0, 0, 0, 0];
  public wheelToe: [number, number, number, number] = [0, 0, 0, 0];
  public wheelMountCamber: [number, number, number, number] = [0, 0, 0, 0];
  public doorsDetached: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  public doorLooseness: [number, number, number, number] = [0, 0, 0, 0];
  public readonly hasRearDoors: boolean;
  public wheelOffset: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  public visualDirty = true;
  public maxVisualDelta = 1;
  private lastSyncedLocal: Float32Array;

  // X-Ray wireframe visualization
  public readonly skeletonGroup = new THREE.Group();
  private beamLine: THREE.LineSegments;
  private beamPositions: Float32Array;
  private beamColors: Float32Array;
  private nodePoints: THREE.Points;
  private nodePositions: Float32Array;
  private nodeColors: Float32Array;
  private readonly _col = new THREE.Color();

  constructor(spec: VehicleSpec) {
    this.spec = spec;
    this.hasRearDoors =
      !spec.isCoupe &&
      !spec.isHypercar &&
      !spec.isClassic1934 &&
      !spec.isPickup &&
      !spec.isSuv &&
      !spec.isVan &&
      !spec.isTruck &&
      !spec.isTrailer;
    const hw = spec.width * 0.5;
    const hl = spec.length * 0.5;

    // 13 lengthwise slices densely packed along crumple zones (or uniform 0.62 m grid for full-length trailers)
    const zSlices = spec.isTrailer
      ? [
          -hl,
          -hl * 0.833,
          -hl * 0.667,
          -hl * 0.5,
          -hl * 0.333,
          -hl * 0.167,
          0,
          hl * 0.167,
          hl * 0.333,
          hl * 0.5,
          hl * 0.667,
          hl * 0.833,
          hl,
        ]
      : [
          -hl,
          -hl * 0.88,
          -hl * 0.74,
          -hl * 0.58,
          spec.cabinStartZ,
          THREE.MathUtils.lerp(spec.cabinStartZ, spec.roofStartZ, 0.5),
          (spec.roofStartZ + spec.roofEndZ) * 0.5,
          spec.roofEndZ,
          spec.cabinEndZ,
          THREE.MathUtils.lerp(spec.cabinEndZ, hl, 0.32),
          THREE.MathUtils.lerp(spec.cabinEndZ, hl, 0.62),
          THREE.MathUtils.lerp(spec.cabinEndZ, hl, 0.84),
          hl,
        ];
    const xSlices = [-hw, -hw * 0.68, -hw * 0.34, 0, hw * 0.34, hw * 0.68, hw];
    const sillY = spec.isTrailer
      ? -0.32
      : spec.isClassic1934
        ? -0.06
        : spec.isCoupe || spec.isHypercar
          ? -0.2
          : spec.isPickup || spec.isTruck
            ? -0.02
            : -0.11;

    for (let iz = 0; iz < NZ; iz++) {
      const z = zSlices[iz];
      const inCabin = spec.isTrailer || (z >= spec.cabinStartZ - 0.1 && z <= spec.cabinEndZ + 0.1);
      const inRoof = spec.isTrailer || (z >= spec.roofStartZ - 0.16 && z <= spec.roofEndZ + 0.16);

      let topDeckY = spec.beltHeight;
      if (!spec.isTrailer) {
        if (z > spec.cabinEndZ) {
          const t = THREE.MathUtils.clamp((z - spec.cabinEndZ) / Math.max(0.2, hl - spec.cabinEndZ), 0, 1);
          topDeckY = THREE.MathUtils.lerp(spec.beltHeight, spec.hoodHeight, Math.pow(t, 0.85));
        } else if (!spec.isPickup && z < spec.cabinStartZ) {
          const rawT = THREE.MathUtils.clamp((spec.cabinStartZ - z) / Math.max(0.2, hl + spec.cabinStartZ), 0, 1);
          const t = spec.isTruck ? Math.min(1, rawT * 3.5) : rawT;
          topDeckY = THREE.MathUtils.lerp(spec.beltHeight + 0.02, spec.trunkHeight, t);
        }
      }

      for (let iy = 0; iy < NY; iy++) {
        for (let ix = 0; ix < NX; ix++) {
          let x = xSlices[ix];
          let y = sillY;

          if (spec.isTrailer) {
            if (iy === 1) y = THREE.MathUtils.lerp(sillY, spec.cabinHeight, 0.34);
            else if (iy === 2) y = THREE.MathUtils.lerp(sillY, spec.cabinHeight, 0.68);
            else if (iy === 3) y = spec.cabinHeight;
          } else if (iy === 1) {
            y = THREE.MathUtils.lerp(sillY, topDeckY, 0.52);
          } else if (iy === 2) {
            y = topDeckY;
          } else if (iy === 3) {
            if (inRoof) {
              y = spec.cabinHeight;
              x *= 0.76;
            } else if (inCabin) {
              y = THREE.MathUtils.lerp(topDeckY, spec.cabinHeight, 0.56);
              x *= 0.84;
            } else {
              y = topDeckY + 0.02;
              x *= 0.92;
            }
          }

          const rest = new THREE.Vector3(x, y, z);

          let zone: LatticeNode['zone'];
          if (iz >= 9) {
            zone = ix >= 5 ? 'frontLeft' : ix <= 1 ? 'frontRight' : 'frontCenter';
          } else if (iz <= 3) {
            zone = ix >= 5 ? 'rearLeft' : ix <= 1 ? 'rearRight' : 'rearCenter';
          } else if (iy === 3 && inCabin) {
            zone = 'roof';
          } else {
            zone = ix >= 5 ? 'sideLeft' : ix <= 1 ? 'sideRight' : 'roof';
          }

          // Progressive unibody stiffness (or van box stiffness for trailer)
          let stiffness = 1.0;
          if (spec.isTrailer) {
            if (iy === 0) stiffness = iz >= 3 && iz <= 9 ? 1.45 : 1.05;
            else if (iz === 0 || iz === 12) stiffness = 0.72;
            else if (ix === 0 || ix === 6) stiffness = 0.82;
            else stiffness = 1.05;
          } else {
            if (iz === 12) stiffness = 0.48;
            else if (iz === 11) stiffness = 0.62;
            else if (iz === 10) stiffness = 0.78;
            else if (iz === 9) stiffness = 0.96;
            else if (iz === 0) stiffness = 0.56;
            else if (iz === 1) stiffness = 0.72;
            else if (iz === 2) stiffness = 0.88;
            else if (inCabin && iy <= 2) stiffness = 1.65;
            else if (inCabin && iy === 3) stiffness = 1.25;
          }

          this.nodes.push({
            ix,
            iy,
            iz,
            rest,
            pos: rest.clone(),
            zone,
            stiffness,
            enabled: true,
            strain: 0,
          });
        }
      }
    }

    this.nodeCount = this.nodes.length;
    this.restX = new Float32Array(this.nodeCount);
    this.restY = new Float32Array(this.nodeCount);
    this.restZ = new Float32Array(this.nodeCount);
    this.wx = new Float32Array(this.nodeCount);
    this.wy = new Float32Array(this.nodeCount);
    this.wz = new Float32Array(this.nodeCount);
    this.prevWx = new Float32Array(this.nodeCount);
    this.prevWy = new Float32Array(this.nodeCount);
    this.prevWz = new Float32Array(this.nodeCount);
    this.vx = new Float32Array(this.nodeCount);
    this.vy = new Float32Array(this.nodeCount);
    this.vz = new Float32Array(this.nodeCount);
    this.fx = new Float32Array(this.nodeCount);
    this.fy = new Float32Array(this.nodeCount);
    this.fz = new Float32Array(this.nodeCount);
    this.mass = new Float32Array(this.nodeCount);
    this.invMass = new Float32Array(this.nodeCount);
    this.nodeStiff = new Float32Array(this.nodeCount);
    this.nodeIz = new Uint8Array(this.nodeCount);
    this.nodeIy = new Uint8Array(this.nodeCount);
    this.nodeCore = new Uint8Array(this.nodeCount);
    this.nodeStrain = new Float32Array(this.nodeCount);
    this.lastSyncedLocal = new Float32Array(this.nodeCount * 3);

    // Distribute realistic automotive mass (lower center of mass + heavier engine bay / trailer bogie & floor rails)
    let rawMassSum = 0;
    const rawMass = new Float32Array(this.nodeCount);
    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      let w = 1.0;
      if (spec.isTrailer) {
        if (n.iy === 0) w = 2.8;
        else if (n.iy === 1) w = 1.35;
        else if (n.iy === 2) w = 1.0;
        else w = 0.55;
        if (n.iz <= 3 && n.iy === 0) w *= 1.45; // rear tandem bogie weight
        if (n.iz >= 10 && n.iy === 0) w *= 1.25; // front kingpin apron & reefer
      } else {
        if (n.iy === 0) w = 2.6; // heavy floorpan / frame rails (low CG!)
        else if (n.iy === 1) w = 1.5;
        else if (n.iy === 2) w = 1.05;
        else w = 0.52; // lighter roof / upper panels

        // Engine mass concentration (rear-mounted on Porsche 930, mid-rear on Hypercar, front on Muscle & all others)
        const isRearEngine = Boolean(spec.isHypercar || (spec.isCoupe && !spec.isMuscle));
        const isEngineZ = spec.isHypercar
          ? n.iz >= 2 && n.iz <= 4
          : isRearEngine
            ? n.iz <= 3
            : n.iz >= 9 && n.iz <= 11;
        if (isEngineZ && n.ix >= 2 && n.ix <= 4 && n.iy <= 1) {
          w *= 2.4;
        }
        // Subtle extra weight in middle cabin floor for seats/fuel/drivetrain
        if (n.iz >= 4 && n.iz <= 8 && n.iy === 0) {
          w *= 1.3;
        }
      }
      rawMass[i] = w;
      rawMassSum += w;
    }

    let coreCx = 0;
    let coreCy = 0;
    let coreCz = 0;
    let coreM = 0;

    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      const m = (rawMass[i] / rawMassSum) * spec.mass;
      this.restX[i] = n.rest.x;
      this.restY[i] = n.rest.y;
      this.restZ[i] = n.rest.z;
      this.wx[i] = n.rest.x;
      this.wy[i] = n.rest.y;
      this.wz[i] = n.rest.z;
      this.prevWx[i] = n.rest.x;
      this.prevWy[i] = n.rest.y;
      this.prevWz[i] = n.rest.z;
      this.mass[i] = m;
      this.invMass[i] = 1 / m;
      this.nodeStiff[i] = n.stiffness;
      this.nodeIz[i] = n.iz;
      this.nodeIy[i] = n.iy;

      // Core safety-cell frame reference: middle cabin floor & beltline (or mid-rear floor for trailer)
      const isCore = spec.isTrailer
        ? n.iz >= 3 && n.iz <= 9 && n.iy <= 1
        : n.iz >= 4 && n.iz <= 8 && n.iy <= 1;
      this.nodeCore[i] = isCore ? 1 : 0;
      if (isCore) {
        coreCx += n.rest.x * m;
        coreCy += n.rest.y * m;
        coreCz += n.rest.z * m;
        coreM += m;
      }
    }
    this.coreTotalMass = coreM || 1;
    this.coreRestCx = coreCx / this.coreTotalMass;
    this.coreRestCy = coreCy / this.coreTotalMass;
    this.coreRestCz = coreCz / this.coreTotalMass;

    // Build symmetric 3D X-braced beam network for true isotropic stiffness & torsional rigidity!
    const idx = (ix: number, iy: number, iz: number) => iz * (NX * NY) + iy * NX + ix;
    const beamSet = new Set<number>();
    const addBeam = (a: number, b: number) => {
      if (a === b) return;
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = lo * 1024 + hi;
      if (beamSet.has(key)) return;
      beamSet.add(key);
      const na = this.nodes[lo];
      const nb = this.nodes[hi];
      this.beams.push({
        a: lo,
        b: hi,
        restLen: na.rest.distanceTo(nb.rest),
        strain: 0,
        broken: false,
      });
    };

    for (let iz = 0; iz < NZ; iz++) {
      for (let iy = 0; iy < NY; iy++) {
        for (let ix = 0; ix < NX; ix++) {
          const cur = idx(ix, iy, iz);
          // Primary structural axes
          if (ix < NX - 1) addBeam(cur, idx(ix + 1, iy, iz));
          if (iy < NY - 1) addBeam(cur, idx(ix, iy + 1, iz));
          if (iz < NZ - 1) addBeam(cur, idx(ix, iy, iz + 1));
          // Symmetric X-shear diagonals (prevents directional skew/twist bias!)
          if (ix < NX - 1 && iz < NZ - 1) {
            addBeam(cur, idx(ix + 1, iy, iz + 1));
            addBeam(idx(ix + 1, iy, iz), idx(ix, iy, iz + 1));
          }
          if (ix < NX - 1 && iy < NY - 1) {
            addBeam(cur, idx(ix + 1, iy + 1, iz));
            addBeam(idx(ix + 1, iy, iz), idx(ix, iy + 1, iz));
          }
          if (iy < NY - 1 && iz < NZ - 1) {
            addBeam(cur, idx(ix, iy + 1, iz + 1));
            addBeam(idx(ix, iy + 1, iz), idx(ix, iy, iz + 1));
          }
          // Skip-1 bending bracing along chassis floor rails (iy=0) so car stays stiff like steel, never rubber!
          if (iy === 0 && iz < NZ - 2 && (ix === 0 || ix === 2 || ix === 4 || ix === 6)) {
            addBeam(cur, idx(ix, iy, iz + 2));
          }
          // Upper roof edge longitudinal beams for box-van trailers so walls resist sag while bending smoothly
          if (spec.isTrailer && iy === 3 && iz < NZ - 2 && (ix === 0 || ix === 6)) {
            addBeam(cur, idx(ix, iy, iz + 2));
          }
        }
      }
    }

    // Extra internal cross-bracing inside each core cabin cell (3D space diagonal)
    for (let iz = 3; iz < NZ - 4; iz++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let ix = 1; ix < NX - 2; ix++) {
          addBeam(idx(ix, iy, iz), idx(ix + 1, iy + 1, iz + 1));
          addBeam(idx(ix + 1, iy, iz), idx(ix, iy + 1, iz + 1));
        }
      }
    }

    // Convert beams into fast flat SoA typed arrays with tuned XPBD compliance & plasticity
    this.beamCount = this.beams.length;
    this.beamA = new Int32Array(this.beamCount);
    this.beamB = new Int32Array(this.beamCount);
    this.beamInitLen = new Float32Array(this.beamCount);
    this.beamRestLen = new Float32Array(this.beamCount);
    this.beamCompliance = new Float32Array(this.beamCount);
    this.beamYield = new Float32Array(this.beamCount);
    this.beamBreak = new Float32Array(this.beamCount);
    this.beamStrain = new Float32Array(this.beamCount);
    this.beamBroken = new Uint8Array(this.beamCount);

    const softness = spec.softness;
    for (let i = 0; i < this.beamCount; i++) {
      const b = this.beams[i];
      const na = this.nodes[b.a];
      const nb = this.nodes[b.b];
      this.beamA[i] = b.a;
      this.beamB[i] = b.b;
      this.beamInitLen[i] = b.restLen;
      this.beamRestLen[i] = b.restLen;

      const avgStiff = 0.5 * (na.stiffness + nb.stiffness);
      const isChassisFloor = na.iy === 0 && nb.iy === 0;
      const isCoreBeam = this.nodeCore[b.a] === 1 && this.nodeCore[b.b] === 1;
      const isOuterSide =
        (na.ix === 0 || na.ix === 6 || nb.ix === 0 || nb.ix === 6) && (na.iy >= 1 || nb.iy >= 1);
      const isFrontCrush = na.iz >= 9 || nb.iz >= 9;
      const isRearCrush = na.iz <= 3 || nb.iz <= 3;

      let compliance = 1.2e-6 / Math.max(0.45, avgStiff);
      let yieldStrain = 0.085;
      let breakStrain = 0.72;

      if (spec.isTrailer) {
        if (isChassisFloor) {
          compliance *= 0.55;
          yieldStrain = 0.042;
          breakStrain = 0.96;
        } else if (isCoreBeam && !isOuterSide) {
          compliance *= 0.52;
          yieldStrain = 0.055;
          breakStrain = 1.05;
        } else if (isFrontCrush || isRearCrush) {
          compliance *= 1.45 * softness;
          yieldStrain = 0.032 / Math.max(0.75, softness);
          breakStrain = 0.62;
        } else if (isOuterSide) {
          compliance *= 1.35 * softness;
          yieldStrain = 0.034 / Math.max(0.75, softness);
          breakStrain = 0.64;
        } else {
          compliance *= 1.15 * softness;
          yieldStrain = 0.045;
          breakStrain = 0.74;
        }
      } else {
        // Low compliance = crisp stiff steel. Soft crumple zones & outer doors absorb impacts realistically!
        if (isCoreBeam && !isOuterSide) compliance *= 0.28;
        else if (isChassisFloor) compliance *= 0.45;
        else if (isFrontCrush || isRearCrush) compliance *= 1.8 * softness;
        else if (isOuterSide) compliance *= 1.35 * softness;

        // Yield strain threshold: front/rear crumple ~4%, outer doors ~5.2%, safety cell holds to ~11.5%
        if (isFrontCrush || isRearCrush) yieldStrain = 0.04 / Math.max(0.75, softness);
        else if (isOuterSide) yieldStrain = 0.052 / Math.max(0.75, softness);
        else if (isCoreBeam) yieldStrain = 0.115;

        // Break strain threshold (TENSILE tearing only — compressed steel stacks solidly instead of vanishing!)
        if (isFrontCrush || isRearCrush) breakStrain = 0.92;
        else if (isOuterSide) breakStrain = 0.98;
        else if (isCoreBeam) breakStrain = 1.65;
      }

      this.beamCompliance[i] = compliance;
      this.beamYield[i] = yieldStrain;
      this.beamBreak[i] = breakStrain;
    }

    // Precompute wheel corner node clusters (6 closest lower nodes per wheel mount)
    const corners: Array<[number, number]> = [
      [spec.trackHalf, spec.wheelBaseHalf],
      [-spec.trackHalf, spec.wheelBaseHalf],
      [spec.trackHalf, -spec.wheelBaseHalf],
      [-spec.trackHalf, -spec.wheelBaseHalf],
    ];
    for (let w = 0; w < 4; w++) {
      const [cx, cz] = corners[w];
      const cy = sillY + 0.18;
      const scored: Array<{ i: number; dSq: number }> = [];
      for (let i = 0; i < this.nodeCount; i++) {
        if (this.nodeIy[i] > 1) continue; // anchor suspension to lower chassis & rails!
        const dx = this.restX[i] - cx;
        const dy = this.restY[i] - cy;
        const dz = this.restZ[i] - cz;
        scored.push({ i, dSq: dx * dx + dy * dy + dz * dz });
      }
      scored.sort((p, q) => p.dSq - q.dSq);
      const pick = scored.slice(0, 6);
      const indices = new Int32Array(pick.length);
      const weights = new Float32Array(pick.length);
      let ws = 0;
      for (let j = 0; j < pick.length; j++) {
        indices[j] = pick[j].i;
        const wt = Math.exp(-pick[j].dSq * 4.2);
        weights[j] = wt;
        ws += wt;
      }
      let restMountY = 0;
      for (let j = 0; j < pick.length; j++) {
        weights[j] /= ws || 1;
        restMountY += this.restY[indices[j]] * weights[j];
      }
      this.wheelClusters.push({ indices, weights, restMountY });
    }

    if (spec.isTrailer) {
      const kx = 0;
      const ky = sillY;
      const kz = Math.max(0, hl - 0.84);
      const scored: Array<{ i: number; dSq: number }> = [];
      for (let i = 0; i < this.nodeCount; i++) {
        if (this.nodeIy[i] > 0) continue;
        const dx = this.restX[i] - kx;
        const dy = this.restY[i] - ky;
        const dz = this.restZ[i] - kz;
        scored.push({ i, dSq: dx * dx + dy * dy + dz * dz });
      }
      scored.sort((p, q) => p.dSq - q.dSq);
      const pick = scored.slice(0, 6);
      const indices = new Int32Array(pick.length);
      const weights = new Float32Array(pick.length);
      let ws = 0;
      for (let j = 0; j < pick.length; j++) {
        indices[j] = pick[j].i;
        const wt = Math.exp(-pick[j].dSq * 4.5);
        weights[j] = wt;
        ws += wt;
      }
      let restMountX = 0;
      let restMountY = 0;
      let restMountZ = 0;
      for (let j = 0; j < pick.length; j++) {
        weights[j] /= ws || 1;
        restMountX += this.restX[indices[j]] * weights[j];
        restMountY += this.restY[indices[j]] * weights[j];
        restMountZ += this.restZ[indices[j]] * weights[j];
      }
      this.kingpinCluster = {
        indices,
        weights,
        restMountY,
        offsetX: kx - restMountX,
        offsetY: -0.38 - restMountY,
        offsetZ: kz - restMountZ,
      };
    }

    // Build X-Ray skeleton Three.js debug overlay
    this.beamPositions = new Float32Array(this.beamCount * 6);
    this.beamColors = new Float32Array(this.beamCount * 6);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(this.beamPositions, 3));
    beamGeo.setAttribute('color', new THREE.BufferAttribute(this.beamColors, 3));
    const beamMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthTest: false,
    });
    this.beamLine = new THREE.LineSegments(beamGeo, beamMat);
    this.beamLine.renderOrder = 10;

    this.nodePositions = new Float32Array(this.nodeCount * 3);
    this.nodeColors = new Float32Array(this.nodeCount * 3);
    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute('position', new THREE.BufferAttribute(this.nodePositions, 3));
    nodeGeo.setAttribute('color', new THREE.BufferAttribute(this.nodeColors, 3));
    const nodeMat = new THREE.PointsMaterial({
      vertexColors: true,
      size: 0.085,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.nodePoints = new THREE.Points(nodeGeo, nodeMat);
    this.nodePoints.renderOrder = 11;

    this.skeletonGroup.add(this.beamLine, this.nodePoints);
    this.skeletonGroup.visible = false;
    this.syncSkeletonGeometry();
  }

  /**
   * Place all undeformed nodes cleanly in world space at (pos, quat) with zero velocity.
   */
  public placeAt(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.framePos.copy(pos);
    this.frameQuat.copy(quat);
    this.frameVel.set(0, 0, 0);
    this.frameAngVel.set(0, 0, 0);

    for (let i = 0; i < this.nodeCount; i++) {
      _vA.set(this.restX[i], this.restY[i], this.restZ[i]).applyQuaternion(quat).add(pos);
      this.wx[i] = _vA.x;
      this.wy[i] = _vA.y;
      this.wz[i] = _vA.z;
      this.prevWx[i] = _vA.x;
      this.prevWy[i] = _vA.y;
      this.prevWz[i] = _vA.z;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.vz[i] = 0;
      this.fx[i] = 0;
      this.fy[i] = 0;
      this.fz[i] = 0;
    }
  }

  public clearForces(): void {
    this.fx.fill(0);
    this.fy.fill(0);
    this.fz.fill(0);
  }

  /**
   * Apply a world-space force directly to a wheel corner's soft-body structural node cluster!
   */
  public applyForceToWheelCluster(wheelIdx: number, fx: number, fy: number, fz: number): void {
    const cluster = this.wheelClusters[wheelIdx];
    const idxs = cluster.indices;
    const wts = cluster.weights;
    for (let j = 0; j < idxs.length; j++) {
      const ni = idxs[j];
      const w = wts[j];
      this.fx[ni] += fx * w;
      this.fy[ni] += fy * w;
      this.fz[ni] += fz * w;
    }
  }

  /**
   * Apply aerodynamic drag/downforce evenly across all nodes proportional to mass.
   */
  public applyDistributedForce(fx: number, fy: number, fz: number): void {
    const invTotal = 1 / this.spec.mass;
    for (let i = 0; i < this.nodeCount; i++) {
      const w = this.mass[i] * invTotal;
      this.fx[i] += fx * w;
      this.fy[i] += fy * w;
      this.fz[i] += fz * w;
    }
  }

  /**
   * Scale all particle velocities uniformly (used for light prop drag such as barrels/crates).
   */
  public scaleVelocity(factor: number): void {
    for (let i = 0; i < this.nodeCount; i++) {
      this.vx[i] *= factor;
      this.vy[i] *= factor;
      this.vz[i] *= factor;
    }
  }

  /**
   * Apply a localized velocity delta around a world-space contact point so heavy
   * dynamic props (e.g., concrete or steel blocks) genuinely crumple nearby panels.
   */
  public applyLocalImpactImpulse(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    dvx: number,
    dvy: number,
    dvz: number,
  ): void {
    const rSq = radius * radius;
    for (let i = 0; i < this.nodeCount; i++) {
      const dx = this.wx[i] - cx;
      const dy = this.wy[i] - cy;
      const dz = this.wz[i] - cz;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq >= rSq) continue;
      const falloff = 1 - Math.sqrt(dSq) / radius;
      const w = falloff * falloff;
      this.vx[i] += dvx * w;
      this.vy[i] += dvy * w;
      this.vz[i] += dvz * w;
    }
  }

  /**
   * True 3D soft-body crushing against a heavy dynamic prop (e.g., 5-ton steel cube).
   * Handles both top-down weight/drop crushing (roof, pillars, hood collapse permanently
   * down toward the floor) and horizontal mass-weighted ramming impacts.
   */
  public crushByPropBox(
    propPos: THREE.Vector3,
    propQuat: THREE.Quaternion,
    propVel: THREE.Vector3,
    halfX: number,
    halfY: number,
    halfZ: number,
    propMass: number,
    isTopContact: boolean,
    dt: number,
    groundY: number,
  ): { contactCount: number; supportY: number; maxCrushDelta: number; roofHit: boolean } {
    const carMass = this.spec.mass;
    const massShare = THREE.MathUtils.clamp(propMass / (carMass + propMass), 0.14, 0.94);

    // Exact world-space vertical half-extent of rotated prop box
    _vA.set(1, 0, 0).applyQuaternion(propQuat);
    const wyX = Math.abs(_vA.y) * halfX;
    _vA.set(0, 1, 0).applyQuaternion(propQuat);
    const wyY = Math.abs(_vA.y) * halfY;
    _vA.set(0, 0, 1).applyQuaternion(propQuat);
    const worldHalfY = wyX + wyY + Math.abs(_vA.y) * halfZ;
    const propBottomY = propPos.y - worldHalfY;

    // Inverse prop quaternion to test lattice nodes inside prop's oriented box
    _qStep.copy(propQuat).invert();

    // Estimate chassis floor height so crushed roof flattens onto sills instead of going underground
    let floorSum = 0;
    let floorCnt = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      if (this.nodeIy[i] === 0) {
        floorSum += this.wy[i];
        floorCnt++;
      }
    }
    const baseFloorY = Math.max(groundY + 0.08, floorCnt > 0 ? floorSum / floorCnt : groundY + 0.25);

    const padHoriz = isTopContact ? 0.22 : 0.06;
    const padY = isTopContact ? 0.14 : 0.06;

    // Collect contacted nodes in footprint
    let contactCount = 0;
    let maxSupportY = -1e9;
    let supportSum = 0;
    let supportCnt = 0;
    let maxCrushDelta = 0;
    let roofHit = false;
    const hitMask = new Uint8Array(this.nodeCount);

    for (let i = 0; i < this.nodeCount; i++) {
      const dx = this.wx[i] - propPos.x;
      const dy = this.wy[i] - propPos.y;
      const dz = this.wz[i] - propPos.z;
      const broadR = Math.max(halfX, halfY, halfZ) + 0.85;
      if (dx > broadR || dx < -broadR || dz > broadR || dz < -broadR) continue;

      // Transform into prop local space
      _vA.set(dx, dy, dz).applyQuaternion(_qStep);
      const lx = _vA.x;
      const ly = _vA.y;
      const lz = _vA.z;

      if (isTopContact) {
        // Horizontal footprint test
        if (Math.abs(lx) > halfX + padHoriz || Math.abs(lz) > halfZ + padHoriz) continue;
        // Track live deformed roof/hood height beneath the cube
        if (this.wy[i] > maxSupportY) maxSupportY = this.wy[i];
        if (this.nodeIy[i] >= 1) {
          supportSum += this.wy[i];
          supportCnt++;
        }

        // Only crush nodes that touch or penetrate the bottom face of the cube (or sit right under it)
        const penDown = this.wy[i] - propBottomY;
        if (penDown < -padY) continue;
        if (this.wy[i] > propPos.y + worldHalfY + 0.35) continue;

        contactCount++;
        hitMask[i] = 1;
        if (this.nodeIy[i] >= 2) roofHit = true;

        // Minimum vertical floor so crushed metal pancakes neatly onto the lower chassis
        const minNodeY = baseFloorY + this.nodeIy[i] * 0.085;
        if (this.wy[i] <= minNodeY && penDown <= 0.02) continue;

        // Mass-weighted downward crush push (5t cube vs 1.2t car caves the roof right down!)
        const weightRatio = propMass / Math.max(300, carMass);
        // Continuous gravity crush even at 0 speed when prop mass is massive (>= 650 kg)
        const staticCrush =
          weightRatio >= 0.45
            ? Math.min(0.028, (weightRatio - 0.35) * 0.0085 * dt * 60)
            : 0;
        const penPush = penDown > 0 ? penDown * massShare * 0.55 : 0;
        const dropSpeed = Math.max(0, -propVel.y);
        const dynPush = dropSpeed * dt * massShare * 0.85;
        const totalPush = Math.min(0.075, Math.max(penPush + dynPush, staticCrush));

        const targetY = Math.max(minNodeY, this.wy[i] - totalPush);
        const applied = this.wy[i] - targetY;
        if (applied > 0.0001) {
          this.wy[i] = targetY;
          this.prevWy[i] = targetY + Math.min(dropSpeed * 0.45, 2.2) * dt;
          this.vy[i] = Math.min(this.vy[i], propVel.y * massShare * 0.65 - (staticCrush > 0 ? 0.35 : 0));
          // Slight outward sheet-metal bulging under heavy downward roof crush
          const outLen = Math.hypot(dx, dz);
          if (outLen > 0.05 && this.nodeIy[i] >= 2) {
            const bulge = applied * 0.22;
            this.wx[i] += (dx / outLen) * bulge;
            this.wz[i] += (dz / outLen) * bulge;
          }
          if (applied > maxCrushDelta) maxCrushDelta = applied;
          this.nodeStrain[i] = Math.min(1, this.nodeStrain[i] + applied * 3.8);
          this.visualDirty = true;
        }
      } else {
        // Horizontal / 3D side-impact box crushing
        if (
          Math.abs(lx) > halfX + padHoriz ||
          Math.abs(ly) > halfY + padY ||
          Math.abs(lz) > halfZ + padHoriz
        ) {
          continue;
        }

        const pxPos = halfX + padHoriz - lx;
        const pxNeg = halfX + padHoriz + lx;
        const pyPos = halfY + padY - ly;
        const pyNeg = halfY + padY + ly;
        const pzPos = halfZ + padHoriz - lz;
        const pzNeg = halfZ + padHoriz + lz;

        let lnx = 1;
        let lny = 0;
        let lnz = 0;
        let pen = pxPos;
        if (pxNeg < pen) { pen = pxNeg; lnx = -1; lny = 0; lnz = 0; }
        if (pzPos < pen) { pen = pzPos; lnx = 0; lny = 0; lnz = 1; }
        if (pzNeg < pen) { pen = pzNeg; lnx = 0; lny = 0; lnz = -1; }
        if (pyPos < pen) { pen = pyPos; lnx = 0; lny = 1; lnz = 0; }
        if (pyNeg < pen) { pen = pyNeg; lnx = 0; lny = -1; lnz = 0; }
        if (pen <= 0.002) continue;

        contactCount++;
        hitMask[i] = 1;
        if (this.nodeIy[i] >= 2) roofHit = true;

        _vB.set(lnx, lny, lnz).applyQuaternion(propQuat).normalize();
        const push = Math.min(0.11, pen * massShare * 0.72);
        this.wx[i] += _vB.x * push;
        this.wy[i] += _vB.y * push;
        this.wz[i] += _vB.z * push;

        // Inelastic velocity matching so a heavy cube crumples the front end/side instead of bouncing
        const vnA = this.vx[i] * _vB.x + this.vy[i] * _vB.y + this.vz[i] * _vB.z;
        const vnB = propVel.x * _vB.x + propVel.y * _vB.y + propVel.z * _vB.z;
        if (vnB > vnA) {
          const dv = (vnB - vnA) * massShare * 0.92;
          this.vx[i] += _vB.x * dv;
          this.vy[i] += _vB.y * dv;
          this.vz[i] += _vB.z * dv;
          this.prevWx[i] = this.wx[i] - this.vx[i] * dt;
          this.prevWy[i] = this.wy[i] - this.vy[i] * dt;
          this.prevWz[i] = this.wz[i] - this.vz[i] * dt;
        }
        if (push > maxCrushDelta) maxCrushDelta = push;
        this.nodeStrain[i] = Math.min(1, this.nodeStrain[i] + push * 2.8);
        this.visualDirty = true;
      }
    }

    // Apply continuous real gravity weight force down into the supporting nodes (compresses suspension & frame!)
    if (isTopContact && contactCount > 0) {
      const perNodeForceY = -(propMass * 9.81) / contactCount;
      // Distribute weight onto vy directly too (since clearForces() runs at the start of the next substep)
      const totalDvY = Math.max(-0.9, -((propMass * 9.81) / Math.max(300, carMass)) * dt * 0.65);
      for (let i = 0; i < this.nodeCount; i++) {
        if (hitMask[i]) {
          this.fy[i] += perNodeForceY;
          this.vy[i] = Math.max(-14, this.vy[i] + totalDvY);
          this.prevWy[i] = this.wy[i] - this.vy[i] * dt;
        }
      }
    }

    // Permanently yield/shorten connected beams on strong crushing so the metal DOES NOT spring back up!
    if (contactCount > 0 && maxCrushDelta > 0.0012) {
      const yieldMix = THREE.MathUtils.clamp(massShare * 0.65, 0.22, 0.72);
      for (let bi = 0; bi < this.beamCount; bi++) {
        if (this.beamBroken[bi]) continue;
        const a = this.beamA[bi];
        const b = this.beamB[bi];
        if (!hitMask[a] && !hitMask[b]) continue;
        const curLen = Math.hypot(
          this.wx[b] - this.wx[a],
          this.wy[b] - this.wy[a],
          this.wz[b] - this.wz[a],
        );
        const minRest = this.beamInitLen[bi] * 0.28;
        if (curLen < this.beamRestLen[bi]) {
          const targetRest = Math.max(minRest, curLen);
          this.beamRestLen[bi] += (targetRest - this.beamRestLen[bi]) * yieldMix;
          this.beamStrain[bi] = Math.max(
            this.beamStrain[bi],
            (this.beamInitLen[bi] - this.beamRestLen[bi]) / Math.max(0.01, this.beamInitLen[bi]),
          );
        }
      }

      // Secondary visual damage triggers: roof collapse & cracked windshield under heavy cube!
      if (roofHit) {
        const crushInc = maxCrushDelta * (isTopContact ? 1.8 : 0.85);
        this.roofCollapse = Math.min(1, this.roofCollapse + crushInc);
        this.windshieldCrack = Math.min(1, this.windshieldCrack + crushInc * 1.4);
      } else if (isTopContact) {
        this.hoodPop = Math.min(1, this.hoodPop + maxCrushDelta * 0.9);
      }
    }

    const avgSupport =
      supportCnt > 0 ? Math.max(supportSum / supportCnt, maxSupportY - 0.14) : maxSupportY;
    return {
      contactCount,
      supportY: maxSupportY > -1e8 ? avgSupport : baseFloorY,
      maxCrushDelta,
      roofHit,
    };
  }

  /**
   * Query the exact live world position & velocity of a wheel suspension mount.
   */
  public getWheelMountWorldState(
    wheelIdx: number,
    outPos: THREE.Vector3,
    outVel: THREE.Vector3,
  ): void {
    const cluster = this.wheelClusters[wheelIdx];
    const idxs = cluster.indices;
    const wts = cluster.weights;
    let px = 0;
    let py = 0;
    let pz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    for (let j = 0; j < idxs.length; j++) {
      const ni = idxs[j];
      const w = wts[j];
      px += this.wx[ni] * w;
      py += this.wy[ni] * w;
      pz += this.wz[ni] * w;
      vx += this.vx[ni] * w;
      vy += this.vy[ni] * w;
      vz += this.vz[ni] * w;
    }
    outPos.set(px, py, pz);
    outVel.set(vx, vy, vz);
  }

  public applyForceToKingpin(fx: number, fy: number, fz: number): void {
    const cluster = this.kingpinCluster;
    if (!cluster) return;
    const idxs = cluster.indices;
    const wts = cluster.weights;
    for (let j = 0; j < idxs.length; j++) {
      const ni = idxs[j];
      const w = wts[j];
      this.fx[ni] += fx * w;
      this.fy[ni] += fy * w;
      this.fz[ni] += fz * w;
    }
  }

  public getKingpinWorldState(outPos: THREE.Vector3, outVel: THREE.Vector3): void {
    const cluster = this.kingpinCluster;
    if (!cluster) {
      outPos.copy(this.framePos);
      outVel.copy(this.frameVel);
      return;
    }
    const idxs = cluster.indices;
    const wts = cluster.weights;
    let px = 0;
    let py = 0;
    let pz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    for (let j = 0; j < idxs.length; j++) {
      const ni = idxs[j];
      const w = wts[j];
      px += this.wx[ni] * w;
      py += this.wy[ni] * w;
      pz += this.wz[ni] * w;
      vx += this.vx[ni] * w;
      vy += this.vy[ni] * w;
      vz += this.vz[ni] * w;
    }
    // Exact local offset from weighted apron cluster centroid to kingpin jaw (-0.38 m Y, hl - 0.84 m Z)
    _vA.set(cluster.offsetX, cluster.offsetY, cluster.offsetZ).applyQuaternion(this.frameQuat);
    outPos.set(px + _vA.x, py + _vA.y, pz + _vA.z);
    outVel.set(vx, vy, vz);
  }

  public getKingpinMaxStrain(): number {
    const cluster = this.kingpinCluster;
    if (!cluster) return 0;
    let maxS = 0;
    for (let j = 0; j < cluster.indices.length; j++) {
      const s = this.nodeStrain[cluster.indices[j]];
      if (s > maxS) maxS = s;
    }
    return maxS;
  }

  public translateAllNodes(dx: number, dy: number, dz: number): void {
    for (let i = 0; i < this.nodeCount; i++) {
      this.wx[i] += dx;
      this.wy[i] += dy;
      this.wz[i] += dz;
    }
    this.framePos.x += dx;
    this.framePos.y += dy;
    this.framePos.z += dz;
  }

  public shiftAllNodesPreserveVel(dx: number, dy: number, dz: number): void {
    for (let i = 0; i < this.nodeCount; i++) {
      this.wx[i] += dx;
      this.wy[i] += dy;
      this.wz[i] += dz;
      this.prevWx[i] += dx;
      this.prevWy[i] += dy;
      this.prevWz[i] += dz;
    }
    this.framePos.x += dx;
    this.framePos.y += dy;
    this.framePos.z += dz;
  }

  /**
   * Computes exact mass-weighted center of mass and COM linear velocity of all nodes.
   */
  public getCenterOfMassState(outPos: THREE.Vector3, outVel: THREE.Vector3): void {
    let px = 0;
    let py = 0;
    let pz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    let mSum = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      const m = this.mass[i];
      px += this.wx[i] * m;
      py += this.wy[i] * m;
      pz += this.wz[i] * m;
      vx += this.vx[i] * m;
      vy += this.vy[i] * m;
      vz += this.vz[i] * m;
      mSum += m;
    }
    const invM = 1 / (mSum || 1);
    outPos.set(px * invM, py * invM, pz * invM);
    outVel.set(vx * invM, vy * invM, vz * invM);
  }

  /**
   * Computes exact effective inverse mass at a world-space offset r = (point - COM)
   * along a unit axis (nx, ny, nz), including principal rotational inertia around COM.
   */
  public computePointInvEffMass(
    rx: number,
    ry: number,
    rz: number,
    nx: number,
    ny: number,
    nz: number,
  ): number {
    const m = Math.max(100, this.spec.mass);
    const invM = 1 / m;
    const w = this.spec.width;
    const h = this.spec.height;
    const l = this.spec.length;
    const invIx = 12 / (m * (h * h + l * l));
    const invIy = 12 / (m * (w * w + l * l));
    const invIz = 12 / (m * (w * w + h * h));

    // τ = r × n (world)
    const tx = ry * nz - rz * ny;
    const ty = rz * nx - rx * nz;
    const tz = rx * ny - ry * nx;

    // Rotate τ into local frame using inverse frameQuat
    _vA
      .set(tx, ty, tz)
      .applyQuaternion(_qInv.set(-this.frameQuat.x, -this.frameQuat.y, -this.frameQuat.z, this.frameQuat.w));
    _vA.x *= invIx;
    _vA.y *= invIy;
    _vA.z *= invIz;
    _vA.applyQuaternion(this.frameQuat);

    // (I^-1 (r × n)) × r
    const cx = _vA.y * rz - _vA.z * ry;
    const cy = _vA.z * rx - _vA.x * rz;
    const cz = _vA.x * ry - _vA.y * rx;
    return invM + (cx * nx + cy * ny + cz * nz);
  }

  /**
   * Applies an exact linear + angular impulse (jx, jy, jz) pivoting around the TRUE
   * mass-weighted center of mass (comX, comY, comZ), so Σ m_i * Δv_i === J exactly
   * with zero phantom thrust or drift!
   */
  public applyRigidImpulseAtPoint(
    comX: number,
    comY: number,
    comZ: number,
    rx: number,
    ry: number,
    rz: number,
    jx: number,
    jy: number,
    jz: number,
  ): void {
    const m = Math.max(100, this.spec.mass);
    const invM = 1 / m;
    const dvx = jx * invM;
    const dvy = jy * invM;
    const dvz = jz * invM;

    const w = this.spec.width;
    const h = this.spec.height;
    const l = this.spec.length;
    const invIx = 12 / (m * (h * h + l * l));
    const invIy = 12 / (m * (w * w + l * l));
    const invIz = 12 / (m * (w * w + h * h));

    // τ = r × J (world)
    const tx = ry * jz - rz * jy;
    const ty = rz * jx - rx * jz;
    const tz = rx * jy - ry * jx;

    _vA
      .set(tx, ty, tz)
      .applyQuaternion(_qInv.set(-this.frameQuat.x, -this.frameQuat.y, -this.frameQuat.z, this.frameQuat.w));
    _vA.x *= invIx;
    _vA.y *= invIy;
    _vA.z *= invIz;
    _vA.applyQuaternion(this.frameQuat);
    const dwx = _vA.x;
    const dwy = _vA.y;
    const dwz = _vA.z;

    for (let i = 0; i < this.nodeCount; i++) {
      const nix = this.wx[i] - comX;
      const niy = this.wy[i] - comY;
      const niz = this.wz[i] - comZ;
      this.vx[i] += dvx + (dwy * niz - dwz * niy);
      this.vy[i] += dvy + (dwz * nix - dwx * niz);
      this.vz[i] += dvz + (dwx * niy - dwy * nix);
    }
    this.frameVel.x += dvx;
    this.frameVel.y += dvy;
    this.frameVel.z += dvz;
    this.frameAngVel.x += dwx;
    this.frameAngVel.y += dwy;
    this.frameAngVel.z += dwz;
  }

  public blendAllVelocities(tx: number, ty: number, tz: number, alpha: number): void {
    for (let i = 0; i < this.nodeCount; i++) {
      this.vx[i] += (tx - this.vx[i]) * alpha;
      this.vy[i] += (ty - this.vy[i]) * alpha;
      this.vz[i] += (tz - this.vz[i]) * alpha;
    }
    this.frameVel.x += (tx - this.frameVel.x) * alpha;
    this.frameVel.y += (ty - this.frameVel.y) * alpha;
    this.frameVel.z += (tz - this.frameVel.z) * alpha;
  }

  /**
   * Run one true dynamic XPBD substep:
   *  1. Integrate external forces + gravity into node velocities & predicted world positions
   *  2. Solve ~3,000+ XPBD distance constraints with plastic yielding & beam tearing
   *  3. Resolve node-level collisions against ground, ramps, walls, and cylindrical poles
   *  4. Recover real velocities + apply Coulomb scraping friction & Rayleigh beam damping
   */
  public stepXPBD(
    dt: number,
    solverIterations: number,
    collideFn: (x: number, y: number, z: number, radius: number) => SoftBodyCollisionHit | null,
    cylinders: SoftBodyCylinderObstacle[],
    boxes: SoftBodyBoxObstacle[] = [],
    otherCars: SoftBodyVehicleObstacle[] = [],
    myCarIndex = -1,
  ): SoftBodyStepStats {
    const stats: SoftBodyStepStats = {
      maxImpactSpeed: 0,
      impactX: 0,
      impactY: 0,
      impactZ: 0,
      impactNx: 0,
      impactNy: 1,
      impactNz: 0,
      contactCount: 0,
      roofContactCount: 0,
      newYieldWork: 0,
      brokenThisStep: 0,
      isRigidWallHit: false,
      hitCarIndex: -1,
    };

    const g = -9.81;
    const invDt = 1 / Math.max(1e-5, dt);
    const invDtSq = invDt * invDt;
    const nCount = this.nodeCount;
    const bCount = this.beamCount;

    // 0. Compute car core centroid + velocity and pre-filter narrow vertical columns
    // (poles, bollards, gantry posts) with a COHERENT pushout direction toward the car's body!
    // This makes it physically impossible for a column to split left/right through the cabin.
    let coreX = 0;
    let coreZ = 0;
    let coreVx = 0;
    let coreVz = 0;
    let coreW = 0;
    for (let i = 0; i < nCount; i++) {
      if (!this.nodeCore[i]) continue;
      const m = this.mass[i];
      coreX += this.wx[i] * m;
      coreZ += this.wz[i] * m;
      coreVx += this.vx[i] * m;
      coreVz += this.vz[i] * m;
      coreW += m;
    }
    const invCoreW = 1 / (coreW || 1);
    coreX *= invCoreW;
    coreZ *= invCoreW;
    coreVx *= invCoreW;
    coreVz *= invCoreW;

    const coherentPush = (ox: number, oz: number): [number, number] => {
      const dx = coreX - ox;
      const dz = coreZ - oz;
      const d = Math.hypot(dx, dz);
      if (d > 0.25) return [dx / d, dz / d];
      const vLen = Math.hypot(coreVx, coreVz);
      if (vLen > 0.2) return [-coreVx / vLen, -coreVz / vLen];
      return [0, -1];
    };

    const bodyReach = Math.hypot(this.spec.width * 0.5, this.spec.length * 0.5) + 1.85;
    const activeCyls: Array<{
      x: number;
      z: number;
      yMin: number;
      yMax: number;
      r: number;
      dx: number;
      dz: number;
    }> = [];
    for (let ci = 0; ci < cylinders.length; ci++) {
      const c = cylinders[ci];
      if (Math.hypot(coreX - c.x, coreZ - c.z) > c.radius + bodyReach) continue;
      const [dx, dz] = coherentPush(c.x, c.z);
      activeCyls.push({ x: c.x, z: c.z, yMin: c.yMin, yMax: c.yMax, r: c.radius, dx, dz });
    }

    const activePosts: Array<{
      cx: number;
      cz: number;
      yMin: number;
      yMax: number;
      hx: number;
      hz: number;
      dx: number;
      dz: number;
    }> = [];
    for (let bi = 0; bi < boxes.length; bi++) {
      const b = boxes[bi];
      // Narrow vertical columns (e.g., gantry posts): protect against beam-splitting impalement!
      if (b.hx >= 1.35 || b.hz >= 1.35) continue;
      if (Math.hypot(coreX - b.cx, coreZ - b.cz) > Math.hypot(b.hx, b.hz) + bodyReach) continue;
      const [dx, dz] = coherentPush(b.cx, b.cz);
      activePosts.push({
        cx: b.cx,
        cz: b.cz,
        yMin: b.cy - b.hy,
        yMax: b.cy + b.hy,
        hx: b.hx,
        hz: b.hz,
        dx,
        dz,
      });
    }

    const activeCars: SoftBodyVehicleObstacle[] = [];
    for (let oi = 0; oi < otherCars.length; oi++) {
      const ob = otherCars[oi];
      if (ob.index === myCarIndex) continue;
      if (Math.hypot(coreX - ob.px, coreZ - ob.pz) > Math.hypot(ob.hw, ob.hl) + bodyReach + 0.6) continue;
      activeCars.push(ob);
    }

    // 1. Predict node world positions from gravity + applied forces
    for (let i = 0; i < nCount; i++) {
      this.prevWx[i] = this.wx[i];
      this.prevWy[i] = this.wy[i];
      this.prevWz[i] = this.wz[i];

      const im = this.invMass[i];
      const nvx = this.vx[i] + this.fx[i] * im * dt;
      const nvy = this.vy[i] + (this.fy[i] * im + g) * dt;
      const nvz = this.vz[i] + this.fz[i] * im * dt;

      // Clamp extreme velocities so single freak contact never explodes solver
      const spdSq = nvx * nvx + nvy * nvy + nvz * nvz;
      let s = 1;
      if (spdSq > 4225) s = 65 / Math.sqrt(spdSq); // max 234 km/h
      this.vx[i] = nvx * s;
      this.vy[i] = nvy * s;
      this.vz[i] = nvz * s;

      this.wx[i] += this.vx[i] * dt;
      this.wy[i] = this.wy[i] + this.vy[i] * dt;
      this.wz[i] += this.vz[i] * dt;
    }

    // 2. XPBD Constraint Relaxation + Permanent Plastic Yielding + Rupture
    const wx = this.wx;
    const wy = this.wy;
    const wz = this.wz;
    const invMass = this.invMass;
    const bA = this.beamA;
    const bB = this.beamB;
    const bInit = this.beamInitLen;
    const bRest = this.beamRestLen;
    const bComp = this.beamCompliance;
    const bYield = this.beamYield;
    const bBreak = this.beamBreak;
    const bStrain = this.beamStrain;
    const bBroken = this.beamBroken;
    const yieldRate = Math.min(0.45, dt * 42);

    for (let it = 0; it < solverIterations; it++) {
      const doYield = it === solverIterations - 1;
      for (let i = 0; i < bCount; i++) {
        if (bBroken[i]) continue;
        const a = bA[i];
        const b = bB[i];
        const dx = wx[b] - wx[a];
        const dy = wy[b] - wy[a];
        const dz = wz[b] - wz[a];
        const curLenSq = dx * dx + dy * dy + dz * dz;
        const curLen = Math.sqrt(curLenSq) || 1e-5;
        const restL = bRest[i];
        const C = curLen - restL;

        // Instantaneous strain relative to ORIGINAL geometry length
        const initL = bInit[i];
        const totalStrain = Math.abs(curLen - initL) / Math.max(0.05, initL);
        if (totalStrain > bStrain[i]) {
          bStrain[i] = Math.min(1, totalStrain);
        }

        // Permanent plastic deformation (BeamNG-style crumpling instead of rubber rebound!)
        const isCorePair = this.nodeCore[a] === 1 && this.nodeCore[b] === 1;
        const isVerticalSpan = Math.abs(this.restY[b] - this.restY[a]) > initL * 0.48;
        const minRestRatio = isCorePair ? 0.64 : isVerticalSpan ? 0.58 : 0.48;
        const maxRestRatio = isCorePair ? 1.24 : 1.34;
        const minRestL = initL * minRestRatio;
        const maxRestL = initL * maxRestRatio;

        if (doYield) {
          const yieldDist = bYield[i] * initL;
          if (Math.abs(C) > yieldDist) {
            const excess = C - Math.sign(C) * yieldDist;
            // Cap per-substep plastic yield so extreme 300 km/h wall hits crumple smoothly instead of collapsing flat in 1 frame
            const maxStepYield = initL * 0.065;
            const deltaRest = THREE.MathUtils.clamp(excess * yieldRate, -maxStepYield, maxStepYield);
            const nextRest = THREE.MathUtils.clamp(restL + deltaRest, minRestL, maxRestL);
            stats.newYieldWork += Math.abs(nextRest - restL);
            bRest[i] = nextRest;
          }
          // Only tear beams under extreme TENSILE stretching — compressed metal buckles and stacks solidly,
          // and core chassis / vertical stanchions never evaporate into thin air!
          const tensileStrain = (curLen - initL) / Math.max(0.05, initL);
          if (!isCorePair && !isVerticalSpan && tensileStrain > bBreak[i]) {
            bBroken[i] = 1;
            stats.brokenThisStep++;
            continue;
          }
        }

        // Solid-metal anti-inversion compression lock: prevents roof/front/hood from pancaking onto the floor
        const minSolidLen = initL * (isCorePair ? 0.56 : isVerticalSpan ? 0.50 : 0.38);
        const effRestL = curLen < minSolidLen ? minSolidLen : bRest[i];
        const effC = curLen - effRestL;

        const wA = invMass[a];
        const wB = invMass[b];
        const alphaTilde = curLen < minSolidLen ? 0 : bComp[i] * invDtSq;
        const wSum = wA + wB + alphaTilde;
        if (wSum <= 1e-9) continue;

        // Slightly softer pull-back if wildly compressed to avoid explosion; firm lock at solid-metal floor
        const stiffnessScale = curLen < minSolidLen ? 0.96 : 0.88;
        const dl = (-effC / wSum) * stiffnessScale;
        const invL = 1 / curLen;
        const nx = dx * invL;
        const ny = dy * invL;
        const nz = dz * invL;

        wx[a] -= nx * dl * wA;
        wy[a] -= ny * dl * wA;
        wz[a] -= nz * dl * wA;
        wx[b] += nx * dl * wB;
        wy[b] += ny * dl * wB;
        wz[b] += nz * dl * wB;
      }

      // 3. Enforce airtight node & beam-segment collisions inside key iterations!
      const checkCol =
        it === 0 || it === (solverIterations >> 1) || it === solverIterations - 1;
      if (checkCol) {
        const isFinal = it === solverIterations - 1;

        // 3a. Continuous beam-segment pushout against nearby poles & narrow gantry posts
        // Prevents thin columns from ever slipping BETWEEN nodes and impaling the cabin!
        if (activeCyls.length > 0 || activePosts.length > 0) {
          for (let i = 0; i < bCount; i++) {
            if (bBroken[i]) continue;
            const a = bA[i];
            const b = bB[i];
            const ax = wx[a];
            const ay = wy[a];
            const az = wz[a];
            const bx = wx[b];
            const by = wy[b];
            const bz = wz[b];
            const minBy = ay < by ? ay : by;
            const maxBy = ay > by ? ay : by;
            const beamPad = 0.055;

            for (let ci = 0; ci < activeCyls.length; ci++) {
              const c = activeCyls[ci];
              if (maxBy < c.yMin || minBy > c.yMax) continue;
              const minD = c.r + beamPad;
              const minDSq = minD * minD;
              for (const t of [0.25, 0.5, 0.75]) {
                const sx = ax + (bx - ax) * t;
                const sz = az + (bz - az) * t;
                const rx = sx - c.x;
                const rz = sz - c.z;
                const dSq = rx * rx + rz * rz;
                if (dSq >= minDSq) continue;
                // Push BOTH beam endpoints cleanly back onto the car's side along coherent normal!
                const proj = rx * c.dx + rz * c.dz;
                const targetProj = minD;
                const push = targetProj - proj;
                if (push <= 0) continue;
                const wa = (1 - t) * 1.15;
                const wb = t * 1.15;
                const wNorm = 1 / (wa + wb);
                wx[a] += c.dx * push * wa * wNorm;
                wz[a] += c.dz * push * wa * wNorm;
                wx[b] += c.dx * push * wb * wNorm;
                wz[b] += c.dz * push * wb * wNorm;
                if (isFinal) stats.isRigidWallHit = true;
              }
            }

            for (let pi = 0; pi < activePosts.length; pi++) {
              const p = activePosts[pi];
              if (maxBy < p.yMin || minBy > p.yMax) continue;
              const phx = p.hx + beamPad;
              const phz = p.hz + beamPad;
              for (const t of [0.25, 0.5, 0.75]) {
                const sx = ax + (bx - ax) * t;
                const sz = az + (bz - az) * t;
                const rx = sx - p.cx;
                const rz = sz - p.cz;
                if (Math.abs(rx) >= phx || Math.abs(rz) >= phz) continue;
                // Push cleanly out along whichever axis faces the car's core centroid!
                let nx = 0;
                let nz = 0;
                let push = 0;
                if (Math.abs(p.dx) >= Math.abs(p.dz)) {
                  nx = p.dx >= 0 ? 1 : -1;
                  push = phx - rx * nx;
                } else {
                  nz = p.dz >= 0 ? 1 : -1;
                  push = phz - rz * nz;
                }
                if (push <= 0) continue;
                const wa = (1 - t) * 1.15;
                const wb = t * 1.15;
                const wNorm = 1 / (wa + wb);
                wx[a] += nx * push * wa * wNorm;
                wz[a] += nz * push * wa * wNorm;
                wx[b] += nx * push * wb * wNorm;
                wz[b] += nz * push * wb * wNorm;
                if (isFinal) stats.isRigidWallHit = true;
              }
            }
          }
        }

        // 3b. Node-level collisions against poles, gantry posts, ground, walls & ramps
        for (let i = 0; i < nCount; i++) {
          const y = wy[i];
          const nodeR = this.nodeIy[i] === 0 ? 0.025 : 0.055;

          // Side-coherent cylinder pushout (bollards/poles)
          for (let ci = 0; ci < activeCyls.length; ci++) {
            const c = activeCyls[ci];
            if (y + nodeR < c.yMin || y - nodeR > c.yMax) continue;
            const dx = wx[i] - c.x;
            const dz = wz[i] - c.z;
            const minD = c.r + nodeR;
            const dSq = dx * dx + dz * dz;
            if (dSq < minD * minD) {
              const d = Math.sqrt(dSq) || 1e-4;
              let nx = dx / d;
              let nz = dz / d;
              let push = minD - d;
              // Never push a node across to the far side of the pole!
              if (nx * c.dx + nz * c.dz < -0.1) {
                nx = c.dx;
                nz = c.dz;
                push = Math.max(0.02, minD - (dx * c.dx + dz * c.dz));
              }
              wx[i] += nx * push;
              wz[i] += nz * push;

              if (isFinal) {
                stats.contactCount++;
                const vn = this.vx[i] * nx + this.vz[i] * nz;
                const closing = Math.max(0, -vn);
                const dpx = wx[i] - this.prevWx[i];
                const dpy = wy[i] - this.prevWy[i];
                const dpz = wz[i] - this.prevWz[i];
                const dn = dpx * nx + dpz * nz;
                this.prevWx[i] += (dpx - nx * dn) * 0.25;
                this.prevWy[i] += dpy * 0.25;
                this.prevWz[i] += (dpz - nz * dn) * 0.25;
                if (closing > stats.maxImpactSpeed) {
                  stats.maxImpactSpeed = closing;
                  stats.impactX = wx[i];
                  stats.impactY = wy[i];
                  stats.impactZ = wz[i];
                  stats.impactNx = nx;
                  stats.impactNy = 0;
                  stats.impactNz = nz;
                  stats.isRigidWallHit = true;
                }
              }
            }
          }

          // Side-coherent narrow box pushout (steel gantry posts!)
          for (let pi = 0; pi < activePosts.length; pi++) {
            const p = activePosts[pi];
            if (y + nodeR < p.yMin || y - nodeR > p.yMax) continue;
            const phx = p.hx + nodeR;
            const phz = p.hz + nodeR;
            const rx = wx[i] - p.cx;
            const rz = wz[i] - p.cz;
            if (Math.abs(rx) >= phx || Math.abs(rz) >= phz) continue;
            let nx = 0;
            let nz = 0;
            let push = 0;
            if (Math.abs(p.dx) >= Math.abs(p.dz)) {
              nx = p.dx >= 0 ? 1 : -1;
              push = phx - rx * nx;
            } else {
              nz = p.dz >= 0 ? 1 : -1;
              push = phz - rz * nz;
            }
            if (push > 0) {
              wx[i] += nx * push;
              wz[i] += nz * push;
              if (isFinal) {
                stats.contactCount++;
                const vn = this.vx[i] * nx + this.vz[i] * nz;
                const closing = Math.max(0, -vn);
                const dpx = wx[i] - this.prevWx[i];
                const dpy = wy[i] - this.prevWy[i];
                const dpz = wz[i] - this.prevWz[i];
                const dn = dpx * nx + dpz * nz;
                this.prevWx[i] += (dpx - nx * dn) * 0.25;
                this.prevWy[i] += dpy * 0.25;
                this.prevWz[i] += (dpz - nz * dn) * 0.25;
                if (closing > stats.maxImpactSpeed) {
                  stats.maxImpactSpeed = closing;
                  stats.impactX = wx[i];
                  stats.impactY = wy[i];
                  stats.impactZ = wz[i];
                  stats.impactNx = nx;
                  stats.impactNy = 0;
                  stats.impactNz = nz;
                  stats.isRigidWallHit = true;
                }
              }
            }
          }

          // Ground, ramps (incl. solid vertical backs & sides!), crash wall & wide barriers
          const col = collideFn(wx[i], wy[i], wz[i], nodeR);
          if (
            col &&
            !col.surfaceName.startsWith('bollard_') &&
            !col.surfaceName.startsWith('gantry_')
          ) {
            wx[i] += col.nx * col.depth;
            wy[i] += col.ny * col.depth;
            wz[i] += col.nz * col.depth;

            if (isFinal) {
              stats.contactCount++;
              if (this.nodeIy[i] === 3 && col.surfaceName === 'ground') {
                stats.roofContactCount++;
              }
              const vn = this.vx[i] * col.nx + this.vy[i] * col.ny + this.vz[i] * col.nz;
              const closing = Math.max(0, -vn);
              // Realistic Coulomb scraping friction on asphalt/concrete
              const mu = col.surfaceName === 'ground' ? 0.56 : 0.36;
              const dpx = wx[i] - this.prevWx[i];
              const dpy = wy[i] - this.prevWy[i];
              const dpz = wz[i] - this.prevWz[i];
              const dn = dpx * col.nx + dpy * col.ny + dpz * col.nz;
              const tx = dpx - col.nx * dn;
              const ty = dpy - col.ny * dn;
              const tz = dpz - col.nz * dn;
              const tLen = Math.hypot(tx, ty, tz);
              if (tLen > 1e-6) {
                const maxSlideStop = Math.min(1, (mu * Math.max(col.depth * 1.4, Math.abs(dn))) / tLen);
                const damp = Math.max(maxSlideStop, col.surfaceName === 'ground' ? 0.04 : 0.02);
                this.prevWx[i] += tx * damp;
                this.prevWy[i] += ty * damp;
                this.prevWz[i] += tz * damp;
              }
              if (col.surfaceName !== 'ground') stats.isRigidWallHit = true;
              if (closing > stats.maxImpactSpeed) {
                stats.maxImpactSpeed = closing;
                stats.impactX = wx[i];
                stats.impactY = wy[i];
                stats.impactZ = wz[i];
                stats.impactNx = col.nx;
                stats.impactNy = col.ny;
                stats.impactNz = col.nz;
                stats.hitCarIndex = -1;
              }
            }
          }

          // Inelastic mass-weighted car-vs-car hull collision INSIDE the XPBD solver!
          // Running this during key constraint iterations makes crumple zones absorb kinetic energy
          // and yield permanently just like hitting a wall, without pinball bounce or double-impulse launch.
          if (activeCars.length > 0) {
            const myMass = this.spec.mass;
            const carPad = 0.085;
            for (let oi = 0; oi < activeCars.length; oi++) {
              const ob = activeCars[oi];
              // Rear frame under fifth wheel (iz <= 3) stays clear of own trailer cargo box floor,
              // while all cab, sleeper, roof, door & hood nodes (iz >= 4) physically collide & crumple!
              if (ob.index === 1500 + myCarIndex && this.nodeIz[i] <= 3) continue;
              const rdx = wx[i] - ob.px;
              const rdy = wy[i] - ob.py;
              const rdz = wz[i] - ob.pz;

              // Transform node offset into ob's local frame using quaternion ob.iq
              const qx = ob.iqx, qy = ob.iqy, qz = ob.iqz, qw = ob.iqw;
              const ix = qw * rdx + qy * rdz - qz * rdy;
              const iy = qw * rdy + qz * rdx - qx * rdz;
              const iz = qw * rdz + qx * rdy - qy * rdx;
              const iw = -qx * rdx - qy * rdy - qz * rdz;
              const lx = ix * qw + iw * -qx + iy * -qz - iz * -qy;
              const ly = iy * qw + iw * -qy + iz * -qx - ix * -qz;
              const lz = iz * qw + iw * -qz + ix * -qy - iy * -qx;

              const hw = ob.hw + carPad;
              const hl = ob.hl + carPad;
              if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) continue;

              const inCabin = lz >= ob.cabinStartZ && lz <= ob.cabinEndZ;
              const deckY = lz > ob.cabinEndZ ? ob.hoodHeight : ob.trunkHeight;
              const isOwnTractorRearDeck =
                this.spec.isTrailer &&
                myCarIndex >= 1500 &&
                ob.index === myCarIndex - 1500 &&
                lz < ob.cabinStartZ - 0.1;
              const topY = isOwnTractorRearDeck
                ? ob.trunkHeight + (this.nodeIz[i] >= 9 ? -0.02 : 0.06)
                : (inCabin ? ob.cabinHeight : deckY + 0.09) + carPad;
              const botY = ob.botY - carPad;
              if (ly < botY || ly > topY) continue;

              const pxP = hw - lx;
              const pxN = hw + lx;
              const pzP = hl - lz;
              const pzN = hl + lz;
              const pyT = topY - ly;

              let lnx = 1;
              let lny = 0;
              let lnz = 0;
              let pen = pxP;
              if (pxN < pen) {
                pen = pxN;
                lnx = -1;
              }
              if (pzP < pen) {
                pen = pzP;
                lnx = 0;
                lnz = 1;
              }
              if (pzN < pen) {
                pen = pzN;
                lnx = 0;
                lnz = -1;
              }
              if (pyT < pen * 0.85 && ly > ob.hoodHeight * 0.65) {
                pen = pyT;
                lnx = 0;
                lny = 1;
                lnz = 0;
              }
              if (pen <= 0.002) continue;

              // Rotate local outward normal back to world space using ob.q
              const pqx = ob.qx, pqy = ob.qy, pqz = ob.qz, pqw = ob.qw;
              const jx = pqw * lnx + pqy * lnz - pqz * lny;
              const jy = pqw * lny + pqz * lnx - pqx * lnz;
              const jz = pqw * lnz + pqx * lny - pqy * lnx;
              const jw = -pqx * lnx - pqy * lny - pqz * lnz;
              let nx = jx * pqw + jw * -pqx + jy * -pqz - jz * -pqy;
              let ny = jy * pqw + jw * -pqy + jz * -pqx - jx * -pqz;
              let nz = jz * pqw + jw * -pqz + jx * -pqy - jy * -pqx;
              const nLen = Math.hypot(nx, ny, nz) || 1;
              nx /= nLen;
              ny /= nLen;
              nz /= nLen;

              // Mass-weighted separation (lighter car absorbs more displacement and crushes deeper!)
              const otherShare = ob.mass / (myMass + ob.mass);
              const sepFactor = THREE.MathUtils.clamp(otherShare * 1.12, 0.22, 0.92);
              const push = Math.min(0.24, pen * sepFactor);
              wx[i] += nx * push;
              wy[i] += ny * push;
              wz[i] += nz * push;

              if (isFinal) {
                stats.contactCount++;
                // Other car's linear + rotational surface velocity at the contact point
                const ovx = ob.vx + (ob.avy * rdz - ob.avz * rdy);
                const ovy = ob.vy + (ob.avz * rdx - ob.avx * rdz);
                const ovz = ob.vz + (ob.avx * rdy - ob.avy * rdx);

                const vnA = this.vx[i] * nx + this.vy[i] * ny + this.vz[i] * nz;
                const vnB = ovx * nx + ovy * ny + ovz * nz;
                const closing = vnB - vnA;

                // Adjust prevW so recovered velocity matches inelastic common interface velocity
                // (NO elastic pinball bounce — rear chassis keeps plowing in and crumples the metal!)
                const dpx = wx[i] - this.prevWx[i];
                const dpy = wy[i] - this.prevWy[i];
                const dpz = wz[i] - this.prevWz[i];
                const dn = dpx * nx + dpy * ny + dpz * nz;

                if (closing > 0) {
                  const vCommon = (myMass * vnA + ob.mass * vnB) / (myMass + ob.mass);
                  const targetVnA = vCommon + 0.08 * (vnB - vCommon);
                  const targetDn = targetVnA * dt;
                  const deltaDn = dn - targetDn;
                  this.prevWx[i] += nx * deltaDn * 0.92;
                  this.prevWy[i] += ny * deltaDn * 0.92;
                  this.prevWz[i] += nz * deltaDn * 0.92;
                }

                // Metal-on-metal tangential scraping friction relative to the other car
                const tx = dpx - nx * dn - (ovx * dt - nx * (vnB * dt));
                const ty = dpy - ny * dn - (ovy * dt - ny * (vnB * dt));
                const tz = dpz - nz * dn - (ovz * dt - nz * (vnB * dt));
                const tLen = Math.hypot(tx, ty, tz);
                if (tLen > 1e-5) {
                  const mu = 0.42;
                  const scrapeStop = Math.min(0.45, (mu * Math.max(push * 1.5, Math.abs(closing * dt))) / tLen);
                  this.prevWx[i] += tx * scrapeStop;
                  this.prevWy[i] += ty * scrapeStop;
                  this.prevWz[i] += tz * scrapeStop;
                }

                if (closing > stats.maxImpactSpeed) {
                  stats.maxImpactSpeed = closing;
                  stats.impactX = wx[i];
                  stats.impactY = wy[i];
                  stats.impactZ = wz[i];
                  stats.impactNx = nx;
                  stats.impactNy = ny;
                  stats.impactNz = nz;
                  stats.isRigidWallHit = true;
                  stats.hitCarIndex = ob.index;
                }
              }
            }
          }
        }
      }
    }

    // 4. Recover true XPBD velocities from position change
    const airDrag = Math.pow(0.97, dt);
    for (let i = 0; i < nCount; i++) {
      this.vx[i] = (wx[i] - this.prevWx[i]) * invDt * airDrag;
      this.vy[i] = (wy[i] - this.prevWy[i]) * invDt * airDrag;
      this.vz[i] = (wz[i] - this.prevWz[i]) * invDt * airDrag;
    }

    // 5. Critical beam-axis velocity damping (kills high-frequency jelly jitter instantly while preserving real rigid motion!)
    const vx = this.vx;
    const vy = this.vy;
    const vz = this.vz;
    const dampCoeff = Math.min(0.42, dt * 88);
    for (let i = 0; i < bCount; i++) {
      if (bBroken[i]) continue;
      const a = bA[i];
      const b = bB[i];
      const dx = wx[b] - wx[a];
      const dy = wy[b] - wy[a];
      const dz = wz[b] - wz[a];
      const len = Math.hypot(dx, dy, dz) || 1e-5;
      const invL = 1 / len;
      const nx = dx * invL;
      const ny = dy * invL;
      const nz = dz * invL;
      const relVn = (vx[b] - vx[a]) * nx + (vy[b] - vy[a]) * ny + (vz[b] - vz[a]) * nz;
      const imp = relVn * dampCoeff;
      const wA = invMass[a];
      const wB = invMass[b];
      const wSum = wA + wB;
      if (wSum <= 1e-9) continue;
      const k = imp / wSum;
      vx[a] += nx * k * wA;
      vy[a] += ny * k * wA;
      vz[a] += nz * k * wA;
      vx[b] -= nx * k * wB;
      vy[b] -= ny * k * wB;
      vz[b] -= nz * k * wB;
    }

    // Settle completely quiet resting car to eliminate any sub-millimeter creep
    if (stats.contactCount >= 4 && stats.maxImpactSpeed < 0.35) {
      let maxVsq = 0;
      for (let i = 0; i < nCount; i++) {
        const s = vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i];
        if (s > maxVsq) maxVsq = s;
      }
      if (maxVsq < 0.015) {
        for (let i = 0; i < nCount; i++) {
          vx[i] *= 0.85;
          vy[i] *= 0.85;
          vz[i] *= 0.85;
        }
      }
    }

    // Track secondary damage triggered purely from REAL physical beam yielding & high-speed node impacts
    if (stats.newYieldWork > 0.012 || stats.maxImpactSpeed > 3.2) {
      this.updateSecondaryDamageFromPhysics(stats);
    }

    return stats;
  }

  /**
   * Fast weighted Müller Quaternion Shape-Matching on the core passenger safety cell!
   * Extracts exact world chassis frame (pos, quat, vel, angVel) for cameras, steering,
   * interior meshes, wheel raycasts, and local deformation skinning.
   */
  public extractRigidFrame(): void {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let vcx = 0;
    let vcy = 0;
    let vcz = 0;
    const invM = 1 / this.coreTotalMass;

    for (let i = 0; i < this.nodeCount; i++) {
      if (!this.nodeCore[i]) continue;
      const m = this.mass[i];
      cx += this.wx[i] * m;
      cy += this.wy[i] * m;
      cz += this.wz[i] * m;
      vcx += this.vx[i] * m;
      vcy += this.vy[i] * m;
      vcz += this.vz[i] * m;
    }
    cx *= invM;
    cy *= invM;
    cz *= invM;
    vcx *= invM;
    vcy *= invM;
    vcz *= invM;

    // Cross-covariance matrix Apq = sum m * (p_i - c_w) * (q_i - c_rest)^T
    let a00 = 0, a01 = 0, a02 = 0;
    let a10 = 0, a11 = 0, a12 = 0;
    let a20 = 0, a21 = 0, a22 = 0;
    let lxSum = 0, lySum = 0, lzSum = 0;
    let iSum = 0;

    for (let i = 0; i < this.nodeCount; i++) {
      if (!this.nodeCore[i]) continue;
      const m = this.mass[i];
      const px = this.wx[i] - cx;
      const py = this.wy[i] - cy;
      const pz = this.wz[i] - cz;
      const qx = this.restX[i] - this.coreRestCx;
      const qy = this.restY[i] - this.coreRestCy;
      const qz = this.restZ[i] - this.coreRestCz;

      a00 += m * px * qx; a01 += m * px * qy; a02 += m * px * qz;
      a10 += m * py * qx; a11 += m * py * qy; a12 += m * py * qz;
      a20 += m * pz * qx; a21 += m * pz * qy; a22 += m * pz * qz;

      const dvx = this.vx[i] - vcx;
      const dvy = this.vy[i] - vcy;
      const dvz = this.vz[i] - vcz;
      lxSum += m * (py * dvz - pz * dvy);
      lySum += m * (pz * dvx - px * dvz);
      lzSum += m * (px * dvy - py * dvx);
      iSum += m * (px * px + py * py + pz * pz);
    }

    // Müller 2016: 6-iteration direct quaternion extraction of optimal rotation R from Apq
    const q = this.frameQuat;
    for (let iter = 0; iter < 6; iter++) {
      _rMat.setFromMatrix4(_m4.makeRotationFromQuaternion(q));
      const e = _rMat.elements; // column-major: col0=(e0,e1,e2), col1=(e3,e4,e5), col2=(e6,e7,e8)
      // omega = (cross(R.col0, A.col0) + cross(R.col1, A.col1) + cross(R.col2, A.col2)) / denom
      const c0x = e[1] * a20 - e[2] * a10;
      const c0y = e[2] * a00 - e[0] * a20;
      const c0z = e[0] * a10 - e[1] * a00;

      const c1x = e[4] * a21 - e[5] * a11;
      const c1y = e[5] * a01 - e[3] * a21;
      const c1z = e[3] * a11 - e[4] * a01;

      const c2x = e[7] * a22 - e[8] * a12;
      const c2y = e[8] * a02 - e[6] * a22;
      const c2z = e[6] * a12 - e[7] * a02;

      const dotSum =
        (e[0] * a00 + e[1] * a10 + e[2] * a20) +
        (e[3] * a01 + e[4] * a11 + e[5] * a21) +
        (e[6] * a02 + e[7] * a12 + e[8] * a22);

      const denom = Math.abs(dotSum) + 1e-6;
      const ox = (c0x + c1x + c2x) / denom;
      const oy = (c0y + c1y + c2y) / denom;
      const oz = (c0z + c1z + c2z) / denom;
      const w = Math.hypot(ox, oy, oz);
      if (w < 1e-6) break;
      _qStep.setFromAxisAngle(_vA.set(ox / w, oy / w, oz / w), w);
      q.premultiply(_qStep).normalize();
    }

    // Reconstruct mesh local origin (0,0,0) from rotated core rest centroid
    _vB.set(this.coreRestCx, this.coreRestCy, this.coreRestCz).applyQuaternion(q);
    this.framePos.set(cx - _vB.x, cy - _vB.y, cz - _vB.z);
    this.frameVel.set(vcx, vcy, vcz);
    const invI = 1 / Math.max(10, iSum * 0.65);
    this.frameAngVel.set(lxSum * invI, lySum * invI, lzSum * invI);
  }

  /**
   * Sync live world-space nodes into car-local coordinates (`n.pos`) for mesh skinning & X-Ray!
   */
  public syncLocalFromWorld(): void {
    _qInv.copy(this.frameQuat).invert();
    const px = this.framePos.x;
    const py = this.framePos.y;
    const pz = this.framePos.z;
    let maxDelta = 0;

    for (let i = 0; i < this.nodeCount; i++) {
      _vA.set(this.wx[i] - px, this.wy[i] - py, this.wz[i] - pz).applyQuaternion(_qInv);
      const n = this.nodes[i];
      n.pos.copy(_vA);

      const dispFromRest = Math.hypot(_vA.x - this.restX[i], _vA.y - this.restY[i], _vA.z - this.restZ[i]);
      const st = Math.min(1, dispFromRest / 0.52);
      n.strain = st;
      this.nodeStrain[i] = st;

      const o = i * 3;
      const d = Math.hypot(
        _vA.x - this.lastSyncedLocal[o],
        _vA.y - this.lastSyncedLocal[o + 1],
        _vA.z - this.lastSyncedLocal[o + 2],
      );
      if (d > maxDelta) maxDelta = d;
    }

    this.maxVisualDelta = maxDelta;
    if (maxDelta > 0.004) {
      this.visualDirty = true;
      for (let i = 0; i < this.nodeCount; i++) {
        const o = i * 3;
        const n = this.nodes[i].pos;
        this.lastSyncedLocal[o] = n.x;
        this.lastSyncedLocal[o + 1] = n.y;
        this.lastSyncedLocal[o + 2] = n.z;
      }
    }

    // Sync wheel corner offsets 1:1 directly from deformed soft-body lattice mount nodes
    // so bent cars NEVER leave wheels floating disconnected in mid-air!
    for (let w = 0; w < 4; w++) {
      const cluster = this.wheelClusters[w];
      const isFront = w < 2;
      const isLeft = w % 2 === 0;
      const restZ = isFront ? this.spec.wheelBaseHalf : -this.spec.wheelBaseHalf;
      let dx = 0;
      let dy = 0;
      let dz = 0;
      // Weighted front-vs-rear & upper-vs-lower displacement gradients for realistic toe & camber!
      let frontDxSum = 0;
      let frontWt = 0;
      let rearDxSum = 0;
      let rearWt = 0;
      let topDxSum = 0;
      let topWt = 0;
      let botDxSum = 0;
      let botWt = 0;

      for (let j = 0; j < cluster.indices.length; j++) {
        const ni = cluster.indices[j];
        const wt = cluster.weights[j];
        const n = this.nodes[ni];
        const ndx = n.pos.x - n.rest.x;
        const ndy = n.pos.y - n.rest.y;
        const ndz = n.pos.z - n.rest.z;
        dx += ndx * wt;
        dy += ndy * wt;
        dz += ndz * wt;

        if (n.rest.z >= restZ) {
          frontDxSum += ndx * wt;
          frontWt += wt;
        } else {
          rearDxSum += ndx * wt;
          rearWt += wt;
        }
        if (n.rest.y >= cluster.restMountY + 0.08) {
          topDxSum += ndx * wt;
          topWt += wt;
        } else {
          botDxSum += ndx * wt;
          botWt += wt;
        }
      }

      this.wheelOffset[w].set(
        THREE.MathUtils.clamp(dx, -1.25, 1.25),
        THREE.MathUtils.clamp(dy, -0.65, 0.90),
        THREE.MathUtils.clamp(dz, -1.65, 1.35),
      );

      const frontDx = frontWt > 0.05 ? frontDxSum / frontWt : dx;
      const rearDx = rearWt > 0.05 ? rearDxSum / rearWt : dx;
      const topDx = topWt > 0.05 ? topDxSum / topWt : dx;
      const botDx = botWt > 0.05 ? botDxSum / botWt : dx;

      // Steer/toe twist from longitudinal fender bending
      this.wheelToe[w] = THREE.MathUtils.clamp((frontDx - rearDx) * 1.15, -0.45, 0.45);
      // Camber tilt from upper vs lower wheel-arch collapse (sign flips cleanly per side!)
      const rawCamber = (topDx - botDx) * 1.1;
      this.wheelMountCamber[w] = THREE.MathUtils.clamp(isLeft ? -rawCamber : rawCamber, -0.52, 0.52);
    }

    // Sync beam objects for UI & wireframe coloring
    for (let i = 0; i < this.beamCount; i++) {
      const b = this.beams[i];
      b.strain = this.beamStrain[i];
      b.broken = this.beamBroken[i] === 1;
    }
  }

  /**
   * Encode deformed local node offsets (displacement > 6mm) as quantized millimeters
   * [idx, dx_mm, dy_mm, dz_mm, ...] for compact WebSocket crash synchronization.
   */
  public encodeDeformation(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      const dx = n.pos.x - this.restX[i];
      const dy = n.pos.y - this.restY[i];
      const dz = n.pos.z - this.restZ[i];
      if (dx * dx + dy * dy + dz * dz < 0.000036) continue;
      out.push(
        i,
        Math.round(THREE.MathUtils.clamp(dx, -2.2, 2.2) * 1000),
        Math.round(THREE.MathUtils.clamp(dy, -2.2, 2.2) * 1000),
        Math.round(THREE.MathUtils.clamp(dz, -2.2, 2.2) * 1000),
      );
    }
    return out;
  }

  /**
   * Apply quantized remote soft-body node displacements to this lattice for rendering
   * another player's real crumpled chassis in multiplayer.
   */
  public applyRemoteDeformation(deform: number[], engineDamage: number): void {
    this.engineDamage = THREE.MathUtils.clamp(engineDamage, 0, 1);
    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      n.pos.set(this.restX[i], this.restY[i], this.restZ[i]);
      n.strain = 0;
      this.nodeStrain[i] = 0;
    }
    for (let i = 0; i + 3 < deform.length; i += 4) {
      const idx = deform[i];
      if (idx < 0 || idx >= this.nodeCount) continue;
      const dx = deform[i + 1] * 0.001;
      const dy = deform[i + 2] * 0.001;
      const dz = deform[i + 3] * 0.001;
      const n = this.nodes[idx];
      n.pos.set(this.restX[idx] + dx, this.restY[idx] + dy, this.restZ[idx] + dz);
      const st = Math.min(1, Math.hypot(dx, dy, dz) / 0.52);
      n.strain = st;
      this.nodeStrain[idx] = st;
    }
    this.visualDirty = true;
    this.maxVisualDelta = 0.08;
  }

  private updateSecondaryDamageFromPhysics(stats: SoftBodyStepStats): void {
    if (this.spec.isTrailer) return;
    // Convert world impact point into car local coordinates
    _qInv.copy(this.frameQuat).invert();
    const lp = _vA.set(stats.impactX - this.framePos.x, stats.impactY - this.framePos.y, stats.impactZ - this.framePos.z).applyQuaternion(_qInv);
    const energy = Math.min(1.8, stats.newYieldWork * 0.85 + stats.maxImpactSpeed / 22);
    if (energy < 0.08) return;

    const hw = this.spec.width * 0.5;
    const isFront = lp.z > this.spec.length * 0.22;
    const isRear = lp.z < -this.spec.length * 0.22;
    const isFrontCorner = lp.z > this.spec.length * 0.18 && Math.abs(lp.x) > hw * 0.5;
    const isRearCorner = lp.z < -this.spec.length * 0.18 && Math.abs(lp.x) > hw * 0.5;
    const isRoof = lp.y > this.spec.beltHeight + 0.2;

    const isRearEngine = Boolean(this.spec.isHypercar || (this.spec.isCoupe && !this.spec.isMuscle));
    const isMidEngineSide =
      Boolean(this.spec.isHypercar) &&
      lp.z < -this.spec.length * 0.06 &&
      lp.z > -this.spec.length * 0.42 &&
      Math.abs(lp.x) > hw * 0.45;

    if ((isFront || isFrontCorner) && (stats.maxImpactSpeed > 6.5 || stats.newYieldWork > 0.08)) {
      if (!isRearEngine) {
        this.engineDamage = Math.min(1, this.engineDamage + energy * 0.09);
      } else if (this.spec.isHypercar && stats.maxImpactSpeed > 22.0 && energy > 0.95) {
        // Liquid-cooled mid-engine hypercars can suffer minor front radiator damage in massive frontal crashes
        this.engineDamage = Math.min(0.45, this.engineDamage + energy * 0.025);
      }
      this.hoodPop = Math.min(0.92, this.hoodPop + energy * 0.065);
      if (energy > 0.36) this.windshieldCrack = Math.min(1, this.windshieldCrack + energy * 0.24);
      if (
        stats.maxImpactSpeed > 19.5 ||
        (!isRearEngine && this.engineDamage > 0.78) ||
        (isFrontCorner && stats.maxImpactSpeed > 16.5 && stats.newYieldWork > 0.25) ||
        (isRearEngine && energy > 1.05 && stats.newYieldWork > 0.3)
      ) {
        this.bumperDetachFront = true;
      }
      if (
        !this.hoodDetached &&
        (stats.maxImpactSpeed > 24.5 ||
          (!isRearEngine && this.engineDamage > 0.88 && stats.maxImpactSpeed > 16.0) ||
          (this.hoodPop > 0.78 && stats.maxImpactSpeed > 19.5))
      ) {
        this.hoodDetached = true;
      }
      if (lp.x > -0.35 && energy > 0.28) this.headlightsBroken[0] = true;
      if (lp.x < 0.35 && energy > 0.28) this.headlightsBroken[1] = true;
    }
    if ((isRear || isRearCorner) && (stats.maxImpactSpeed > 6.5 || stats.newYieldWork > 0.08)) {
      if (isRearEngine) {
        const rearEngScale = this.spec.isHypercar ? 0.095 : 0.115;
        this.engineDamage = Math.min(1, this.engineDamage + energy * rearEngScale);
      }
      if (
        stats.maxImpactSpeed > 19.5 ||
        (isRearEngine && this.engineDamage > 0.78) ||
        (energy > 1.05 && stats.newYieldWork > 0.3) ||
        (isRearCorner && stats.maxImpactSpeed > 16.5 && stats.newYieldWork > 0.25)
      ) {
        this.bumperDetachRear = true;
      }
      if (lp.x > -0.35 && energy > 0.28) this.taillightsBroken[0] = true;
      if (lp.x < 0.35 && energy > 0.28) this.taillightsBroken[1] = true;
    }
    if (isMidEngineSide && stats.maxImpactSpeed > 11.0 && energy > 0.4) {
      this.engineDamage = Math.min(1, this.engineDamage + energy * 0.055);
    }
    if (isRoof && stats.maxImpactSpeed > 5.5) {
      this.roofCollapse = Math.min(1, this.roofCollapse + energy * 0.14);
      this.windshieldCrack = Math.min(1, this.windshieldCrack + energy * 0.24);
      if (!this.hoodDetached && lp.z > 0.1 && stats.maxImpactSpeed > 22.5) {
        this.hoodDetached = true;
      }
    }

    // Doors: FL (0), FR (1), and on 4-door bodies RL (2), RR (3)
    const doorCoords: Array<[number, number]> = this.hasRearDoors
      ? [
          [hw, 0.2],
          [-hw, 0.2],
          [hw, -0.6],
          [-hw, -0.6],
        ]
      : [
          [hw, this.spec.isPickup || this.spec.isSuv || this.spec.isVan ? 0.36 : (this.spec.cabinStartZ + this.spec.cabinEndZ) * 0.5],
          [-hw, this.spec.isPickup || this.spec.isSuv || this.spec.isVan ? 0.36 : (this.spec.cabinStartZ + this.spec.cabinEndZ) * 0.5],
        ];
    for (let d = 0; d < doorCoords.length; d++) {
      if (this.doorsDetached[d]) continue;
      const [dx, dz] = doorCoords[d];
      const dd = Math.hypot(lp.x - dx, lp.z - dz);
      const nearSide = dd < 0.96 && stats.maxImpactSpeed > 8.5;
      const heavyRoll = isRoof && stats.maxImpactSpeed > 15.5;
      const chassisShock = stats.maxImpactSpeed > 26.0 && stats.newYieldWork > 0.28;
      if (nearSide || heavyRoll || chassisShock) {
        const hitAmt = nearSide ? energy * Math.max(0.25, 1.1 - dd * 0.55) : energy * 0.22;
        this.doorLooseness[d] = Math.min(1, this.doorLooseness[d] + Math.max(0.03, hitAmt * 0.11));
        if (
          (nearSide && dd < 0.82 && (stats.maxImpactSpeed > 22.5 || (this.doorLooseness[d] > 0.74 && stats.maxImpactSpeed > 16.5))) ||
          (this.doorLooseness[d] > 0.92 && stats.maxImpactSpeed > 17.5) ||
          (heavyRoll && stats.maxImpactSpeed > 23.0 && Math.abs(lp.x) > hw * 0.35)
        ) {
          this.doorsDetached[d] = true;
        }
      }
    }

    // Wheels: FL (0), FR (1), RL (2), RR (3) — responds to direct hard corner hits AND severe suspension crush
    const wheelCoords: Array<[number, number]> = [
      [this.spec.trackHalf, this.spec.wheelBaseHalf],
      [-this.spec.trackHalf, this.spec.wheelBaseHalf],
      [this.spec.trackHalf, -this.spec.wheelBaseHalf],
      [-this.spec.trackHalf, -this.spec.wheelBaseHalf],
    ];
    for (let w = 0; w < 4; w++) {
      if (this.wheelsDetached[w]) continue;
      const [wx, wz] = wheelCoords[w];
      const wd = Math.hypot(lp.x - wx, lp.z - wz);
      let cMaxStrain = 0;
      const cluster = this.wheelClusters[w];
      for (let j = 0; j < cluster.indices.length; j++) {
        const st = this.nodeStrain[cluster.indices[j]];
        if (st > cMaxStrain) cMaxStrain = st;
      }
      const mountDisp = this.wheelOffset[w].length();
      if ((wd < 0.95 && stats.maxImpactSpeed > 8.5) || (cMaxStrain > 0.55 && stats.maxImpactSpeed > 13.5)) {
        this.wheelBend[w] = Math.min(0.44, this.wheelBend[w] + energy * 0.055);
        if (
          (wd < 0.82 && stats.maxImpactSpeed > 23.5) ||
          (this.wheelBend[w] > 0.36 && stats.maxImpactSpeed > 17.5) ||
          (cMaxStrain > 0.82 && stats.maxImpactSpeed > 19.0) ||
          (mountDisp > 0.52 && stats.maxImpactSpeed > 17.0)
        ) {
          this.wheelsDetached[w] = true;
        }
      }
    }
  }

  /**
   * Precompute top-K nearest lattice node weights ONCE for each mesh vertex.
   */
  public bindVertices(basePositions: Float32Array, k = 6): VertexSkinBinding {
    const vCount = basePositions.length / 3;
    const indices = new Int16Array(vCount * k);
    const weights = new Float32Array(vCount * k);
    const bestIdx = new Int16Array(k);
    const bestDist = new Float32Array(k);

    for (let v = 0; v < vCount; v++) {
      const vx = basePositions[v * 3];
      const vy = basePositions[v * 3 + 1];
      const vz = basePositions[v * 3 + 2];

      for (let j = 0; j < k; j++) {
        bestIdx[j] = 0;
        bestDist[j] = 1e9;
      }

      for (let n = 0; n < this.nodeCount; n++) {
        const dx = vx - this.restX[n];
        const dy = vy - this.restY[n];
        const dz = vz - this.restZ[n];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= bestDist[k - 1]) continue;

        let insert = k - 1;
        while (insert > 0 && dSq < bestDist[insert - 1]) {
          bestDist[insert] = bestDist[insert - 1];
          bestIdx[insert] = bestIdx[insert - 1];
          insert--;
        }
        bestDist[insert] = dSq;
        bestIdx[insert] = n;
      }

      let wSum = 0;
      for (let j = 0; j < k; j++) {
        const w = Math.exp(-bestDist[j] * 6.5);
        weights[v * k + j] = w;
        indices[v * k + j] = bestIdx[j];
        wSum += w;
      }
      const inv = wSum > 0.00001 ? 1 / wSum : 0;
      for (let j = 0; j < k; j++) {
        weights[v * k + j] *= inv;
      }
    }

    return { k, indices, weights };
  }

  public reset(): void {
    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      n.pos.copy(n.rest);
      n.strain = 0;
      this.nodeStrain[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.vz[i] = 0;
      this.fx[i] = 0;
      this.fy[i] = 0;
      this.fz[i] = 0;
      this.lastSyncedLocal[i * 3] = this.restX[i];
      this.lastSyncedLocal[i * 3 + 1] = this.restY[i];
      this.lastSyncedLocal[i * 3 + 2] = this.restZ[i];
    }
    for (let i = 0; i < this.beamCount; i++) {
      this.beamRestLen[i] = this.beamInitLen[i];
      this.beamStrain[i] = 0;
      this.beamBroken[i] = 0;
      const b = this.beams[i];
      b.restLen = this.beamInitLen[i];
      b.strain = 0;
      b.broken = false;
    }
    this.engineDamage = 0;
    this.roofCollapse = 0;
    this.hoodPop = 0;
    this.hoodDetached = false;
    this.bumperDetachFront = false;
    this.bumperDetachRear = false;
    this.windshieldCrack = 0;
    this.headlightsBroken = [false, false];
    this.taillightsBroken = [false, false];
    this.wheelsDetached = [false, false, false, false];
    this.wheelBend = [0, 0, 0, 0];
    this.wheelToe = [0, 0, 0, 0];
    this.wheelMountCamber = [0, 0, 0, 0];
    this.doorsDetached = [false, false, false, false];
    this.doorLooseness = [0, 0, 0, 0];
    for (let w = 0; w < 4; w++) this.wheelOffset[w].set(0, 0, 0);
    this.visualDirty = true;
    this.maxVisualDelta = 1;
    this.syncSkeletonGeometry();
  }

  public getDamageZones(): { zones: DamageZones; deformedNodes: number; brokenBeams: number } {
    const sums: Record<string, number> = {
      frontLeft: 0,
      frontCenter: 0,
      frontRight: 0,
      sideLeft: 0,
      sideRight: 0,
      roof: 0,
      rearLeft: 0,
      rearCenter: 0,
      rearRight: 0,
    };
    const counts: Record<string, number> = { ...sums };
    let deformedNodes = 0;
    let totalDisp = 0;

    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      const d = Math.hypot(n.pos.x - this.restX[i], n.pos.y - this.restY[i], n.pos.z - this.restZ[i]);
      if (d > 0.03) deformedNodes++;
      const norm = Math.min(1, d / 0.42);
      sums[n.zone] += norm;
      counts[n.zone] += 1;
      totalDisp += norm;
    }

    const avg = (k: string) => (counts[k] > 0 ? Math.min(1, (sums[k] / counts[k]) * 2.0) : 0);
    let brokenBeams = 0;
    for (let i = 0; i < this.beamCount; i++) {
      if (this.beamBroken[i]) brokenBeams++;
    }

    const zones: DamageZones = {
      frontLeft: avg('frontLeft'),
      frontCenter: avg('frontCenter'),
      frontRight: avg('frontRight'),
      sideLeft: avg('sideLeft'),
      sideRight: avg('sideRight'),
      roof: Math.max(avg('roof'), this.roofCollapse),
      rearLeft: avg('rearLeft'),
      rearCenter: avg('rearCenter'),
      rearRight: avg('rearRight'),
      engine: this.engineDamage,
      overall: Math.min(1, (totalDisp / Math.max(1, this.nodeCount)) * 3.4),
      wheelsDetached: [...this.wheelsDetached] as [boolean, boolean, boolean, boolean],
    };

    return { zones, deformedNodes, brokenBeams };
  }

  public syncSkeletonGeometry(): void {
    const c = this._col;
    for (let i = 0; i < this.nodeCount; i++) {
      const n = this.nodes[i];
      this.nodePositions[i * 3] = n.pos.x;
      this.nodePositions[i * 3 + 1] = n.pos.y;
      this.nodePositions[i * 3 + 2] = n.pos.z;
      const disp = n.strain;
      if (disp < 0.45) c.setRGB(disp * 2.2, 0.92, 0.25 - disp * 0.4);
      else c.setRGB(1.0, Math.max(0.12, 1.0 - (disp - 0.45) * 1.7), 0.1);
      this.nodeColors[i * 3] = c.r;
      this.nodeColors[i * 3 + 1] = c.g;
      this.nodeColors[i * 3 + 2] = c.b;
    }
    this.nodePoints.geometry.attributes.position.needsUpdate = true;
    this.nodePoints.geometry.attributes.color.needsUpdate = true;

    for (let i = 0; i < this.beamCount; i++) {
      const na = this.nodes[this.beamA[i]].pos;
      const nb = this.nodes[this.beamB[i]].pos;
      const o = i * 6;
      this.beamPositions[o] = na.x;
      this.beamPositions[o + 1] = na.y;
      this.beamPositions[o + 2] = na.z;
      this.beamPositions[o + 3] = nb.x;
      this.beamPositions[o + 4] = nb.y;
      this.beamPositions[o + 5] = nb.z;

      const s = this.beamBroken[i] ? 1.0 : this.beamStrain[i];
      if (this.beamBroken[i]) c.setRGB(0.95, 0.15, 0.2);
      else if (s < 0.25) c.setRGB(0.18 + s * 3.0, 0.92, 0.42 - s * 1.2);
      else c.setRGB(1.0, Math.max(0.16, 0.95 - (s - 0.25) * 1.2), 0.12);

      this.beamColors[o] = c.r;
      this.beamColors[o + 1] = c.g;
      this.beamColors[o + 2] = c.b;
      this.beamColors[o + 3] = c.r;
      this.beamColors[o + 4] = c.g;
      this.beamColors[o + 5] = c.b;
    }
    this.beamLine.geometry.attributes.position.needsUpdate = true;
    this.beamLine.geometry.attributes.color.needsUpdate = true;
  }

  public dispose(): void {
    this.beamLine.geometry.dispose();
    (this.beamLine.material as THREE.Material).dispose();
    this.nodePoints.geometry.dispose();
    (this.nodePoints.material as THREE.Material).dispose();
  }
}
