import * as THREE from 'three';
import {
  BlueprintBuildResult,
  BlueprintMaterials,
  buildFordF150Body,
  buildHypercarBody,
  buildPorsche930Body,
  buildSemiTruckBody,
  buildVaz2105Body,
} from './blueprintCars';
import { buildClassic1934Body, MeshPartTag } from './classic1934Mesh';
import { buildMuscleCarBody, buildSuvBody, buildVanBody } from './extraCars';
import { createCoilSpringGeo, createRimBarrelGeo, createRoundedBoxGeo, createTireLatheGeo } from './modelGeometry';
import { SoftBodyLattice, VertexSkinBinding } from './softBody';
import { ProceduralTextureSet } from './textures';
import { PaintFinish, VehicleSpec } from './types';

interface DeformableMeshRecord {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  binding: VertexSkinBinding;
  hasVertexColors: boolean;
  isHood?: boolean;
  doorIdx?: number;
}

export class DeformableVehicleMesh {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly wheelPivots: THREE.Group[] = [];
  public readonly wheelSteerGroups: THREE.Group[] = [];
  public readonly wheelSpinMeshes: THREE.Group[] = [];
  public readonly tandemWheelPivots: THREE.Group[] = [];
  public readonly tandemWheelSpinMeshes: THREE.Group[] = [];
  public readonly suspArmMeshes: THREE.Mesh[] = [];
  public readonly contactShadow: THREE.Mesh;
  public readonly paintMaterial: THREE.MeshPhysicalMaterial;
  public readonly brakeLightMaterials: THREE.MeshStandardMaterial[] = [];
  public readonly headlightMaterials: THREE.MeshStandardMaterial[] = [];
  public readonly reverseLightMaterials: THREE.MeshStandardMaterial[] = [];
  public readonly forceDebugGroup = new THREE.Group();
  private readonly discMaterial: THREE.MeshStandardMaterial;
  public readonly frontBumperGroup: THREE.Group;
  public readonly rearBumperGroup: THREE.Group;
  public readonly hoodGroup: THREE.Group;
  public readonly doorGroups: THREE.Group[];

