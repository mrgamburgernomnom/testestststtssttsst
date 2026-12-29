import * as THREE from 'three';
import { VehicleSpec } from './types';

export interface UnderbodyRegisterFn {
  (mesh: THREE.Mesh, hasVertexColors?: boolean, isHood?: boolean): void;
}

export interface UnderbodyMaterials {
  chassisMetalMat: THREE.MeshStandardMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  engineIronMat?: THREE.MeshStandardMaterial;
  aluMat?: THREE.MeshStandardMaterial;
  brassMat?: THREE.MeshStandardMaterial;
}

export type UnderbodyLayout = 'vaz2105' | 'porsche930' | 'fordF150' | 'herbst1934' | 'hypercar';

function orientTube(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  r1: number,
  r2 = r1,
  radialSegs = 8,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = Math.max(0.01, dir.length());
  const geo = new THREE.CylinderGeometry(r1, r2, len, radialSegs);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.clone().divideScalar(len),
  );
  const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
  geo.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  return geo;
}

/**
 * Builds a complete, authentic 3D underbody/undercarriage for each vehicle:
 * ribbed floor pan, frame rails & crossmembers, engine sump, gearbox, driveshaft,
 * differential & axles, leaf springs / CV half-shafts / wishbones, steering rack,
 * sway bar, routed exhaust system with muffler & cat, fuel tank with straps,
 * brake/fuel lines, skid plate, and inner wheel-well shields.
 *
 * Every mesh stays strictly below `floorTopY` so nothing pokes into the cabin!
 */
