import * as THREE from 'three';

/**
 * Merges multiple BufferGeometries (position, normal, uv) into a single non-indexed BufferGeometry
 * so multi-tier foliage or composite static parts render in a single draw call.
 */
export function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const nonIndexed = geos.map((src) => {
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    totalVerts += g.attributes.position.count;
    return g;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of nonIndexed) {
    const p = g.attributes.position.array as Float32Array;
    const n = g.attributes.normal.array as Float32Array;
    const u = g.attributes.uv.array as Float32Array;
    positions.set(p, offset * 3);
    normals.set(n, offset * 3);
    uvs.set(u, offset * 2);
    offset += g.attributes.position.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return out;
}

/**
 * Multi-tier layered alpine spruce crown merged into a single geometry for zero extra draw calls.
 * Origin sits at the bottom of the trunk (y = 0).
 */
export function createSpruceCrownGeo(baseRadius = 2.0, totalHeight = 7.4, baseY = 1.6): THREE.BufferGeometry {
  const tierDefs = [
    { r: baseRadius, h: totalHeight * 0.42, yOff: 0.0, twist: 0 },
    { r: baseRadius * 0.80, h: totalHeight * 0.38, yOff: totalHeight * 0.25, twist: Math.PI / 7 },
    { r: baseRadius * 0.56, h: totalHeight * 0.34, yOff: totalHeight * 0.49, twist: Math.PI / 5 },
    { r: baseRadius * 0.32, h: totalHeight * 0.28, yOff: totalHeight * 0.72, twist: 0.1 },
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const t of tierDefs) {
    const cone = new THREE.ConeGeometry(t.r, t.h, 9, 1);
    cone.rotateY(t.twist);
    // Subtle scalloped lower bough droop for natural silhouette
    const pos = cone.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < -t.h * 0.3) {
        const ang = Math.atan2(pos.getZ(i), pos.getX(i));
        const droop = Math.sin(ang * 4.5 + t.twist * 3) * 0.08 * t.r;
        const flare = 1 + Math.cos(ang * 5 + t.twist) * 0.09;
        pos.setXYZ(i, pos.getX(i) * flare, y + droop, pos.getZ(i) * flare);
      }
    }
    cone.translate(0, baseY + t.yOff + t.h * 0.5, 0);
    cone.computeVertexNormals();
    parts.push(cone);
  }
  const merged = mergeGeometriesSimple(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Craggy, deterministically displaced granite boulder with flattened bottom so it embeds naturally.
 */
export function createBoulderGeo(radius = 1.25, seed = 17): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = Math.sin(x * 1.9 + seed) * Math.cos(y * 1.7 - seed * 0.7) * Math.sin(z * 2.1 + seed * 0.4);
    const n2 = Math.cos(x * 3.1 - z * 2.6 + seed * 1.3) * 0.4;
    const scale = 1 + (n1 * 0.24 + n2 * 0.14);
    let ny = y * scale;
    if (ny < -radius * 0.45) ny = -radius * 0.45 + (ny + radius * 0.45) * 0.25;
    pos.setXYZ(i, x * scale, ny, z * scale);
  }
  const faceted = geo.toNonIndexed();
  geo.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

/**
 * Rounded automotive/prop tire profile via LatheGeometry (axis along X so wheels spin around X).
 */
