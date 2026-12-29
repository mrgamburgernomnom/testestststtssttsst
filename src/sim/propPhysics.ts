import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { PropKind } from './propsCatalog';
import { GroundSample, RampSurface, SolidBox, SolidCylinder } from './world';

export interface VehiclePropContact {
  propId: string;
  contactX: number;
  contactY: number;
  contactZ: number;
  /** Unit normal pointing FROM prop TO vehicle */
  nx: number;
  ny: number;
  nz: number;
  /** Closing speed along normal BEFORE solver pushed the prop */
  impactSpeed: number;
  /** Prop velocity right BEFORE this physics step (used for true car-vs-prop mass conservation) */
  propPreVx: number;
  propPreVy: number;
  propPreVz: number;
  isTopContact: boolean;
}

export interface KinematicVehicleSpec {
  id: string;
  hw: number;
  hl: number;
  sillMinY: number;
  hoodH: number;
  cabH: number;
  cabStartZ: number;
  cabEndZ: number;
  mass: number;
}

interface VehicleColliderEntry {
  body: CANNON.Body;
  spec: KinematicVehicleSpec;
  cabinShape: CANNON.Box;
  cabinOffset: CANNON.Vec3;
  hoodShape: CANNON.Box;
  hoodOffset: CANNON.Vec3;
  currentCabTop: number;
  currentHoodTop: number;
  contacts: VehiclePropContact[];
  seenThisStep: boolean;
}

interface PreStepVel {
  x: number;
  y: number;
  z: number;
}

/**
 * Real 3D rigid-body physics engine for all dynamic props (crates, steel cubes,
 * concrete blocks, road barriers, oil drums, tires, cones) powered by cannon-es.
 *
 * Runs every frame with smooth adaptive substepping (no skipped frames on 120Hz+
 * monitors or slow motion), exact compound shapes, weighted cones, rolling barrels,
 * synchronized stepped vehicle/trailer colliders with live roof-crush tracking, and
 * pre-step velocity capture for true 2-way mass conservation with soft-body cars.
 */
export class PropPhysicsEngine {
  public readonly world: CANNON.World;
  private readonly groundMat: CANNON.Material;
  private readonly carMat: CANNON.Material;
  private readonly propMats: Record<PropKind, CANNON.Material>;
  private readonly propBodies = new Map<string, CANNON.Body>();
  private readonly bodyToPropId = new Map<CANNON.Body, string>();
  private readonly preStepVels = new Map<CANNON.Body, PreStepVel>();
  private readonly vehicleEntries = new Map<string, VehicleColliderEntry>();
  private readonly vehicleByBody = new Map<CANNON.Body, VehicleColliderEntry>();
  private readonly staticBodies: CANNON.Body[] = [];
  private readonly isMountain: boolean;
  private readonly sampleGround: (x: number, z: number, refY?: number, out?: GroundSample) => GroundSample;

  // Scratch vectors to avoid GC pressure inside step()
  private readonly _qTmp = new THREE.Quaternion();
  private readonly _vTmp = new THREE.Vector3();
  private readonly _groundTmp: GroundSample = { height: 0, nx: 0, ny: 1, nz: 0, onAsphalt: true };