  private readonly steeringWheelPivot: THREE.Group;
  private readonly windupKeyPivot: THREE.Group | null = null;
  private readonly deformables: DeformableMeshRecord[] = [];
  private readonly glassCrackMat: THREE.MeshBasicMaterial;
  private readonly forceArrows: THREE.Line[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(
    public readonly spec: VehicleSpec,
    lattice: SoftBodyLattice,
    textures: ProceduralTextureSet,
    paint: PaintFinish,
    isSoftwareGl: boolean,
  ) {
    this.root.add(this.bodyGroup);

    this.paintMaterial = new THREE.MeshPhysicalMaterial({
      color: paint.hex,
      vertexColors: true,
      metalness: paint.metalness,
      roughness: paint.roughness,
      clearcoat: isSoftwareGl ? 0.55 : paint.clearcoat,
      clearcoatRoughness: 0.09,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.72, metalness: 0.22 });
    const engineIronMat = new THREE.MeshStandardMaterial({ color: 0x262a31, roughness: 0.65, metalness: 0.75 });
    const aluMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ae, roughness: 0.32, metalness: 0.88 });
    const radiatorMat = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.55, metalness: 0.82 });
    const batteryRedMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.5, metalness: 0.1 });
    const amberMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.55, roughness: 0.22 });
    const interiorMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.88, metalness: 0.05 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd9dfe6, roughness: 0.14, metalness: 0.95 });
    const rubberMat = new THREE.MeshStandardMaterial({ map: textures.tireTreadMap, roughness: 0.88, metalness: 0.04 });
    const tireSidewallMat = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.92, metalness: 0.02 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a3144,
      metalness: 0.14,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.glassCrackMat = new THREE.MeshBasicMaterial({
      map: textures.crackedGlassMap,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const plateMat = new THREE.MeshStandardMaterial({ map: textures.plateMap, roughness: 0.5, metalness: 0.08 });
    const chassisMetalMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.78, metalness: 0.62 });
    const springCoilMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.75 });

    this.disposables.push(
      this.paintMaterial,
      darkTrimMat,
      engineIronMat,
      aluMat,
      radiatorMat,
      batteryRedMat,
      amberMat,
      interiorMat,
      chromeMat,
      rubberMat,
      tireSidewallMat,
      glassMat,
      this.glassCrackMat,
      plateMat,
      chassisMetalMat,
      springCoilMat,
    );

    // Pre-bind every vertex to the 7x4x13 JBeam lattice ONCE at construction!
    const register = (mesh: THREE.Mesh, hasVertexColors = false, partTag?: boolean | MeshPartTag) => {
      const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const basePositions = new Float32Array(posAttr.array as Float32Array);
      const binding = lattice.bindVertices(basePositions, 6);
      const isHood = partTag === true || partTag === 'hood';
      const doorIdx =
        typeof partTag === 'string' && partTag.startsWith('door')
          ? Number(partTag.slice(4))
          : undefined;
      this.deformables.push({ mesh, basePositions, binding, hasVertexColors, isHood, doorIdx });
    };

    if (spec.isClassic1934) {
      const fenderMat = new THREE.MeshPhysicalMaterial({
        color: 0x111419,
        metalness: 0.45,
        roughness: 0.22,
        clearcoat: isSoftwareGl ? 0.45 : 0.9,
        clearcoatRoughness: 0.1,
      });
      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xc9a356,
        metalness: 0.88,
        roughness: 0.28,
      });
      this.disposables.push(fenderMat, brassMat);

      const built = buildClassic1934Body(
        this.bodyGroup,
        spec,
        lattice,
        textures,
        {
          paintMaterial: this.paintMaterial,
          fenderMat,
          darkTrimMat,
          chassisMetalMat,
          engineIronMat,
          aluMat,
          radiatorMat,
          batteryRedMat,
          amberMat,
          chromeMat,
          brassMat,
          rubberMat,
          tireSidewallMat,
          glassMat,
          glassCrackMat: this.glassCrackMat,
          interiorMat,
          plateMat,
        },
        register,
        this.disposables,
      );
      this.frontBumperGroup = built.frontBumperGroup;
      this.rearBumperGroup = built.rearBumperGroup;
      this.hoodGroup = built.hoodGroup;
      this.doorGroups = built.doorGroups;
      this.steeringWheelPivot = built.steeringWheelPivot;
      this.windupKeyPivot = built.windupKeyPivot;
      this.headlightMaterials.push(...built.headlightMaterials);
      this.brakeLightMaterials.push(...built.brakeLightMaterials);
      this.reverseLightMaterials.push(...built.reverseLightMaterials);
    } else {
      const bpMats: BlueprintMaterials = {
        paintMaterial: this.paintMaterial,
        darkTrimMat,
        chromeMat,
        chassisMetalMat,
        engineIronMat,
        aluMat,
        radiatorMat,
        batteryRedMat,
        amberMat,
        interiorMat,
        glassMat,
        glassCrackMat: this.glassCrackMat,
        plateMat,
      };
      let built: BlueprintBuildResult;
      if (spec.isHypercar) {
        built = buildHypercarBody(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isTruck) {
        built = buildSemiTruckBody(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isMuscle) {
        built = buildMuscleCarBody(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isSuv) {
        built = buildSuvBody(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isVan) {
        built = buildVanBody(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isCoupe) {
        built = buildPorsche930Body(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else if (spec.isPickup) {
        built = buildFordF150Body(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      } else {
        built = buildVaz2105Body(this.bodyGroup, spec, lattice, bpMats, register, this.disposables);
      }

      this.frontBumperGroup = built.frontBumperGroup;
      this.rearBumperGroup = built.rearBumperGroup;
      this.hoodGroup = built.hoodGroup;
      this.doorGroups = built.doorGroups;
      this.steeringWheelPivot = built.steeringWheelPivot;
      this.headlightMaterials.push(...built.headlightMaterials);
      this.brakeLightMaterials.push(...built.brakeLightMaterials);
      this.reverseLightMaterials.push(...built.reverseLightMaterials);

      // Shared small exterior trim helper with softly rounded edges
      const addDeformBox = (
        w: number,
        h: number,
        d: number,
        x: number,
        y: number,
        z: number,
        mat: THREE.Material,
        rx = 0,
        targetGroup: THREE.Group = this.bodyGroup,
        partTag?: MeshPartTag,
      ) => {
        const rad = Math.min(w, h, d) * 0.28;
        const g = createRoundedBoxGeo(w, h, d, rad, 2, 2, 2);
        if (rx !== 0) g.rotateX(rx);
        g.translate(x, y, z);
        const isPainted = mat === this.paintMaterial;
        if (isPainted) {
          const vCount = g.attributes.position.count;
          const colors = new Float32Array(vCount * 3);
          colors.fill(1.0);
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        }
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.castShadow = w >= 0.35 || h >= 0.35 || d >= 0.35;
        m.receiveShadow = true;
        targetGroup.add(m);
        register(m, isPainted, partTag);
        this.disposables.push(g);
        return m;
      };

      // Twin windshield wipers + cowl pivot arm mounts (mirrors & door handles live inside detachable doorGroups!)
      const wiperZ = spec.cabinEndZ + 0.06;
      addDeformBox(0.42, 0.022, 0.025, -0.26, spec.beltHeight + 0.06, wiperZ, darkTrimMat);
      addDeformBox(0.42, 0.022, 0.025, 0.22, spec.beltHeight + 0.06, wiperZ, darkTrimMat);
      addDeformBox(0.055, 0.036, 0.055, -0.44, spec.beltHeight + 0.04, wiperZ + 0.03, darkTrimMat);
      addDeformBox(0.055, 0.036, 0.055, 0.04, spec.beltHeight + 0.04, wiperZ + 0.03, darkTrimMat);
      // Side fuel filler cap seam + rear red bumper safety reflectors
      addDeformBox(0.016, 0.14, 0.16, spec.width * 0.492, spec.beltHeight - 0.19, -spec.wheelBaseHalf - 0.18, darkTrimMat);
      if (!spec.isHypercar) {
        const reflectorMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0x7f1d1d, emissiveIntensity: 0.45, roughness: 0.22 });
        this.disposables.push(reflectorMat);
        for (const s of [-1, 1]) {
          addDeformBox(0.18, 0.045, 0.028, s * spec.width * 0.36, spec.bodyClearance + 0.16, -spec.length * 0.5 - 0.015, reflectorMat);
        }
      }
      // Molded rubber mud flaps on SUV, Pickup, Van, and Wagon
      if (spec.isSuv || spec.isPickup || spec.isVan || spec.isWagon) {
        for (const s of [-1, 1]) {
          addDeformBox(0.24, 0.24, 0.026, s * spec.trackHalf, spec.bodyClearance + 0.06, spec.wheelBaseHalf - spec.wheelRadius - 0.05, darkTrimMat);
          addDeformBox(0.24, 0.24, 0.026, s * spec.trackHalf, spec.bodyClearance + 0.06, -spec.wheelBaseHalf - spec.wheelRadius - 0.05, darkTrimMat);
        }
      }
      // Twin rear chrome exhaust tailpipes with recessed soot-black hollow bores (per-side baked geometry!)
      if (!spec.isMuscle && !spec.isHypercar && !spec.isTruck) {
        const boreMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.96, metalness: 0.08 });
        this.disposables.push(boreMat);
        for (const px of [-spec.width * 0.27, spec.width * 0.27]) {
          const pipeGeo = new THREE.CylinderGeometry(0.038, 0.042, 0.28, 12);
          pipeGeo.rotateX(Math.PI / 2);
          pipeGeo.translate(px, spec.bodyClearance + 0.06, -spec.length * 0.5 - 0.02);
          const boreGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10);
          boreGeo.rotateX(Math.PI / 2);
          boreGeo.translate(px, spec.bodyClearance + 0.06, -spec.length * 0.5 - 0.145);
          const pipe = new THREE.Mesh(pipeGeo, chromeMat);
          const bore = new THREE.Mesh(boreGeo, boreMat);
          this.bodyGroup.add(pipe, bore);
          register(pipe);
          register(bore);
          this.disposables.push(pipeGeo, boreGeo);
        }
      }
      // Subtle angled roof radio antenna with mast base boot (baked into local space for roof crush!)
      if (!spec.isHypercar && !spec.isTruck) {
        const antBaseGeo = new THREE.CylinderGeometry(0.022, 0.032, 0.045, 8);
        antBaseGeo.translate(spec.width * 0.22, spec.cabinHeight + 0.015, spec.cabinStartZ + 0.24);
        const antBase = new THREE.Mesh(antBaseGeo, darkTrimMat);
        const antGeo = new THREE.CylinderGeometry(0.007, 0.011, 0.58, 6);
        antGeo.rotateX(-0.35);
        antGeo.translate(spec.width * 0.22, spec.cabinHeight + 0.24, spec.cabinStartZ + 0.20);
        const ant = new THREE.Mesh(antGeo, darkTrimMat);
        this.bodyGroup.add(antBase, ant);
        register(antBase);
        register(ant);
        this.disposables.push(antBaseGeo, antGeo);
      }
    }

    // Realistic composite wheels with rounded Lathe sidewalls, rim-protector lips,
    // true hollow concave alloy barrels (open spokes reveal rotors & calipers!), lug nuts & coilovers.
    const rimRadius =
      spec.wheelRadius *
      (spec.isHypercar
        ? 0.72
        : spec.isCoupe
          ? 0.65
          : spec.isPickup || spec.isSuv || spec.isVan || spec.isTruck
            ? 0.56
            : 0.61);
    const tireGeo = createTireLatheGeo(spec.wheelRadius, rimRadius * 0.965, spec.wheelWidth, 36);
    const rimBarrelGeo = createRimBarrelGeo(rimRadius, spec.wheelWidth * 0.98, 32);
    const rimLipGeo = new THREE.TorusGeometry(rimRadius * 0.99, 0.011, 10, 32);
    rimLipGeo.rotateY(Math.PI / 2);
    const discGeo = new THREE.CylinderGeometry(rimRadius * 0.80, rimRadius * 0.80, 0.036, 28);
    discGeo.rotateZ(Math.PI / 2);
    const discHatGeo = new THREE.CylinderGeometry(rimRadius * 0.36, rimRadius * 0.38, 0.056, 20);
    discHatGeo.rotateZ(Math.PI / 2);
    const hubCenterGeo = new THREE.CylinderGeometry(rimRadius * 0.24, rimRadius * 0.27, spec.wheelWidth * 0.28, 18);
    hubCenterGeo.rotateZ(Math.PI / 2);
    const lugGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.044, 6);
    lugGeo.rotateZ(Math.PI / 2);
    const valveGeo = new THREE.CylinderGeometry(0.0055, 0.0065, 0.028, 6);
    const spokeGeo = new THREE.BoxGeometry(0.044, rimRadius * 0.74, 0.046);
    const caliperGeo = createRoundedBoxGeo(0.088, spec.isHypercar ? 0.21 : 0.165, 0.115, 0.02, 2);
    const strutGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.38, 10);
    const shockBodyGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.20, 10);
    const coilGeo = createCoilSpringGeo(0.056, 0.27, 4.5, 0.011);
    const ctrlArmGeo = new THREE.BoxGeometry(0.28, 0.032, 0.068);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd6e0, roughness: 0.20, metalness: 0.90 });
    const barrelDarkMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.38, metalness: 0.78 });
    const discMat = new THREE.MeshStandardMaterial({
      map: textures.brakeRotorMap,
      color: 0xd5dae0,
      emissive: 0xff3b0a,
      emissiveIntensity: 0,
      roughness: 0.30,
      metalness: 0.88,
    });
    this.discMaterial = discMat;
    const caliperMat = new THREE.MeshStandardMaterial({ color: spec.isCoupe || spec.isHypercar ? 0xdc2626 : 0xd97706, roughness: 0.30, metalness: 0.48 });
    const whitewallMat = new THREE.MeshStandardMaterial({ color: 0xe8e5dc, roughness: 0.68, metalness: 0.02 });
    const classicCapGeo = new THREE.SphereGeometry(rimRadius * 0.48, 18, 12);
    classicCapGeo.scale(0.42, 1, 1);
    const whitewallGeo = new THREE.RingGeometry(rimRadius * 1.03, spec.wheelRadius * 0.81, 32);
    const fuchsPetalGeo = new THREE.BoxGeometry(0.048, rimRadius * 0.68, 0.072);
    const steelFaceGeo = new THREE.RingGeometry(rimRadius * 0.24, rimRadius * 0.93, 28);
    const coilMat = new THREE.MeshStandardMaterial({ color: spec.isHypercar || spec.isCoupe ? 0xe11d48 : 0xd97706, roughness: 0.32, metalness: 0.68 });
    this.disposables.push(
      tireGeo,
      rimBarrelGeo,
      rimLipGeo,
      discGeo,
      discHatGeo,
      hubCenterGeo,
      lugGeo,
      valveGeo,
      spokeGeo,
      caliperGeo,
      strutGeo,
      shockBodyGeo,
      coilGeo,
      ctrlArmGeo,
      rimMat,
      barrelDarkMat,
      discMat,
      caliperMat,
      whitewallMat,
      classicCapGeo,
      whitewallGeo,
      fuchsPetalGeo,
      steelFaceGeo,
      coilMat,
    );

    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group();
      const steerGroup = new THREE.Group();
      const spinGroup = new THREE.Group();
      const isLeftSide = i % 2 === 0;
      const outSign = isLeftSide ? 1 : -1;
      const spokeFaceX = outSign * spec.wheelWidth * 0.31;

      const tire = new THREE.Mesh(tireGeo, rubberMat);
      tire.castShadow = true;
      tire.receiveShadow = true;

      const barrel = new THREE.Mesh(rimBarrelGeo, spec.isCoupe || spec.isHypercar ? barrelDarkMat : rimMat);
      const outerLip = new THREE.Mesh(rimLipGeo, chromeMat);
      outerLip.position.x = outSign * spec.wheelWidth * 0.485;
      const innerHub = new THREE.Mesh(hubCenterGeo, barrelDarkMat);
      innerHub.position.x = spokeFaceX - outSign * 0.03;

      // Valve stem protruding inside the outer rim lip
      const valve = new THREE.Mesh(valveGeo, darkTrimMat);
      valve.position.set(outSign * spec.wheelWidth * 0.43, rimRadius * 0.88, 0);

      spinGroup.add(tire, barrel, outerLip, innerHub, valve);

      if (spec.isClassic1934) {
        // 1934 Herbst Patent: open wire/artillery spokes + whitewall + domed chrome hubcap
        const cap = new THREE.Mesh(classicCapGeo, chromeMat);
        cap.position.x = outSign * spec.wheelWidth * 0.45;
        const ww = new THREE.Mesh(whitewallGeo, whitewallMat);
        ww.rotation.y = outSign * Math.PI * 0.5;
        ww.position.x = outSign * spec.wheelWidth * 0.525;
        spinGroup.add(cap, ww);
        for (let s = 0; s < 10; s++) {
          const a = (s / 10) * Math.PI * 2;
          const sp = new THREE.Mesh(spokeGeo, rimMat);
          sp.scale.set(0.55, 1.02, 0.36);
          sp.position.set(spokeFaceX + outSign * 0.03, Math.cos(a) * rimRadius * 0.53, Math.sin(a) * rimRadius * 0.53);
          sp.rotation.x = -a;
          spinGroup.add(sp);
        }
      } else if (spec.isHypercar) {
        // Apex V10 GT: forged open 10-spoke Y-pattern center-lock race wheel + anodized lock nut
        for (let s = 0; s < 10; s++) {
          const a = (s / 10) * Math.PI * 2;
          const lean = s % 2 === 0 ? 0.14 : -0.14;
          const sp = new THREE.Mesh(spokeGeo, aluMat);
          sp.scale.set(0.75, 1.04, 0.52);
          sp.position.set(spokeFaceX + outSign * 0.025, Math.cos(a) * rimRadius * 0.55, Math.sin(a) * rimRadius * 0.55);
          sp.rotation.x = -a + lean;
          spinGroup.add(sp);
        }
        const centerLock = new THREE.Mesh(classicCapGeo, caliperMat);
        centerLock.scale.set(0.72, 0.42, 0.42);
        centerLock.position.x = outSign * spec.wheelWidth * 0.42;
        spinGroup.add(centerLock);
      } else if (spec.isCoupe) {
        // Porsche 930 Turbo: iconic deep-dish open 5-petal Fuchs forged alloy wheel
        for (let s = 0; s < 5; s++) {
          const a = (s / 5) * Math.PI * 2;
          const petal = new THREE.Mesh(fuchsPetalGeo, aluMat);
          petal.position.set(spokeFaceX, Math.cos(a) * rimRadius * 0.54, Math.sin(a) * rimRadius * 0.54);
          petal.rotation.x = -a;
          spinGroup.add(petal);
        }
        const centerCap = new THREE.Mesh(classicCapGeo, barrelDarkMat);
        centerCap.scale.set(0.65, 0.46, 0.46);
        centerCap.position.x = spokeFaceX + outSign * 0.05;
        spinGroup.add(centerCap);
      } else if (spec.isPickup || spec.isSuv || spec.isVan || spec.isTruck) {
        // Deep-dish heavy alloy/steel 4x4 & commercial wheel with open kidney spokes & locking hub
        const spokeCount = spec.isTruck ? 8 : 6;
        for (let s = 0; s < spokeCount; s++) {
          const a = (s / spokeCount) * Math.PI * 2;
          const sp = new THREE.Mesh(fuchsPetalGeo, spec.isTruck ? aluMat : rimMat);
          sp.scale.set(1.05, 0.96, spec.isTruck ? 0.88 : 1.02);
          sp.position.set(spokeFaceX + outSign * 0.02, Math.cos(a) * rimRadius * 0.54, Math.sin(a) * rimRadius * 0.54);
          sp.rotation.x = -a;
          spinGroup.add(sp);
        }
        const hub = new THREE.Mesh(classicCapGeo, chromeMat);
        hub.scale.set(0.88, 0.60, 0.60);
        hub.position.x = spokeFaceX + outSign * 0.07;
        spinGroup.add(hub);
      } else {
        // Sedan / Muscle / Wagon: classic open 5-spoke concave alloy/steel wheel with dish face & chrome cap
        for (let s = 0; s < 5; s++) {
          const a = (s / 5) * Math.PI * 2;
          const sp = new THREE.Mesh(spokeGeo, aluMat);
          sp.scale.set(0.95, 1.0, 1.25);
          sp.position.set(spokeFaceX + outSign * 0.03, Math.cos(a) * rimRadius * 0.54, Math.sin(a) * rimRadius * 0.54);
          sp.rotation.x = -a;
          spinGroup.add(sp);
        }
        const faceRing = new THREE.Mesh(steelFaceGeo, aluMat);
        faceRing.rotation.y = outSign * Math.PI * 0.5;
        faceRing.position.x = spokeFaceX - outSign * 0.025;
        faceRing.scale.set(0.62, 0.62, 1);
        const cap = new THREE.Mesh(classicCapGeo, chromeMat);
        cap.scale.set(0.62, 0.56, 0.56);
        cap.position.x = spokeFaceX + outSign * 0.06;
        spinGroup.add(faceRing, cap);
      }

      // Ventilated cross-drilled brake rotor disc + center hat clearly visible THROUGH open spokes!
      const rotor = new THREE.Mesh(discGeo, discMat);
      rotor.position.x = -outSign * spec.wheelWidth * 0.14;
      const rotorHat = new THREE.Mesh(discHatGeo, barrelDarkMat);
      rotorHat.position.x = -outSign * spec.wheelWidth * 0.12;
      spinGroup.add(rotor, rotorHat);

      // Ring of real chrome hex lug nuts (5 on passenger cars, 8 on semi-truck)
      if (!spec.isHypercar) {
        const lugCount = spec.isTruck ? 8 : 5;
        for (let ln = 0; ln < lugCount; ln++) {
          const la = (ln / lugCount) * Math.PI * 2;
          const lug = new THREE.Mesh(lugGeo, chromeMat);
          lug.position.set(
            spokeFaceX + outSign * 0.055,
            Math.cos(la) * rimRadius * 0.31,
            Math.sin(la) * rimRadius * 0.31,
          );
          spinGroup.add(lug);
        }
      }

      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.set(-outSign * spec.wheelWidth * 0.14, 0.05, -rimRadius * 0.58);

      // Realistic coilover suspension strut + shock body + helical coil spring + lower control arm
      const strut = new THREE.Mesh(strutGeo, chromeMat);
      strut.position.set(-outSign * 0.13, 0.21, 0);
      const shockBody = new THREE.Mesh(shockBodyGeo, darkTrimMat);
      shockBody.position.set(0, -0.07, 0);
      const coil = new THREE.Mesh(coilGeo, coilMat);
      coil.position.set(0, 0.01, 0);
      strut.add(shockBody, coil);
      this.suspArmMeshes.push(strut);

      const ctrlArm = new THREE.Mesh(ctrlArmGeo, chassisMetalMat);
      ctrlArm.position.set(-outSign * 0.18, -0.08, 0);

      // True 6x4 twin dual drive tires on rear tandem axles (inner tire + hollow rim inside hub)
      if (spec.isTruck && i >= 2) {
        const innerOffset = -outSign * (spec.wheelWidth * 1.06);
        const innerTire = new THREE.Mesh(tireGeo, rubberMat);
        innerTire.castShadow = true;
        innerTire.receiveShadow = true;
        innerTire.position.x = innerOffset;
        const innerRim = new THREE.Mesh(rimBarrelGeo, aluMat);
        innerRim.position.x = innerOffset;
        spinGroup.add(innerTire, innerRim);
      }

      steerGroup.add(spinGroup, caliper);
      pivot.add(steerGroup, strut, ctrlArm);
      this.root.add(pivot);
      this.wheelPivots.push(pivot);
      this.wheelSteerGroups.push(steerGroup);
      this.wheelSpinMeshes.push(spinGroup);

      // Extra middle tandem drive axle pair for 6x4 Semi-Tractor
      if (spec.isTruck && i >= 2) {
        const tPivot = new THREE.Group();
        const tSpin = spinGroup.clone();
        const tStrut = new THREE.Mesh(strutGeo, chromeMat);
        tStrut.position.set(-outSign * 0.13, 0.21, 0);
        const tCoil = new THREE.Mesh(coilGeo, coilMat);
        tStrut.add(tCoil);
        tPivot.add(tSpin, tStrut);
        this.root.add(tPivot);
        this.tandemWheelPivots.push(tPivot);
        this.tandemWheelSpinMeshes.push(tSpin);
      }
    }

    // Live Tire Force Vector Arrows (X-Ray mode B)
    this.forceDebugGroup.visible = false;
    const arrowMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false });
    this.disposables.push(arrowMat);
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(0, 0, 1),
      ]);
      const line = new THREE.Line(geo, arrowMat);
      line.renderOrder = 14;
      this.forceArrows.push(line);
      this.forceDebugGroup.add(line);
      this.disposables.push(geo);
    }
    this.root.add(this.forceDebugGroup);

    // Soft contact shadow plane grounded directly beneath car
    const shadowGeo = new THREE.PlaneGeometry(spec.width * 1.48, spec.length * 1.24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadowMap,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    this.contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.disposables.push(shadowGeo, shadowMat);

    // Freeze local matrices of all static/deformable sub-meshes inside bodyGroup
    // (their vertex positions deform in local space; their Object3D transforms never change)
    this.bodyGroup.traverse((obj) => {
      if (obj === this.bodyGroup || obj === this.steeringWheelPivot || obj === this.windupKeyPivot) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
  }

  public setPaint(paint: PaintFinish): void {
    this.paintMaterial.color.setHex(paint.hex);
    this.paintMaterial.metalness = paint.metalness;
    this.paintMaterial.roughness = paint.roughness;
    this.paintMaterial.clearcoat = paint.clearcoat;
  }

  public updateSteeringWheel(angleRad: number): void {
    this.steeringWheelPivot.rotation.z = -angleRad * 4.5;
  }

  public updateClassicDetails(forwardSpeed: number, dt: number): void {
    if (this.windupKeyPivot) {
      this.windupKeyPivot.rotation.x += forwardSpeed * 0.28 * dt;
    }
  }

  public updateForceVectors(
    visible: boolean,
    origins: Array<[number, number, number]>,
    localForces: Array<[number, number, number]>,
  ): void {
    this.forceDebugGroup.visible = visible;
    if (!visible) return;
    for (let i = 0; i < 4; i++) {
      const attr = this.forceArrows[i].geometry.attributes.position as THREE.BufferAttribute;
      const [ox, oy, oz] = origins[i];
      const [fx, fy, fz] = localForces[i];
      const scale = 0.00028;
      attr.setXYZ(0, ox, oy, oz);
      attr.setXYZ(1, ox + fx * scale, oy + fy * scale, oz + fz * scale);
      attr.needsUpdate = true;
    }
  }

  private readonly _invCarQuat = new THREE.Quaternion();
  private readonly _vWorld = new THREE.Vector3();
  private readonly _upLocal = new THREE.Vector3();

  public syncDeformation(
    lattice: SoftBodyLattice,
    recomputeNormals = true,
    groundHeightFn?: (wx: number, wz: number, refY: number) => number,
    carPos?: THREE.Vector3,
    carQuat?: THREE.Quaternion,
  ): void {
    const nodes = lattice.nodes;
    const hoodStartZ = this.spec.cabinEndZ;
    const hoodLen = Math.max(0.4, this.spec.length * 0.5 - hoodStartZ);
    const hasGroundClamp = Boolean(groundHeightFn && carPos && carQuat);
    if (hasGroundClamp && carQuat) {
      this._invCarQuat.copy(carQuat).invert();
      this._upLocal.set(0, 1, 0).applyQuaternion(this._invCarQuat);
    }
    let maxHoodClamp = 0;

    for (let r = 0; r < this.deformables.length; r++) {
      const rec = this.deformables[r];
      if (rec.isHood && lattice.hoodDetached) continue;
      if (rec.doorIdx !== undefined && lattice.doorsDetached[rec.doorIdx]) continue;

      const doorLoose = rec.doorIdx !== undefined ? lattice.doorLooseness[rec.doorIdx] : 0;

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
        let extraX = 0;
        let extraY = 0;
        let extraZ = 0;

        if (rec.isHood && lattice.hoodPop > 0.02) {
          const u = THREE.MathUtils.clamp((bz - hoodStartZ) / hoodLen, 0, 1);
          const tent = Math.sin(u * Math.PI);
          extraY = tent * lattice.hoodPop * 0.72 + u * lattice.hoodPop * 0.14;
          extraZ = -tent * lattice.hoodPop * 0.08;
        }
        if (doorLoose > 0.12) {
          const side = bx >= 0 ? 1 : -1;
          extraX = side * doorLoose * 0.045;
          extraY -= doorLoose * 0.02;
        }
        if (strain > 0.25 && rec.hasVertexColors) {
          extraY += Math.sin(bz * 18 + bx * 11) * strain * 0.02;
        }

        let lx = bx + dx + extraX;
        let ly = by + dy + extraY;
        let lz = bz + dz + extraZ;

        // Prevent bent hood / protruding panel vertices from ever passing through the floor when flipped!
        if (hasGroundClamp && (rec.isHood || doorLoose > 0.12) && groundHeightFn && carPos && carQuat) {
          this._vWorld.set(lx, ly, lz).applyQuaternion(carQuat).add(carPos);
          const minY = groundHeightFn(this._vWorld.x, this._vWorld.z, this._vWorld.y + 0.5) + 0.024;
          if (this._vWorld.y < minY) {
            const pen = minY - this._vWorld.y;
            lx += this._upLocal.x * pen;
            ly += this._upLocal.y * pen;
            lz += this._upLocal.z * pen;
            if (rec.isHood && pen > maxHoodClamp) {
              maxHoodClamp = pen;
            }
          }
        }

        arr[o] = lx;
        arr[o + 1] = ly;
        arr[o + 2] = lz;

        if (colAttr) {
          const shade = 1.0 - strain * 0.22;
          colAttr.setXYZ(v, shade, shade * (1 - strain * 0.04), shade * (1 - strain * 0.06));
        }
      }

      posAttr.needsUpdate = true;
      if (colAttr) colAttr.needsUpdate = true;
      if (recomputeNormals) {
        rec.mesh.geometry.computeVertexNormals();
      }
    }

    // Gradually flatten popped hood buckle permanently when resting upside down on the asphalt
    if (maxHoodClamp > 0.05 && lattice.hoodPop > 0.05) {
      lattice.hoodPop = Math.max(0.05, lattice.hoodPop - Math.min(0.18, maxHoodClamp * 0.22));
    }

    this.frontBumperGroup.visible = !lattice.bumperDetachFront;
    this.rearBumperGroup.visible = !lattice.bumperDetachRear;
    this.hoodGroup.visible = !lattice.hoodDetached;
    for (let d = 0; d < this.doorGroups.length; d++) {
      this.doorGroups[d].visible = !lattice.doorsDetached[d];
    }
    this.glassCrackMat.opacity = Math.min(0.92, lattice.windshieldCrack);
    for (let w = 0; w < 4; w++) {
      this.wheelSpinMeshes[w].visible = !lattice.wheelsDetached[w];
    }
  }

  public updateLights(braking: boolean, reversing: boolean, lattice: SoftBodyLattice): void {
    for (let i = 0; i < 2; i++) {
      if (this.headlightMaterials[i]) {
        this.headlightMaterials[i].emissiveIntensity = lattice.headlightsBroken[i] ? 0 : 1.5;
      }
      if (this.brakeLightMaterials[i]) {
        this.brakeLightMaterials[i].emissiveIntensity = lattice.taillightsBroken[i] ? 0 : braking ? 2.9 : 0.55;
      }
      if (this.reverseLightMaterials[i]) {
        this.reverseLightMaterials[i].emissiveIntensity = lattice.taillightsBroken[i] ? 0 : reversing ? 1.8 : 0;
      }
    }
  }

  public setBrakeHeat(heat: number): void {
    const h = THREE.MathUtils.clamp(heat, 0, 1);
    if (h < 0.08) {
      this.discMaterial.emissiveIntensity = 0;
      return;
    }
    const glow = (h - 0.08) / 0.92;
    this.discMaterial.emissive.setRGB(1.0, 0.14 + glow * 0.42, 0.02 + glow * 0.06);
    this.discMaterial.emissiveIntensity = glow * glow * 3.1;
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