export function createTireLatheGeo(
  outerR: number,
  rimR: number,
  width: number,
  radialSegs = 36,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shoulderW = hw * 0.88;
  const bulgeW = hw * 1.055;
  const lipR = rimR + (outerR - rimR) * 0.08;
  const midR = rimR + (outerR - rimR) * 0.52;
  const upperMidR = rimR + (outerR - rimR) * 0.84;
  // Closed cross-section with rim-protector lip, rounded sidewall bulge, and crisp flat tread crown
  const pts = [
    new THREE.Vector2(rimR * 0.94, -hw * 0.84),
    new THREE.Vector2(rimR * 1.01, -hw * 0.98),
    new THREE.Vector2(lipR, -hw * 1.035),
    new THREE.Vector2(midR, -bulgeW),
    new THREE.Vector2(upperMidR, -hw * 0.97),
    new THREE.Vector2(outerR * 0.972, -shoulderW),
    new THREE.Vector2(outerR * 0.996, -shoulderW * 0.82),
    new THREE.Vector2(outerR, -shoulderW * 0.55),
    new THREE.Vector2(outerR, shoulderW * 0.55),
    new THREE.Vector2(outerR * 0.996, shoulderW * 0.82),
    new THREE.Vector2(outerR * 0.972, shoulderW),
    new THREE.Vector2(upperMidR, hw * 0.97),
    new THREE.Vector2(midR, bulgeW),
    new THREE.Vector2(lipR, hw * 1.035),
    new THREE.Vector2(rimR * 1.01, hw * 0.98),
    new THREE.Vector2(rimR * 0.94, hw * 0.84),
    new THREE.Vector2(rimR * 0.91, 0),
    new THREE.Vector2(rimR * 0.94, -hw * 0.84),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * True hollow concave automotive alloy rim barrel with stepped polished outer/inner lips
 * so spokes frame real 3D depth with brake rotors & calipers visible behind them!
 */
export function createRimBarrelGeo(
  rimR: number,
  width: number,
  radialSegs = 32,
): THREE.BufferGeometry {
  const hw = width * 0.49;
  const innerR = rimR * 0.86;
  const lipOuterR = rimR * 1.015;
  const pts = [
    new THREE.Vector2(innerR, -hw * 0.94),
    new THREE.Vector2(lipOuterR, -hw),
    new THREE.Vector2(lipOuterR, -hw * 0.88),
    new THREE.Vector2(rimR * 0.94, -hw * 0.78),
    new THREE.Vector2(innerR * 1.01, -hw * 0.35),
    new THREE.Vector2(innerR * 1.01, hw * 0.35),
    new THREE.Vector2(rimR * 0.94, hw * 0.78),
    new THREE.Vector2(lipOuterR, hw * 0.88),
    new THREE.Vector2(lipOuterR, hw),
    new THREE.Vector2(innerR, hw * 0.94),
    new THREE.Vector2(innerR, -hw * 0.94),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth helical coilover spring around the Y axis for realistic visible suspension struts.
 */
export function createCoilSpringGeo(
  coilR = 0.056,
  height = 0.30,
  turns = 4.5,
  tubeR = 0.011,
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = Math.max(24, Math.floor(turns * 10));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * coilR, (t - 0.5) * height, Math.sin(a) * coilR));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, steps, tubeR, 6, false);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Industrial 200L oil drum with rolled top/bottom chimes and 2 structural rolling hoops.
 */
export function createBarrelDrumGeo(radius = 0.31, height = 0.92, segs = 20): THREE.BufferGeometry {
  const hh = height * 0.5;
  const r = radius;
  const pts = [
    new THREE.Vector2(0, -hh + 0.015),
    new THREE.Vector2(r * 0.96, -hh + 0.015),
    new THREE.Vector2(r * 1.02, -hh),
    new THREE.Vector2(r * 1.02, -hh + 0.025),
    new THREE.Vector2(r * 0.96, -hh + 0.045),
    new THREE.Vector2(r * 0.96, -hh * 0.36),
    new THREE.Vector2(r * 1.045, -hh * 0.31),
    new THREE.Vector2(r * 1.045, -hh * 0.25),
    new THREE.Vector2(r * 0.96, -hh * 0.20),
    new THREE.Vector2(r * 0.96, hh * 0.20),
    new THREE.Vector2(r * 1.045, hh * 0.25),
    new THREE.Vector2(r * 1.045, hh * 0.31),
    new THREE.Vector2(r * 0.96, hh * 0.36),
    new THREE.Vector2(r * 0.96, hh - 0.045),
    new THREE.Vector2(r * 1.02, hh - 0.025),
    new THREE.Vector2(r * 1.02, hh),
    new THREE.Vector2(r * 0.96, hh - 0.015),
    new THREE.Vector2(0, hh - 0.015),
  ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Classic New-Jersey trapezoidal concrete crash barrier profile (centered at origin).
 */
export function createJerseyBarrierGeo(length = 1.76, height = 0.84, bottomW = 0.56): THREE.BufferGeometry {
  const hw = bottomW * 0.5;
  const hh = height * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hh);
  s.lineTo(hw, -hh);
  s.lineTo(hw, -hh + 0.14);
  s.lineTo(hw * 0.56, -hh + 0.34);
  s.lineTo(hw * 0.34, hh);
  s.lineTo(-hw * 0.34, hh);
  s.lineTo(-hw * 0.56, -hh + 0.34);
  s.lineTo(-hw, -hh + 0.14);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.018,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -length * 0.5);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smoothly rounds/bevels the edges and corners of a subdivided BoxGeometry (centered at origin)
 * using a signed superellipsoid/chamfer projection so panels look like stamped automotive bodywork
 * instead of sharp 90° slabs. Keeps vertex count identical for fast soft-body lattice binding.
 */
export function sculptRoundedBox(
  geo: THREE.BufferGeometry,
  width: number,
  height: number,
  depth: number,
  opts?: {
    rx?: number;
    ry?: number;
    rz?: number;
    bulgeX?: number;
    crownY?: number;
    topTaperX?: number;
    bottomTaperX?: number;
    frontTaperX?: number;
    rearTaperX?: number;
    frontTaperY?: number;
    rearTaperY?: number;
  },
): THREE.BufferGeometry {
  const hx = Math.max(0.001, width * 0.5);
  const hy = Math.max(0.001, height * 0.5);
  const hz = Math.max(0.001, depth * 0.5);
  const rx = Math.min(opts?.rx ?? 0, hx * 0.85, hy * 0.85, hz * 0.85);
  const ry = Math.min(opts?.ry ?? rx, hx * 0.85, hy * 0.85, hz * 0.85);
  const rz = Math.min(opts?.rz ?? rx, hx * 0.85, hy * 0.85, hz * 0.85);
  const rAvg = (rx + ry + rz) / 3;

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (rAvg > 0.0005) {
      // Exact box-SDF corner rounding: clamp point into inner core box, then push radially outward
      const cx = Math.max(0, hx - rx);
      const cy = Math.max(0, hy - ry);
      const cz = Math.max(0, hz - rz);
      const ix = THREE.MathUtils.clamp(x, -cx, cx);
      const iy = THREE.MathUtils.clamp(y, -cy, cy);
      const iz = THREE.MathUtils.clamp(z, -cz, cz);
      const dx = rx > 0.0001 ? (x - ix) / rx : 0;
      const dy = ry > 0.0001 ? (y - iy) / ry : 0;
      const dz = rz > 0.0001 ? (z - iz) / rz : 0;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > 1e-5) {
        const inv = 1 / d;
        x = ix + dx * inv * rx;
        y = iy + dy * inv * ry;
        z = iz + dz * inv * rz;
      }
    }

    const ux = THREE.MathUtils.clamp(x / hx, -1, 1);
    const uy = THREE.MathUtils.clamp(y / hy, -1, 1);
    const uz = THREE.MathUtils.clamp(z / hz, -1, 1);

    if (opts?.bulgeX) {
      x += Math.sign(x) * Math.max(0, 1 - uy * uy) * Math.abs(ux) * opts.bulgeX;
    }
    if (opts?.crownY && uy > 0) {
      y += Math.max(0, 1 - ux * ux * 0.9) * Math.max(0, 1 - uz * uz * 0.45) * uy * opts.crownY;
    }
    if (opts?.topTaperX && uy > 0) {
      x *= 1 - uy * uy * opts.topTaperX;
    }
    if (opts?.bottomTaperX && uy < 0) {
      x *= 1 - uy * uy * opts.bottomTaperX;
    }
    if (opts?.frontTaperX && uz > 0) {
      x *= 1 - uz * uz * opts.frontTaperX;
    }
    if (opts?.rearTaperX && uz < 0) {
      x *= 1 - uz * uz * opts.rearTaperX;
    }
    if (opts?.frontTaperY && uz > 0) {
      y *= 1 - uz * uz * opts.frontTaperY;
    }
    if (opts?.rearTaperY && uz < 0) {
      y *= 1 - uz * uz * opts.rearTaperY;
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  smoothCarBodyNormals(geo, 74);
  return geo;
}

/**
 * Convenience builder for a smoothly rounded automotive box geometry.
 */
export function createRoundedBoxGeo(
  width: number,
  height: number,
  depth: number,
  radius: number,
  segX = 6,
  segY = 4,
  segZ = 6,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, height, depth, segX, segY, segZ);
  return sculptRoundedBox(geo, width, height, depth, { rx: radius, ry: radius, rz: radius });
}

/**
 * Builds a smooth wrap-around automotive bumper with rounded cross-section and curved tapered ends.
 */
export function createRoundedBumperGeo(
  width: number,
  height: number,
  depth: number,
  wrapCurve: number,
  isFront: boolean,
  segX = 20,
  segY = 4,
  segZ = 4,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, height, depth, segX, segY, segZ);
  const radius = Math.min(height * 0.42, depth * 0.45);
  sculptRoundedBox(geo, width, height, depth, { rx: radius, ry: radius * 0.9, rz: radius });
  const hw = Math.max(0.01, width * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const dir = isFront ? -1 : 1;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ux = x / hw;
    const curveZ = ux * ux * wrapCurve * dir;
    // Slight vertical lip tuck toward ends for modern aero bumper wrap
    const tipTuck = ux * ux * height * 0.08 * (y < 0 ? 1 : 0);
    pos.setXYZ(i, x, y + tipTuck, z + curveZ);
  }
  pos.needsUpdate = true;
  smoothCarBodyNormals(geo, 76);
  return geo;
}

/**
 * Builds a sleek teardrop/contoured side mirror housing facing forward along +Z.
 */
export function createRoundedMirrorGeo(
  width: number,
  height: number,
  depth: number,
  side: -1 | 1,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, height, depth, 6, 4, 5);
  sculptRoundedBox(geo, width, height, depth, {
    rx: Math.min(height * 0.44, depth * 0.44),
    ry: Math.min(height * 0.46, depth * 0.42),
    rz: Math.min(depth * 0.46, width * 0.35),
    frontTaperX: 0.14,
    frontTaperY: 0.16,
  });
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Slight outward sweep backward along -Z for realistic aero housing
    const sweep = (x / Math.max(0.01, width * 0.5)) * side * -depth * 0.16;
    pos.setXYZ(i, x, y, z + sweep);
  }
  pos.needsUpdate = true;
  smoothCarBodyNormals(geo, 78);
  return geo;
}