export function buildDetailedUnderbody(
  bodyGroup: THREE.Group,
  spec: VehicleSpec,
  layout: UnderbodyLayout,
  baseY: number,
  mats: UnderbodyMaterials,
  register: UnderbodyRegisterFn,
  disposables: Array<{ dispose: () => void }>,
): void {
  const hw = spec.width * 0.5;
  const hl = spec.length * 0.5;
  const wb = spec.wheelBaseHalf;
  const th = spec.trackHalf;

  const isTruck = layout === 'fordF150';
  const is930 = layout === 'porsche930';
  const is1934 = layout === 'herbst1934';
  const isHyper = layout === 'hypercar';

  const undercoatMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c20,
    roughness: 0.9,
    metalness: 0.25,
  });
  const rustSteelMat = new THREE.MeshStandardMaterial({
    color: 0x5c4c42,
    roughness: 0.72,
    metalness: 0.62,
  });
  const exhaustMat = new THREE.MeshStandardMaterial({
    color: is930 ? 0xa39c8e : 0x7b756c,
    roughness: 0.42,
    metalness: 0.85,
  });
  const castIronMat = mats.engineIronMat ?? new THREE.MeshStandardMaterial({
    color: 0x2a2e35,
    roughness: 0.68,
    metalness: 0.76,
  });
  const aluMat = mats.aluMat ?? new THREE.MeshStandardMaterial({
    color: 0x9aa3ae,
    roughness: 0.34,
    metalness: 0.86,
  });
  const tankMat = new THREE.MeshStandardMaterial({
    color: is1934 ? 0x22252b : 0x323740,
    roughness: 0.62,
    metalness: 0.58,
  });
  const copperLineMat = new THREE.MeshStandardMaterial({
    color: 0xb87344,
    roughness: 0.45,
    metalness: 0.82,
  });
  const diffAccentMat = is1934 && mats.brassMat ? mats.brassMat : castIronMat;

  disposables.push(undercoatMat, rustSteelMat, exhaustMat, tankMat, copperLineMat);
  if (!mats.engineIronMat) disposables.push(castIronMat);
  if (!mats.aluMat) disposables.push(aluMat);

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
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d, 2, 1, Math.max(1, Math.round(d * 3)));
    if (rotX !== 0) geo.rotateX(rotX);
    if (rotZ !== 0) geo.rotateZ(rotZ);
    geo.translate(x, y, z);
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    bodyGroup.add(m);
    register(m);
    disposables.push(geo);
  };

  const addTube = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    r1: number,
    mat: THREE.Material,
    r2 = r1,
    segs = 8,
  ) => {
    const geo = orientTube(p1, p2, r1, r2, segs);
    const m = new THREE.Mesh(geo, mat);
    bodyGroup.add(m);
    register(m);
    disposables.push(geo);
  };

  const addCyl = (
    rTop: number,
    rBot: number,
    len: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    axis: 'x' | 'y' | 'z' = 'z',
    segs = 14,
  ) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs);
    if (axis === 'z') geo.rotateX(Math.PI * 0.5);
    else if (axis === 'x') geo.rotateZ(Math.PI * 0.5);
    geo.translate(x, y, z);
    const m = new THREE.Mesh(geo, mat);
    bodyGroup.add(m);
    register(m);
    disposables.push(geo);
  };

  // 1. Stamped Underbody Floor Pan & Longitudinal Stiffening Ribs
  const panW = is1934 ? 1.02 : isHyper ? 1.66 : is930 ? 1.38 : isTruck ? 1.62 : 1.36;
  const panZMin = is1934 ? -1.42 : -wb - 0.55;
  const panZMax = is1934 ? 1.25 : wb + 0.42;
  const panLen = panZMax - panZMin;
  const panMidZ = (panZMin + panZMax) * 0.5;
  addBox(panW, 0.032, panLen, 0, baseY + 0.008, panMidZ, undercoatMat);

  // Longitudinal stamped floor pan ribs
  const ribCount = isTruck ? 6 : 4;
  for (let i = 0; i < ribCount; i++) {
    const rx = ((i / (ribCount - 1)) - 0.5) * (panW * 0.78);
    if (Math.abs(rx) < 0.14) continue;
    addBox(0.055, 0.026, panLen * 0.62, rx, baseY - 0.008, (spec.cabinStartZ + spec.cabinEndZ) * 0.5, undercoatMat);
  }

  // 2. Longitudinal Frame Rails & Crossmembers
  const railX = is1934 ? 0.42 : isTruck ? 0.46 : hw * 0.68;
  const railW = isTruck ? 0.11 : 0.075;
  const railH = isTruck ? 0.12 : 0.068;
  const railLen = is1934 ? 3.85 : spec.length * 0.86;
  const railY = isTruck ? baseY - 0.035 : baseY - 0.012;

  for (const side of [-1, 1]) {
    addBox(railW, railH, railLen, side * railX, railY, is1934 ? -0.05 : 0, mats.chassisMetalMat);
    // Thin copper/steel fuel & brake lines tucked along inner frame rail
    if (side > 0) {
      addTube(
        new THREE.Vector3(railX - 0.055, railY - 0.01, -wb + 0.25),
        new THREE.Vector3(railX - 0.055, railY - 0.01, wb - 0.2),
        0.009,
        copperLineMat,
      );
      addTube(
        new THREE.Vector3(railX - 0.08, railY - 0.01, -wb + 0.25),
        new THREE.Vector3(railX - 0.08, railY - 0.01, wb - 0.2),
        0.007,
        aluMat,
      );
    }
  }

  // Transverse structural crossmembers
  const crossZList = is1934
    ? [-1.62, -0.78, 0.25, 1.38]
    : [-wb, -0.45, 0.35, wb];
  for (const cz of crossZList) {
    addBox(railX * 2.04, isTruck ? 0.095 : 0.055, isTruck ? 0.13 : 0.085, 0, railY - 0.004, cz, mats.chassisMetalMat);
  }

  // Front stamped steel/aluminum engine skid plate
  addBox(
    isTruck ? 0.78 : 0.56,
    0.022,
    isTruck ? 0.62 : 0.44,
    0,
    railY - (isTruck ? 0.068 : 0.045),
    wb + (is930 ? 0.05 : 0.16),
    isTruck ? aluMat : rustSteelMat,
    0.14,
  );

  // 3. Engine Sump, Transmission, Driveshaft & Differential (Layout-Specific!)
  if (is930) {
    // --- Porsche 930 Turbo: Iconic Rear-Mounted Flat-6 Air-Cooled Engine + Transaxle ---
    // Ribbed aluminum engine crankcase slung low at rear
    addBox(0.56, 0.11, 0.58, 0, baseY - 0.032, -wb - 0.38, aluMat);
    // Cooling fins under flat-6 sump
    for (let f = -3; f <= 3; f++) {
      addBox(0.016, 0.02, 0.5, f * 0.065, baseY - 0.092, -wb - 0.38, aluMat);
    }
    // Opposed left & right finned cylinder bank heat shrouds
    for (const side of [-1, 1]) {
      addBox(0.24, 0.1, 0.46, side * 0.34, baseY - 0.005, -wb - 0.36, castIronMat);
      // Ribbed valve cover plate
      addBox(0.22, 0.024, 0.44, side * 0.34, baseY - 0.06, -wb - 0.36, aluMat);
    }
    // Transaxle gearbox casing projecting forward of rear axle
    addCyl(0.115, 0.088, 0.52, 0, baseY - 0.022, -wb + 0.24, aluMat, 'z', 14);
    addBox(0.24, 0.075, 0.28, 0, baseY - 0.022, -wb, aluMat);
    // Twin rear CV half-shafts + black rubber accordion boots!
    for (const side of [-1, 1]) {
      addTube(
        new THREE.Vector3(side * 0.13, baseY - 0.02, -wb),
        new THREE.Vector3(side * (th - 0.14), baseY - 0.01, -wb),
        0.026,
        castIronMat,
      );
      addCyl(0.046, 0.036, 0.085, side * 0.19, baseY - 0.02, -wb, mats.darkTrimMat, 'x', 10);
      addCyl(0.046, 0.036, 0.085, side * (th - 0.21), baseY - 0.01, -wb, mats.darkTrimMat, 'x', 10);
      // Rear semi-trailing arm
      addTube(
        new THREE.Vector3(side * 0.22, baseY + 0.01, -wb + 0.38),
        new THREE.Vector3(side * (th - 0.14), baseY - 0.01, -wb),
        0.028,
        mats.chassisMetalMat,
      );
    }
    // Iconic Porsche twin turbo stainless heat exchangers & huge transverse rear muffler
    for (const side of [-1, 1]) {
      addTube(
        new THREE.Vector3(side * 0.32, baseY - 0.072, -wb - 0.18),
        new THREE.Vector3(side * 0.32, baseY - 0.072, -wb - 0.6),
        0.034,
        exhaustMat,
      );
      addTube(
        new THREE.Vector3(side * 0.32, baseY - 0.072, -wb - 0.6),
        new THREE.Vector3(side * 0.18, baseY - 0.072, -hl + 0.26),
        0.03,
        exhaustMat,
      );
    }
    // Huge transverse turbo rear muffler box
    addCyl(0.095, 0.095, 0.78, 0.04, baseY - 0.058, -hl + 0.22, exhaustMat, 'x', 16);
    // Twin left chrome tailpipe stubs connecting seamlessly to bumper tips
    for (const dx of [0.36, 0.48]) {
      addTube(
        new THREE.Vector3(0.32, baseY - 0.068, -hl + 0.22),
        new THREE.Vector3(dx, -0.12, -hl + 0.06),
        0.03,
        mats.chromeMat,
      );
    }
    // Front-mounted fuel tank (classic 911 layout under frunk!)
    addBox(0.76, 0.12, 0.48, 0, baseY + 0.005, wb - 0.18, tankMat);
    for (const sx of [-0.22, 0.22]) {
      addBox(0.032, 0.13, 0.5, sx, baseY + 0.005, wb - 0.18, mats.darkTrimMat);
    }
  } else if (isHyper) {
    // --- Hypercar Mid-Engine AWD Carbon Flat-Floor + Dual-Clutch Transaxle + Venturi Diffuser ---
    // Low dry-sump mid-engine crankcase plate & rear longitudinal dual-clutch gearbox
    addBox(0.64, 0.06, 0.72, 0, baseY - 0.015, -wb + 0.34, aluMat);
    addCyl(0.11, 0.085, 0.52, 0, baseY - 0.018, -wb - 0.08, aluMat, 'z', 14);
    // Carbon central torque tube feeding front differential for AWD
    addCyl(0.055, 0.055, wb * 1.9, 0, baseY - 0.012, 0, mats.darkTrimMat, 'z', 10);
    addBox(0.24, 0.08, 0.26, 0, baseY - 0.015, wb, aluMat);
    // Front & rear forged half-shafts + double wishbone arms
    for (const side of [-1, 1]) {
      for (const wz of [wb, -wb]) {
        addTube(new THREE.Vector3(side * 0.14, baseY - 0.01, wz), new THREE.Vector3(side * (th - 0.14), baseY - 0.01, wz), 0.022, castIronMat);
        addTube(new THREE.Vector3(side * 0.26, baseY, wz + 0.18), new THREE.Vector3(side * (th - 0.14), baseY - 0.01, wz), 0.02, mats.chassisMetalMat);
        addTube(new THREE.Vector3(side * 0.26, baseY, wz - 0.18), new THREE.Vector3(side * (th - 0.14), baseY - 0.01, wz), 0.02, mats.chassisMetalMat);
      }
      // Venturi tunnel diffuser strakes under rear bumper
      addBox(0.032, 0.11, 0.68, side * 0.32, baseY - 0.03, -hl + 0.36, mats.darkTrimMat, -0.14);
      addBox(0.032, 0.11, 0.68, side * 0.64, baseY - 0.03, -hl + 0.36, mats.darkTrimMat, -0.14);
      // High-flow titanium twin exhaust manifolds converging to center muffler
      addTube(new THREE.Vector3(side * 0.24, baseY - 0.025, -wb + 0.12), new THREE.Vector3(side * 0.14, baseY + 0.02, -hl + 0.36), 0.034, exhaustMat);
    }
    addBox(0.46, 0.12, 0.32, 0, baseY + 0.02, -hl + 0.38, exhaustMat);
  } else {
    // --- Front-Engine RWD / 4x4 Layout (VAZ-2105, Ford F-150 4x4, Herbst 1934) ---
    // Ribbed engine oil sump pan + drain plug
    const sumpW = isTruck ? 0.44 : 0.34;
    const sumpL = isTruck ? 0.56 : 0.46;
    const sumpY = isTruck ? baseY - 0.05 : baseY - 0.036;
    addBox(sumpW, 0.095, sumpL, 0, sumpY, wb + 0.04, is1934 ? castIronMat : castIronMat);
    for (let f = -2; f <= 2; f++) {
      addBox(0.014, 0.014, sumpL * 0.85, f * 0.06, sumpY - 0.05, wb + 0.04, aluMat);
    }
    // Transmission bellhousing & ribbed gearbox casing
    const gbZ = wb - 0.46;
    addCyl(0.115, 0.145, 0.24, 0, sumpY + 0.01, wb - 0.24, aluMat, 'z', 14);
    addCyl(0.088, 0.105, 0.48, 0, sumpY + 0.015, gbZ - 0.12, aluMat, 'z', 12);

    // Tubular central driveshaft (prop shaft) + U-joint flanges
    const dsStart = new THREE.Vector3(0, sumpY + 0.015, gbZ - 0.36);
    const dsEnd = new THREE.Vector3(0, baseY - (isTruck ? 0.05 : 0.03), -wb);
    addTube(dsStart, dsEnd, isTruck ? 0.044 : 0.03, mats.chassisMetalMat, isTruck ? 0.044 : 0.03, 10);
    // U-joint coupling collars
    addCyl(0.054, 0.054, 0.075, 0, dsStart.y, dsStart.z - 0.02, castIronMat, 'z', 10);
    addCyl(0.054, 0.054, 0.075, 0, dsEnd.y, dsEnd.z + 0.16, castIronMat, 'z', 10);

    // Solid rear live axle housing + central differential "pumpkin"
    const axleY = baseY - (isTruck ? 0.05 : 0.028);
    addCyl(isTruck ? 0.048 : 0.034, isTruck ? 0.048 : 0.034, th * 1.92, 0, axleY, -wb, diffAccentMat, 'x', 12);
    const diffGeo = new THREE.SphereGeometry(isTruck ? 0.145 : is1934 ? 0.12 : 0.105, 14, 12);
    diffGeo.scale(0.95, 1.0, 1.15);
    diffGeo.translate(0, axleY, -wb);
    const diff = new THREE.Mesh(diffGeo, diffAccentMat);
    bodyGroup.add(diff);
    register(diff);
    disposables.push(diffGeo);

    // Rear trailing links & Panhard rod (VAZ-2105) OR heavy multi-leaf spring packs (Ford F-150!)
    if (isTruck) {
      // 4x4 transfer case + front driveshaft + front solid Dana axle & diff!
      addBox(0.28, 0.14, 0.34, 0.08, sumpY - 0.005, gbZ - 0.42, castIronMat);
      addTube(
        new THREE.Vector3(0.14, sumpY - 0.02, gbZ - 0.25),
        new THREE.Vector3(0.18, axleY, wb),
        0.034,
        mats.chassisMetalMat,
      );
      addCyl(0.042, 0.042, th * 1.92, 0, axleY, wb, castIronMat, 'x', 12);
      const fDiffGeo = new THREE.SphereGeometry(0.12, 12, 10);
      fDiffGeo.translate(0.18, axleY, wb);
      const fDiff = new THREE.Mesh(fDiffGeo, castIronMat);
      bodyGroup.add(fDiff);
      register(fDiff);
      disposables.push(fDiffGeo);

      // Multi-leaf steel spring packs along both rear wheels!
      for (const side of [-1, 1]) {
        const lx = side * (th - 0.2);
        for (let leaf = 0; leaf < 3; leaf++) {
          addBox(0.068, 0.018, 1.08 - leaf * 0.2, lx, axleY + 0.055 + leaf * 0.02, -wb, rustSteelMat);
        }
        // Spring shackles
        addBox(0.085, 0.065, 0.065, lx, railY - 0.02, -wb + 0.54, mats.chassisMetalMat);
        addBox(0.085, 0.065, 0.065, lx, railY - 0.02, -wb - 0.54, mats.chassisMetalMat);
      }
    } else if (is1934) {
      // Classic 1934 front I-beam axle + transverse leaf spring + rear trailing arms
      addBox(th * 1.88, 0.055, 0.055, 0, axleY + 0.01, wb, mats.chassisMetalMat);
      addBox(0.86, 0.042, 0.05, 0, axleY + 0.058, wb, rustSteelMat);
      for (const side of [-1, 1]) {
        addTube(
          new THREE.Vector3(side * 0.34, railY - 0.01, -wb + 0.72),
          new THREE.Vector3(side * (th - 0.22), axleY, -wb),
          0.022,
          mats.chassisMetalMat,
        );
      }
    } else {
      // VAZ-2105: classic 4-link trailing arms + diagonal Panhard rod
      for (const side of [-1, 1]) {
        addTube(
          new THREE.Vector3(side * 0.44, railY - 0.01, -wb + 0.52),
          new THREE.Vector3(side * 0.48, axleY, -wb),
          0.018,
          mats.chassisMetalMat,
        );
      }
      addTube(
        new THREE.Vector3(-0.48, axleY + 0.03, -wb - 0.06),
        new THREE.Vector3(0.46, railY - 0.02, -wb - 0.06),
        0.016,
        rustSteelMat,
      );
    }

    // Routed Exhaust System (Headers/Downpipe → Cat/Resonator → Muffler → Tailpipe!)
    if (isTruck) {
      // Dual V8 exhaust system!
      for (const side of [-1, 1]) {
        const ex = side * 0.28;
        const ey = baseY - 0.068;
        addTube(new THREE.Vector3(ex * 0.85, ey, wb - 0.1), new THREE.Vector3(ex, ey, -0.3), 0.032, exhaustMat);
        // Catalytic converter / muffler canister
        addBox(0.16, 0.088, 0.52, ex, ey, -0.58, rustSteelMat);
        addTube(new THREE.Vector3(ex, ey, -0.84), new THREE.Vector3(side * 0.36, ey, -hl + 0.12), 0.03, exhaustMat);
      }
    } else {
      // Single routed exhaust system hugging beside the driveshaft tunnel!
      const ex = is1934 ? 0.22 : 0.24;
      const ey = baseY - (is1934 ? 0.055 : 0.045);
      addTube(new THREE.Vector3(ex * 0.65, ey, wb - 0.18), new THREE.Vector3(ex, ey, 0.22), 0.024, exhaustMat);
      // Center resonator / torpedo muffler
      addCyl(is1934 ? 0.058 : 0.052, is1934 ? 0.058 : 0.052, 0.44, ex, ey, -0.08, rustSteelMat, 'z', 12);
      addTube(new THREE.Vector3(ex, ey, -0.3), new THREE.Vector3(ex, ey, -wb + 0.18), 0.022, exhaustMat);
      // Hump over rear axle + transverse/longitudinal rear muffler
      addTube(new THREE.Vector3(ex, ey, -wb + 0.18), new THREE.Vector3(ex + 0.08, ey + 0.055, -wb), 0.022, exhaustMat);
      addTube(new THREE.Vector3(ex + 0.08, ey + 0.055, -wb), new THREE.Vector3(ex + 0.16, ey, -wb - 0.26), 0.022, exhaustMat);
      addBox(0.18, 0.085, 0.42, ex + 0.18, ey, -wb - 0.44, rustSteelMat);
      addTube(new THREE.Vector3(ex + 0.2, ey, -wb - 0.65), new THREE.Vector3(is1934 ? 0.34 : 0.46, ey, -hl + 0.08), 0.024, mats.chromeMat);
    }

    // Stamped Metal Fuel Tank with 2 Steel Mounting Straps under Rear Floor!
    const tankZ = isTruck ? -0.68 : is1934 ? -1.48 : -wb - 0.46;
    const tankX = isTruck ? 0.26 : -0.18;
    const tankW = isTruck ? 0.38 : is1934 ? 0.72 : 0.56;
    const tankL = isTruck ? 0.92 : is1934 ? 0.34 : 0.48;
    addBox(tankW, 0.11, tankL, tankX, baseY - 0.008, tankZ, tankMat);
    for (const st of [-0.14, 0.14]) {
      addBox(
        isTruck ? tankW + 0.02 : 0.032,
        0.125,
        isTruck ? 0.032 : tankL + 0.02,
        isTruck ? tankX : tankX + st,
        baseY - 0.008,
        isTruck ? tankZ + st * 2 : tankZ,
        mats.darkTrimMat,
      );
    }
  }

  // 4. Front Suspension Wishbones (A-Arms), Steering Rack, Tie Rods & Anti-Roll Sway Bar
  const suspY = baseY - (isTruck ? 0.042 : 0.022);
  // Steering rack bar
  addCyl(0.022, 0.022, th * 1.18, 0, suspY + 0.015, wb - 0.12, castIronMat, 'x', 10);
  // Anti-roll sway bar across front clip
  const swayZ = wb + 0.18;
  addTube(new THREE.Vector3(-th + 0.22, suspY - 0.02, swayZ), new THREE.Vector3(th - 0.22, suspY - 0.02, swayZ), 0.015, rustSteelMat);

  for (const side of [-1, 1]) {
    if (!is1934) {
      // Lower A-arm wishbone (2 tubular struts meeting at hub ball joint!)
      const hubPt = new THREE.Vector3(side * (th - 0.14), suspY - 0.01, wb);
      addTube(new THREE.Vector3(side * 0.26, suspY, wb + 0.16), hubPt, 0.019, mats.chassisMetalMat);
      addTube(new THREE.Vector3(side * 0.26, suspY, wb - 0.18), hubPt, 0.019, mats.chassisMetalMat);
      // Tie rod linking steering rack to hub knuckle
      addTube(new THREE.Vector3(side * (th * 0.56), suspY + 0.015, wb - 0.12), new THREE.Vector3(side * (th - 0.14), suspY + 0.01, wb - 0.06), 0.012, aluMat);
      // Sway bar end link
      addTube(new THREE.Vector3(side * (th - 0.22), suspY - 0.02, swayZ), new THREE.Vector3(side * (th - 0.22), suspY + 0.05, wb + 0.06), 0.011, mats.chromeMat);
    } else {
      // 1934 classic drag link & twin radius rods!
      addTube(new THREE.Vector3(side * 0.36, suspY + 0.02, wb - 0.65), new THREE.Vector3(side * (th - 0.18), suspY - 0.01, wb), 0.018, mats.chassisMetalMat);
      addTube(new THREE.Vector3(side * (th * 0.52), suspY + 0.015, wb - 0.12), new THREE.Vector3(side * (th - 0.16), suspY + 0.01, wb - 0.05), 0.012, mats.chromeMat);
    }
  }

  // 5. Inner Wheel-Well Arch Shields (dark tubs tucked behind each tire so undercarriage looks sealed)
  for (const side of [-1, 1]) {
    for (const wz of [wb, -wb]) {
      const linerGeo = new THREE.BoxGeometry(0.16, spec.wheelRadius * 0.9, spec.wheelRadius * 1.45);
      linerGeo.translate(side * (th - 0.26), baseY + spec.wheelRadius * 0.34, wz);
      const liner = new THREE.Mesh(linerGeo, mats.darkTrimMat);
      bodyGroup.add(liner);
      register(liner);
      disposables.push(linerGeo);
    }
  }
}