  constructor(
    isMountain: boolean,
    solidBoxes: SolidBox[],
    solidCylinders: SolidCylinder[],
    ramps: RampSurface[],
    sampleGround: (x: number, z: number, refY?: number, out?: GroundSample) => GroundSample,
  ) {
    this.isMountain = isMountain;
    this.sampleGround = sampleGround;

    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -9.81, 0),
    });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    const solver = new CANNON.GSSolver();
    solver.iterations = 14;
    solver.tolerance = 0.0005;
    this.world.solver = solver;
    this.world.allowSleep = true;

    this.groundMat = new CANNON.Material('ground');
    this.carMat = new CANNON.Material('car');
    this.propMats = {
      cone: new CANNON.Material('cone'),
      tire: new CANNON.Material('tire'),
      barrel: new CANNON.Material('barrel'),
      crate: new CANNON.Material('crate'),
      dummy: new CANNON.Material('dummy'),
      barrier: new CANNON.Material('barrier'),
      concrete: new CANNON.Material('concrete'),
      steel: new CANNON.Material('steel'),
    };

    this.world.defaultContactMaterial.friction = 0.62;
    this.world.defaultContactMaterial.restitution = 0.08;
    this.world.defaultContactMaterial.contactEquationStiffness = 1.4e7;
    this.world.defaultContactMaterial.contactEquationRelaxation = 3;

    this.setupContactMaterials();
    this.buildStaticGeometry(solidBoxes, solidCylinders, ramps);
  }

  private setupContactMaterials(): void {
    const addPair = (
      a: CANNON.Material,
      b: CANNON.Material,
      friction: number,
      restitution: number,
      stiffness = 1.4e7,
      relaxation = 3,
    ) => {
      this.world.addContactMaterial(
        new CANNON.ContactMaterial(a, b, {
          friction,
          restitution,
          contactEquationStiffness: stiffness,
          contactEquationRelaxation: relaxation,
        }),
      );
    };

    // Prop vs Ground
    addPair(this.propMats.cone, this.groundMat, 0.72, 0.22);
    addPair(this.propMats.tire, this.groundMat, 0.86, 0.50);
    addPair(this.propMats.barrel, this.groundMat, 0.42, 0.22);
    addPair(this.propMats.crate, this.groundMat, 0.74, 0.06);
    addPair(this.propMats.barrier, this.groundMat, 0.88, 0.04);
    addPair(this.propMats.concrete, this.groundMat, 0.92, 0.02, 2e7, 3);
    addPair(this.propMats.steel, this.groundMat, 0.80, 0.03, 2.2e7, 3);

    // Prop vs Car (strong grip on hood/roof so heavy cubes ride & crush instead of sliding like ice)
    addPair(this.propMats.cone, this.carMat, 0.52, 0.28);
    addPair(this.propMats.tire, this.carMat, 0.72, 0.45);
    addPair(this.propMats.barrel, this.carMat, 0.48, 0.24);
    addPair(this.propMats.crate, this.carMat, 0.68, 0.08);
    addPair(this.propMats.barrier, this.carMat, 0.80, 0.05);
    addPair(this.propMats.concrete, this.carMat, 0.88, 0.02, 2e7, 3);
    addPair(this.propMats.steel, this.carMat, 0.85, 0.02, 2.2e7, 3);

    // Stacking & prop-vs-prop
    addPair(this.propMats.crate, this.propMats.crate, 0.78, 0.04);
    addPair(this.propMats.concrete, this.propMats.concrete, 0.92, 0.02, 2e7, 3);
    addPair(this.propMats.steel, this.propMats.steel, 0.68, 0.03, 2.2e7, 3);
    addPair(this.propMats.tire, this.propMats.tire, 0.84, 0.48);
    addPair(this.propMats.barrel, this.propMats.barrel, 0.40, 0.20);
    addPair(this.propMats.steel, this.propMats.crate, 0.76, 0.03);
    addPair(this.propMats.concrete, this.propMats.crate, 0.84, 0.02);
    addPair(this.propMats.steel, this.propMats.concrete, 0.80, 0.02);
  }

  private buildStaticGeometry(
    solidBoxes: SolidBox[],
    solidCylinders: SolidCylinder[],
    ramps: RampSurface[],
  ): void {
    // 1. Flat proving ground floor plane (mountain map uses exact terrain height + normal grounding)
    if (!this.isMountain) {
      const groundBody = new CANNON.Body({
        type: CANNON.Body.STATIC,
        material: this.groundMat,
        shape: new CANNON.Plane(),
      });
      groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
      this.world.addBody(groundBody);
      this.staticBodies.push(groundBody);
    }

    // 2. Solid boxes (crash wall, offset blocks, gantry posts)
    for (const box of solidBoxes) {
      const body = new CANNON.Body({
        type: CANNON.Body.STATIC,
        material: this.groundMat,
        shape: new CANNON.Box(new CANNON.Vec3(box.hx, box.hy, box.hz)),
        position: new CANNON.Vec3(box.cx, box.cy, box.cz),
      });
      this.world.addBody(body);
      this.staticBodies.push(body);
    }

    // 3. Solid cylinders (bollards & poles)
    for (const cyl of solidCylinders) {
      const h = Math.max(0.2, cyl.yMax - cyl.yMin);
      const body = new CANNON.Body({
        type: CANNON.Body.STATIC,
        material: this.groundMat,
        shape: new CANNON.Cylinder(cyl.radius, cyl.radius, h, 10),
        position: new CANNON.Vec3(cyl.x, cyl.yMin + h * 0.5, cyl.z),
      });
      this.world.addBody(body);
      this.staticBodies.push(body);
    }

    // 4. Ramps & elevated platforms approximated tightly by oriented thick slabs
    for (const r of ramps) {
      const cx = (r.xMin + r.xMax) * 0.5;
      const cz = (r.zMin + r.zMax) * 0.5;
      const lenX = Math.max(0.5, r.xMax - r.xMin);
      const lenZ = Math.max(0.5, r.zMax - r.zMin);

      const hA = r.axis === 'z' ? r.heightAt(cx, r.zMin) : r.heightAt(r.xMin, cz);
      const hB = r.axis === 'z' ? r.heightAt(cx, r.zMax) : r.heightAt(r.xMax, cz);
      const midH = (hA + hB) * 0.5;
      const run = r.axis === 'z' ? lenZ : lenX;
      const rise = hB - hA;
      const slopeLen = Math.hypot(run, rise);
      const angle = Math.atan2(rise, run);
      const n = r.normalAt(cx, cz);

      const thickness = 0.28;
      const body = new CANNON.Body({
        type: CANNON.Body.STATIC,
        material: this.groundMat,
      });

      if (r.axis === 'z') {
        body.addShape(new CANNON.Box(new CANNON.Vec3(lenX * 0.5, thickness * 0.5, slopeLen * 0.5)));
        body.quaternion.setFromEuler(-angle, 0, 0);
      } else {
        body.addShape(new CANNON.Box(new CANNON.Vec3(slopeLen * 0.5, thickness * 0.5, lenZ * 0.5)));
        body.quaternion.setFromEuler(0, 0, angle);
      }
      body.position.set(
        cx - n[0] * (thickness * 0.5),
        midH - n[1] * (thickness * 0.5),
        cz - n[2] * (thickness * 0.5),
      );
      this.world.addBody(body);
      this.staticBodies.push(body);
    }
  }

  public addPropBody(
    id: string,
    kind: PropKind,
    x: number,
    y: number,
    z: number,
    quat: THREE.Quaternion,
    halfX: number,
    halfY: number,
    halfZ: number,
    radius: number,
    mass: number,
    startSleeping = false,
  ): CANNON.Body {
    const body = new CANNON.Body({
      mass,
      material: this.propMats[kind],
      position: new CANNON.Vec3(x, y, z),
      quaternion: new CANNON.Quaternion(quat.x, quat.y, quat.z, quat.w),
      linearDamping: kind === 'cone' ? 0.14 : mass < 25 ? 0.05 : 0.015,
      angularDamping: kind === 'cone' ? 0.20 : kind === 'barrel' ? 0.05 : kind === 'tire' ? 0.06 : 0.10,
      sleepSpeedLimit: 0.20,
      sleepTimeLimit: 0.60,
    });

    if (kind === 'cone') {
      // Exact match to visual coneBaseGeo (0.46 x 0.06 x 0.46 @ y=-0.28) + coneGeo (0.045, 0.21, 0.56 @ y=0.02)
      body.addShape(new CANNON.Box(new CANNON.Vec3(0.23, 0.03, 0.23)), new CANNON.Vec3(0, -0.28, 0));
      body.addShape(new CANNON.Cylinder(0.045, 0.21, 0.56, 12), new CANNON.Vec3(0, 0.02, 0));
    } else if (kind === 'tire') {
      body.addShape(new CANNON.Cylinder(radius, radius, halfY * 2, 16));
    } else if (kind === 'barrel') {
      body.addShape(new CANNON.Cylinder(radius * 0.94, radius * 0.94, halfY * 2, 14));
    } else {
      body.addShape(new CANNON.Box(new CANNON.Vec3(halfX, halfY, halfZ)));
    }

    if (startSleeping) {
      body.sleep();
    } else {
      body.wakeUp();
    }

    this.world.addBody(body);
    this.propBodies.set(id, body);
    this.bodyToPropId.set(body, id);
    this.preStepVels.set(body, { x: 0, y: 0, z: 0 });
    return body;
  }

  public getPropBody(id: string): CANNON.Body | undefined {
    return this.propBodies.get(id);
  }

  public removePropBody(id: string): void {
    const body = this.propBodies.get(id);
    if (!body) return;
    this.world.removeBody(body);
    this.propBodies.delete(id);
    this.bodyToPropId.delete(body);
    this.preStepVels.delete(body);
  }

  public clearProps(): void {
    for (const body of this.propBodies.values()) {
      this.world.removeBody(body);
      this.bodyToPropId.delete(body);
      this.preStepVels.delete(body);
    }
    this.propBodies.clear();
  }

  public wakePropBody(id: string): void {
    const body = this.propBodies.get(id);
    if (body) body.wakeUp();
  }

  public resetPropBody(
    id: string,
    x: number,
    y: number,
    z: number,
    quat: THREE.Quaternion,
  ): void {
    const body = this.propBodies.get(id);
    if (!body) return;
    body.position.set(x, y, z);
    body.quaternion.set(quat.x, quat.y, quat.z, quat.w);
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
    const pv = this.preStepVels.get(body);
    if (pv) {
      pv.x = 0;
      pv.y = 0;
      pv.z = 0;
    }
    body.sleep();
  }

  /**
   * Sync a kinematic stepped-profile compound body (lower chassis/hood + upper cabin/roof)
   * matching the exact visual mesh from `sillMinY` up to live crushed `liveCabTop`/`liveHoodTop`.
   */
  public syncVehicleBody(
    spec: KinematicVehicleSpec,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    vel: THREE.Vector3,
    angVel: THREE.Vector3,
    liveCabTop = spec.cabH,
    liveHoodTop = spec.hoodH,
  ): void {
    let entry = this.vehicleEntries.get(spec.id);
    const sillY = spec.sillMinY;

    if (!entry) {
      const body = new CANNON.Body({
        type: CANNON.Body.KINEMATIC,
        material: this.carMat,
      });
      const lowerH = Math.max(0.28, spec.hoodH - sillY);
      const hoodHalfH = lowerH * 0.5;
      const hoodShape = new CANNON.Box(new CANNON.Vec3(spec.hw, hoodHalfH, spec.hl));
      const hoodOffset = new CANNON.Vec3(0, sillY + hoodHalfH, 0);
      body.addShape(hoodShape, hoodOffset);

      const cabLen = Math.max(0.4, spec.cabEndZ - spec.cabStartZ);
      const upperH = Math.max(0.18, spec.cabH - spec.hoodH);
      const cabHalfH = upperH * 0.5;
      const cabShape = new CANNON.Box(new CANNON.Vec3(spec.hw * 0.92, cabHalfH, cabLen * 0.5));
      const cabOffset = new CANNON.Vec3(
        0,
        spec.hoodH + cabHalfH,
        (spec.cabStartZ + spec.cabEndZ) * 0.5,
      );
      if (spec.cabH > spec.hoodH + 0.08) {
        body.addShape(cabShape, cabOffset);
      }

      this.world.addBody(body);
      entry = {
        body,
        spec,
        cabinShape: cabShape,
        cabinOffset: cabOffset,
        hoodShape,
        hoodOffset,
        currentCabTop: spec.cabH,
        currentHoodTop: spec.hoodH,
        contacts: [],
        seenThisStep: true,
      };
      this.vehicleEntries.set(spec.id, entry);
      this.vehicleByBody.set(body, entry);
    }

    entry.seenThisStep = true;
    const b = entry.body;
    b.position.set(pos.x, pos.y, pos.z);
    b.quaternion.set(quat.x, quat.y, quat.z, quat.w);
    b.velocity.set(vel.x, vel.y, vel.z);
    b.angularVelocity.set(angVel.x, angVel.y, angVel.z);

    // Dynamically adjust roof/hood collider heights as a heavy cube crushes the soft-body lattice!
    const clampedHood = Math.max(sillY + 0.28, Math.min(spec.hoodH, liveHoodTop));
    const clampedCab = Math.max(clampedHood + 0.06, Math.min(spec.cabH, liveCabTop));
    if (
      Math.abs(clampedCab - entry.currentCabTop) > 0.015 ||
      Math.abs(clampedHood - entry.currentHoodTop) > 0.015
    ) {
      entry.currentCabTop = clampedCab;
      entry.currentHoodTop = clampedHood;

      const hoodHalfH = Math.max(0.14, (clampedHood - sillY) * 0.5);
      entry.hoodShape.halfExtents.set(spec.hw, hoodHalfH, spec.hl);
      entry.hoodShape.updateConvexPolyhedronRepresentation();
      entry.hoodShape.updateBoundingSphereRadius();
      entry.hoodOffset.set(0, sillY + hoodHalfH, 0);

      if (b.shapes.length > 1) {
        const cabLen = Math.max(0.4, spec.cabEndZ - spec.cabStartZ);
        const cabHalfH = Math.max(0.06, (clampedCab - clampedHood) * 0.5);
        entry.cabinShape.halfExtents.set(spec.hw * 0.92, cabHalfH, cabLen * 0.5);
        entry.cabinShape.updateConvexPolyhedronRepresentation();
        entry.cabinShape.updateBoundingSphereRadius();
        entry.cabinOffset.set(0, clampedHood + cabHalfH, (spec.cabStartZ + spec.cabEndZ) * 0.5);
      }
      b.updateBoundingRadius();
    }
  }

  public removeVehicleBody(id: string): void {
    const entry = this.vehicleEntries.get(id);
    if (!entry) return;
    this.world.removeBody(entry.body);
    this.vehicleByBody.delete(entry.body);
    this.vehicleEntries.delete(id);
  }

  /** Consume contacts once after each step so impulses are never applied multiple times per frame! */
  public consumeVehicleContacts(id: string): VehiclePropContact[] {
    const entry = this.vehicleEntries.get(id);
    if (!entry || entry.contacts.length === 0) return [];
    const copy = entry.contacts.slice();
    entry.contacts.length = 0;
    return copy;
  }

  public step(dt: number): void {
    const clampedDt = Math.min(0.04, Math.max(0, dt));
    if (clampedDt <= 0) return;

    // 1. Capture pre-step prop velocities so car-vs-prop contacts conserve real momentum
    for (const [body, pv] of this.preStepVels.entries()) {
      pv.x = body.velocity.x;
      pv.y = body.velocity.y;
      pv.z = body.velocity.z;
    }

    // 2. Smooth adaptive substepping every single frame (zero skipped frames at 120Hz+ or slow-mo!)
    const substeps = clampedDt > 0.018 ? 3 : clampedDt > 0.009 ? 2 : 1;
    const subDt = clampedDt / substeps;

    for (const entry of this.vehicleEntries.values()) {
      entry.contacts.length = 0;
    }

    for (let s = 0; s < substeps; s++) {
      this.world.step(subDt);

      // Mountain map: collide awake props against curved procedural terrain with true slope normal
      if (this.isMountain) {
        for (const body of this.propBodies.values()) {
          if (body.sleepState === CANNON.Body.SLEEPING) continue;
          const g = this.sampleGround(body.position.x, body.position.z, body.position.y + 0.5, this._groundTmp);
          const shapeR = Math.max(0.14, body.boundingRadius * 0.62);
          if (body.position.y - shapeR < g.height) {
            const pen = g.height - (body.position.y - shapeR);
            body.position.x += g.nx * pen;
            body.position.y += g.ny * pen;
            body.position.z += g.nz * pen;
            const vn = body.velocity.x * g.nx + body.velocity.y * g.ny + body.velocity.z * g.nz;
            if (vn < 0) {
              const e = body.material === this.propMats.tire ? 0.42 : 0.08;
              const jn = -(1 + e) * vn;
              body.velocity.x += g.nx * jn;
              body.velocity.y += g.ny * jn;
              body.velocity.z += g.nz * jn;
              // Tangent friction
              const tx = body.velocity.x - g.nx * (body.velocity.x * g.nx + body.velocity.y * g.ny + body.velocity.z * g.nz);
              const ty = body.velocity.y - g.ny * (body.velocity.x * g.nx + body.velocity.y * g.ny + body.velocity.z * g.nz);
              const tz = body.velocity.z - g.nz * (body.velocity.x * g.nx + body.velocity.y * g.ny + body.velocity.z * g.nz);
              const fric = Math.max(0, 1 - 5.5 * subDt);
              body.velocity.x = (body.velocity.x - tx) + tx * fric;
              body.velocity.y = (body.velocity.y - ty) + ty * fric;
              body.velocity.z = (body.velocity.z - tz) + tz * fric;
              body.angularVelocity.scale(Math.max(0, 1 - 3.5 * subDt), body.angularVelocity);
            }
          }
        }
      }

      // Harvest exact 3D car-vs-prop contacts across all substeps
      for (let i = 0; i < this.world.contacts.length; i++) {
        const c = this.world.contacts[i];
        const vA = this.vehicleByBody.get(c.bi);
        const vB = this.vehicleByBody.get(c.bj);
        if (!vA && !vB) continue;

        const vEntry = vA ?? vB!;
        const propBody = vA ? c.bj : c.bi;
        const propId = this.bodyToPropId.get(propBody);
        if (!propId) continue;

        // cannon-es contact normal c.ni always points from bi -> bj; normalize FROM prop TO vehicle
        const sign = vA ? -1 : 1;
        const nx = c.ni.x * sign;
        const ny = c.ni.y * sign;
        const nz = c.ni.z * sign;

        const worldPt = vA
          ? c.bi.position.vadd(c.ri)
          : c.bj.position.vadd(c.rj);

        const pv = this.preStepVels.get(propBody);
        const pVx = pv ? pv.x : propBody.velocity.x;
        const pVy = pv ? pv.y : propBody.velocity.y;
        const pVz = pv ? pv.z : propBody.velocity.z;

        const relVx = pVx - vEntry.body.velocity.x;
        const relVy = pVy - vEntry.body.velocity.y;
        const relVz = pVz - vEntry.body.velocity.z;
        const impactSpeed = Math.max(0, relVx * nx + relVy * ny + relVz * nz);

        const isTopContact = ny < -0.52;
        const existing = vEntry.contacts.find((ct) => ct.propId === propId);
        if (existing) {
          if (impactSpeed > existing.impactSpeed || (isTopContact && !existing.isTopContact)) {
            existing.contactX = worldPt.x;
            existing.contactY = worldPt.y;
            existing.contactZ = worldPt.z;
            existing.nx = nx;
            existing.ny = ny;
            existing.nz = nz;
            existing.impactSpeed = impactSpeed;
            existing.propPreVx = pVx;
            existing.propPreVy = pVy;
            existing.propPreVz = pVz;
            existing.isTopContact = isTopContact;
          }
        } else {
          vEntry.contacts.push({
            propId,
            contactX: worldPt.x,
            contactY: worldPt.y,
            contactZ: worldPt.z,
            nx,
            ny,
            nz,
            impactSpeed,
            propPreVx: pVx,
            propPreVy: pVy,
            propPreVz: pVz,
            isTopContact,
          });
        }
      }
    }

    // Drop stale vehicle kinematic colliders that were removed from scene
    for (const [id, entry] of this.vehicleEntries.entries()) {
      if (!entry.seenThisStep) {
        this.world.removeBody(entry.body);
        this.vehicleByBody.delete(entry.body);
        this.vehicleEntries.delete(id);
      } else {
        entry.seenThisStep = false;
      }
    }
  }

  public dispose(): void {
    this.clearProps();
    for (const entry of this.vehicleEntries.values()) {
      this.world.removeBody(entry.body);
    }
    this.vehicleEntries.clear();
    this.vehicleByBody.clear();
    for (const sb of this.staticBodies) {
      this.world.removeBody(sb);
    }
    this.staticBodies.length = 0;
  }

  public syncPropToThree(
    id: string,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    outVel: THREE.Vector3,
    outAngVel: THREE.Vector3,
  ): boolean {
    const body = this.propBodies.get(id);
    if (!body) return false;
    outPos.set(body.position.x, body.position.y, body.position.z);
    outQuat.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    outVel.set(body.velocity.x, body.velocity.y, body.velocity.z);
    outAngVel.set(body.angularVelocity.x, body.angularVelocity.y, body.angularVelocity.z);
    return body.sleepState !== CANNON.Body.SLEEPING;
  }

  /** Helper for exact oriented prop-vs-ragdoll node test (zero AABB inflation) */
  public resolveBodyVsRagdollPoint(
    body: CANNON.Body,
    kind: PropKind,
    halfX: number,
    halfY: number,
    halfZ: number,
    radius: number,
    px: number,
    py: number,
    pz: number,
    nodeR: number,
    outNormal: THREE.Vector3,
  ): number {
    this._qTmp.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w).invert();
    this._vTmp.set(px - body.position.x, py - body.position.y, pz - body.position.z).applyQuaternion(this._qTmp);
    const lx = this._vTmp.x;
    const ly = this._vTmp.y;
    const lz = this._vTmp.z;

    let lnx = 0;
    let lny = 0;
    let lnz = 0;
    let pen = 0;

    if (kind === 'barrel' || kind === 'tire' || kind === 'cone') {
      const rEff = kind === 'barrel' ? radius * 0.94 : kind === 'cone' ? 0.2 : radius;
      const dRad = Math.hypot(lx, lz);
      const oy = halfY + nodeR - Math.abs(ly);
      const oRad = rEff + nodeR - dRad;
      if (oy <= 0 || oRad <= 0) return 0;
      if (oy < oRad) {
        lny = ly >= 0 ? 1 : -1;
        pen = oy;
      } else {
        const invD = dRad > 1e-4 ? 1 / dRad : 1;
        lnx = lx * invD;
        lnz = lz * invD;
        pen = oRad;
      }
    } else {
      const ox = halfX + nodeR - Math.abs(lx);
      const oy = halfY + nodeR - Math.abs(ly);
      const oz = halfZ + nodeR - Math.abs(lz);
      if (ox <= 0 || oy <= 0 || oz <= 0) return 0;
      if (oy <= ox && oy <= oz) {
        lny = ly >= 0 ? 1 : -1;
        pen = oy;
      } else if (ox <= oz) {
        lnx = lx >= 0 ? 1 : -1;
        pen = ox;
      } else {
        lnz = lz >= 0 ? 1 : -1;
        pen = oz;
      }
    }

    this._qTmp.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    outNormal.set(lnx, lny, lnz).applyQuaternion(this._qTmp).normalize();
    return pen;
  }
}