/**
 * Builds a sculpted curved wheel-arch lip / fender flare arc centered on (xCenter, yCenter, zCenter).
 */
export function createFenderFlareGeo(
  radius: number,
  lipWidth: number,
  lipThickness: number,
  side: -1 | 1,
  arcSpan = Math.PI * 0.88,
  ySquash = 0.88,
  segs = 16,
): THREE.BufferGeometry {
  const startA = -arcSpan * 0.5;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = startA + t * arcSpan;
    const dz = Math.sin(ang) * radius;
    const dy = Math.cos(ang) * radius * ySquash;
    // Slight flare tuck at front/rear tips
    const flare = Math.sin(t * Math.PI);
    pts.push(new THREE.Vector3(side * (lipWidth * 0.35 + flare * lipWidth * 0.15), dy, dz));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, segs, lipThickness, 6, false);
  // Flatten slightly vertically to sit flush as a stamped arch flare
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) * 1.15);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth aerodynamic airfoil rear wing / ducktail spoiler centered at origin (span along X).
 */
export function createAirfoilWingGeo(
  span: number,
  chord: number,
  thickness: number,
  camber = 0.02,
  sweepBack = 0.06,
  dihedral = 0.015,
): THREE.BufferGeometry {
  const hc = chord * 0.5;
  const s = new THREE.Shape();
  s.moveTo(hc, 0);
  s.bezierCurveTo(hc * 0.55, thickness * 0.72 + camber, -hc * 0.3, thickness * 0.45 + camber, -hc, camber * 0.65);
  s.bezierCurveTo(-hc * 0.3, -thickness * 0.22 + camber * 0.2, hc * 0.55, -thickness * 0.45, hc, 0);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: span,
    bevelEnabled: true,
    bevelThickness: Math.min(0.018, thickness * 0.35),
    bevelSize: Math.min(0.014, thickness * 0.28),
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -span * 0.5);
  geo.rotateY(Math.PI * 0.5);
  // Apply subtle aerodynamic sweep-back and center camber bow
  const hs = Math.max(0.01, span * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ux = x / hs;
    pos.setXYZ(i, x, y + ux * ux * dihedral, z - ux * ux * sweepBack);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smoothly rounds the upper edges (sides + top/bottom bevels) of a hull vertex in-place
 * using normalized local coordinates — ideal for upgrading sculpted BoxGeometry car hulls.
 */
export function softRoundEdgeDrop(absNorm: number, start = 0.74, amount = 0.06): number {
  if (absNorm <= start) return 0;
  const t = (absNorm - start) / Math.max(0.001, 1 - start);
  return t * t * amount;
}

/**
 * Builds a sleek rounded tubular rail (roof rails, bull bars, side pipes) from control points.
 */
export function createSmoothTubeGeo(
  points: THREE.Vector3[],
  radius: number,
  tubularSegs = 14,
  radialSegs = 8,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Eliminates harsh 90° flat-shaded seams on subdivided BoxGeometry car hulls, roofs, hoods,
 * doors, and bumpers by averaging vertex normals across coincident positions belonging to
 * different box faces whenever their angle is below `creaseAngleDeg`.
 * Preserves sharp interior cutouts (engine bay, doorways) and exact vertex count for soft-body binding.
 */
export function smoothCarBodyNormals(geo: THREE.BufferGeometry, creaseAngleDeg = 68): THREE.BufferGeometry {
  geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  const count = pos.count;
  if (count === 0) return geo;

  const cosThresh = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const rawX = new Float32Array(count);
  const rawY = new Float32Array(count);
  const rawZ = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    rawX[i] = nrm.getX(i);
    rawY[i] = nrm.getY(i);
    rawZ[i] = nrm.getZ(i);
  }

  // Quantize to ~2 mm grid so coincident corners across disjoint BoxGeometry faces merge cleanly
  const buckets = new Map<string, number[]>();
  const qScale = 500;
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(pos.getX(i) * qScale)},${Math.round(pos.getY(i) * qScale)},${Math.round(pos.getZ(i) * qScale)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [i];
      buckets.set(key, list);
    } else {
      list.push(i);
    }
  }

  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    for (let a = 0; a < list.length; a++) {
      const ia = list[a];
      const ax = rawX[ia];
      const ay = rawY[ia];
      const az = rawZ[ia];
      let sx = ax;
      let sy = ay;
      let sz = az;
      for (let b = 0; b < list.length; b++) {
        if (a === b) continue;
        const ib = list[b];
        const bx = rawX[ib];
        const by = rawY[ib];
        const bz = rawZ[ib];
        if (ax * bx + ay * by + az * bz >= cosThresh) {
          sx += bx;
          sy += by;
          sz += bz;
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-6) {
        nrm.setXYZ(ia, sx / len, sy / len, sz / len);
      }
    }
  }
  nrm.needsUpdate = true;
  return geo;
}

/**
 * Curves the outer front/rear corners of a car hull smoothly in 3D (pulling Z back along outer flanks
 * and rolling top/bottom lips) so silhouettes wrap organically instead of terminating in flat vertical slabs.
 */
export function applyHullCornerWrap(
  x: number,
  y: number,
  z: number,
  hw: number,
  hl: number,
  ny: number,
  frontWrap = 0.14,
  rearWrap = 0.12,
  frontStart = 0.56,
  rearStart = 0.56,
  verticalRound = 0.055,
): { x: number; y: number; z: number } {
  const ux = Math.min(1.2, Math.abs(x) / Math.max(0.01, hw));
  let ox = x;
  let oy = y;
  let oz = z;

  const uzFront = (z / Math.max(0.01, hl) - frontStart) / Math.max(0.05, 1 - frontStart);
  if (uzFront > 0) {
    const t = Math.min(1.2, uzFront);
    const wrap = t * t * ux * ux;
    oz -= wrap * frontWrap;
    ox *= 1 - t * t * (frontWrap * 0.65);
    // Softly round lower & upper nose fascia lip
    if (t > 0.55) {
      const lipT = (t - 0.55) / 0.45;
      oy -= lipT * lipT * verticalRound * (ny > 0.5 ? 1 : -0.65);
    }
  }

  const uzRear = (-z / Math.max(0.01, hl) - rearStart) / Math.max(0.05, 1 - rearStart);
  if (uzRear > 0) {
    const t = Math.min(1.2, uzRear);
    const wrap = t * t * ux * ux;
    oz += wrap * rearWrap;
    ox *= 1 - t * t * (rearWrap * 0.62);
    if (t > 0.55) {
      const lipT = (t - 0.55) / 0.45;
      oy -= lipT * lipT * verticalRound * (ny > 0.5 ? 0.9 : -0.55);
    }
  }

  return { x: ox, y: oy, z: oz };
}


