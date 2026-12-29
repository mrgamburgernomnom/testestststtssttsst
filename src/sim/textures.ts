import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  crashWallMap: THREE.CanvasTexture;
  hazardStripeMap: THREE.CanvasTexture;
  tireTreadMap: THREE.CanvasTexture;
  crackedGlassMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  skidMarkMap: THREE.CanvasTexture;
  plateMap: THREE.CanvasTexture;
  woodCrateMap: THREE.CanvasTexture;
  barrelSideMap: THREE.CanvasTexture;
  steelPlateMap: THREE.CanvasTexture;
  dummyTargetMap: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  brakeRotorMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finishTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.wrapS = repeatX > 1 || repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatX > 1 || repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const created: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    created.push(t);
    return t;
  };

  // 1. Asphalt test pad texture (tileable)
  const [ac, actx] = makeCanvas(512, 512);
  const randA = seededRand(42);
  actx.fillStyle = '#3f444a';
  actx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 24000; i++) {
    const x = randA() * 512;
    const y = randA() * 512;
    const v = 46 + Math.floor(randA() * 34);
    const sz = randA() < 0.85 ? 1.5 : 2.5;
    actx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    actx.fillRect(x, y, sz, sz);
  }
  // Subtle expansion seams & tire dust grid
  actx.strokeStyle = 'rgba(28, 31, 35, 0.55)';
  actx.lineWidth = 2;
  actx.strokeRect(1, 1, 510, 510);
  actx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  actx.lineWidth = 2;
  actx.setLineDash([14, 14]);
  actx.beginPath();
  actx.moveTo(256, 0);
  actx.lineTo(256, 512);
  actx.moveTo(0, 256);
  actx.lineTo(512, 256);
  actx.stroke();
  const asphaltMap = track(finishTexture(ac, maxAnisotropy, true, 16, 16));

  // Asphalt roughness map
  const [arc, arctx] = makeCanvas(256, 256);
  const randR = seededRand(77);
  arctx.fillStyle = '#c8c8c8';
  arctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 12000; i++) {
    const x = randR() * 256;
    const y = randR() * 256;
    const g = 175 + Math.floor(randR() * 65);
    arctx.fillStyle = `rgb(${g},${g},${g})`;
    arctx.fillRect(x, y, 2, 2);
  }
  const asphaltRoughness = track(finishTexture(arc, maxAnisotropy, false, 16, 16));

  // 2. Alpine/steppe dry grass & gravel terrain
  const [tc, tctx] = makeCanvas(512, 512);
  const randT = seededRand(101);
  tctx.fillStyle = '#6f7854';
  tctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 18000; i++) {
    const x = randT() * 512;
    const y = randT() * 512;
    const r = 92 + Math.floor(randT() * 44);
    const g = 100 + Math.floor(randT() * 40);
    const b = 62 + Math.floor(randT() * 34);
    tctx.fillStyle = `rgba(${r},${g},${b},0.65)`;
    tctx.fillRect(x, y, 2 + randT() * 4, 2 + randT() * 4);
  }
  for (let i = 0; i < 30; i++) {
    const x = randT() * 512;
    const y = randT() * 512;
    const rad = 20 + randT() * 55;
    const grad = tctx.createRadialGradient(x, y, 4, x, y, rad);
    grad.addColorStop(0, 'rgba(138, 126, 98, 0.28)');
    grad.addColorStop(1, 'rgba(138, 126, 98, 0)');
    tctx.fillStyle = grad;
    tctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const terrainMap = track(finishTexture(tc, maxAnisotropy, true, 24, 24));

  // 3. Concrete texture for ramps & barriers
  const [cc, cctx] = makeCanvas(512, 512);
  const randC = seededRand(202);
  cctx.fillStyle = '#9aa0a6';
  cctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 16000; i++) {
    const x = randC() * 512;
    const y = randC() * 512;
    const v = 132 + Math.floor(randC() * 48);
    cctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.55)`;
    cctx.fillRect(x, y, 2.5, 2.5);
  }
  cctx.strokeStyle = 'rgba(60, 64, 70, 0.35)';
  cctx.lineWidth = 3;
  for (let y = 0; y < 512; y += 128) {
    cctx.beginPath();
    cctx.moveTo(0, y);
    cctx.lineTo(512, y);
    cctx.stroke();
  }
  const concreteMap = track(finishTexture(cc, maxAnisotropy, true, 2, 2));

  // 4. Crash test wall calibration texture
  const [wc, wctx] = makeCanvas(1024, 384);
  wctx.fillStyle = '#dcdcdc';
  wctx.fillRect(0, 0, 1024, 384);
  // Subtle concrete grain
  const randW = seededRand(303);
  for (let i = 0; i < 9000; i++) {
    const v = 195 + Math.floor(randW() * 35);
    wctx.fillStyle = `rgba(${v},${v},${v},0.4)`;
    wctx.fillRect(randW() * 1024, randW() * 384, 3, 3);
  }
  // Calibration grid
  wctx.strokeStyle = 'rgba(30, 35, 42, 0.35)';
  wctx.lineWidth = 2;
  for (let x = 0; x <= 1024; x += 64) {
    wctx.beginPath();
    wctx.moveTo(x, 0);
    wctx.lineTo(x, 384);
    wctx.stroke();
  }
  for (let y = 0; y <= 384; y += 64) {
    wctx.beginPath();
    wctx.moveTo(0, y);
    wctx.lineTo(1024, y);
    wctx.stroke();
  }
  // Bottom hazard chevron band
  wctx.save();
  wctx.beginPath();
  wctx.rect(0, 296, 1024, 88);
  wctx.clip();
  wctx.fillStyle = '#f59e0b';
  wctx.fillRect(0, 296, 1024, 88);
  wctx.fillStyle = '#181b20';
  for (let x = -120; x < 1200; x += 96) {
    wctx.beginPath();
    wctx.moveTo(x, 384);
    wctx.lineTo(x + 48, 384);
    wctx.lineTo(x + 96, 296);
    wctx.lineTo(x + 48, 296);
    wctx.closePath();
    wctx.fill();
  }
  wctx.restore();
  // Crash calibration crosshairs (classic Euro NCAP feel)
  const drawTarget = (cx: number, cy: number, r: number) => {
    wctx.fillStyle = '#111418';
    wctx.beginPath();
    wctx.arc(cx, cy, r, 0, Math.PI * 2);
    wctx.fill();
    wctx.fillStyle = '#f59e0b';
    wctx.beginPath();
    wctx.moveTo(cx, cy);
    wctx.arc(cx, cy, r - 4, 0, Math.PI / 2);
    wctx.closePath();
    wctx.fill();
    wctx.beginPath();
    wctx.moveTo(cx, cy);
    wctx.arc(cx, cy, r - 4, Math.PI, Math.PI * 1.5);
    wctx.closePath();
    wctx.fill();
  };
  drawTarget(256, 160, 46);
  drawTarget(512, 160, 46);
  drawTarget(768, 160, 46);
  const crashWallMap = track(finishTexture(wc, maxAnisotropy, true, 1, 1));

  // 5. Hazard stripe texture for bollards / ramp edges
  const [hc, hctx] = makeCanvas(256, 256);
  hctx.fillStyle = '#f59e0b';
  hctx.fillRect(0, 0, 256, 256);
  hctx.fillStyle = '#16191e';
  for (let y = -256; y < 512; y += 64) {
    hctx.beginPath();
    hctx.moveTo(0, y);
    hctx.lineTo(256, y - 128);
    hctx.lineTo(256, y - 96);
    hctx.lineTo(0, y + 32);
    hctx.closePath();
    hctx.fill();
  }
  const hazardStripeMap = track(finishTexture(hc, maxAnisotropy, true, 1, 2));

  // 6. Tire tread map
  const [trc, trctx] = makeCanvas(256, 128);
  trctx.fillStyle = '#1d2024';
  trctx.fillRect(0, 0, 256, 128);
  trctx.fillStyle = '#0d0f12';
  for (let x = 0; x < 256; x += 24) {
    trctx.fillRect(x, 8, 10, 44);
    trctx.fillRect(x + 12, 76, 10, 44);
  }
  trctx.fillRect(0, 56, 256, 16);
  const tireTreadMap = track(finishTexture(trc, maxAnisotropy, true, 4, 1));

  // 7. Cracked windshield spiderweb overlay
  const [gc, gctx] = makeCanvas(512, 256);
  gctx.clearRect(0, 0, 512, 256);
  const randG = seededRand(505);
  const centers = [
    { x: 160, y: 140, n: 18 },
    { x: 350, y: 110, n: 14 },
  ];
  for (const ctr of centers) {
    gctx.strokeStyle = 'rgba(235, 244, 255, 0.85)';
    for (let i = 0; i < ctr.n; i++) {
      const ang = (i / ctr.n) * Math.PI * 2 + (randG() - 0.5) * 0.25;
      const len = 45 + randG() * 145;
      gctx.lineWidth = randG() < 0.3 ? 2.2 : 1.1;
      gctx.beginPath();
      gctx.moveTo(ctr.x, ctr.y);
      let px = ctr.x;
      let py = ctr.y;
      for (let s = 1; s <= 4; s++) {
        const d = (len * s) / 4;
        px = ctr.x + Math.cos(ang) * d + (randG() - 0.5) * 14;
        py = ctr.y + Math.sin(ang) * d + (randG() - 0.5) * 14;
        gctx.lineTo(px, py);
      }
      gctx.stroke();
    }
    for (const r of [18, 36, 58, 86]) {
      gctx.lineWidth = 1.0;
      gctx.beginPath();
      for (let i = 0; i <= 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const rr = r + (randG() - 0.5) * 8;
        const x = ctr.x + Math.cos(a) * rr;
        const y = ctr.y + Math.sin(a) * rr;
        if (i === 0) gctx.moveTo(x, y);
        else gctx.lineTo(x, y);
      }
      gctx.stroke();
    }
  }
  const crackedGlassMap = track(finishTexture(gc, maxAnisotropy, true, 1, 1));

  // 8. Soft radial contact shadow beneath car
  const [sc, sctx] = makeCanvas(256, 256);
  const sgrad = sctx.createRadialGradient(128, 128, 22, 128, 128, 124);
  sgrad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  sgrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
  sgrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 256, 256);
  const contactShadowMap = track(finishTexture(sc, maxAnisotropy, true, 1, 1));

  // 9. Realistic continuous rubber tire skid mark texture (longitudinal tread ribs + soft edges)
  const [skc, skctx] = makeCanvas(128, 128);
  skctx.clearRect(0, 0, 128, 128);
  // Subtle rubber base gradient fading cleanly to transparent at left/right tire shoulders
  const skg = skctx.createLinearGradient(0, 0, 128, 0);
  skg.addColorStop(0, 'rgba(18, 18, 20, 0)');
  skg.addColorStop(0.14, 'rgba(18, 18, 20, 0.52)');
  skg.addColorStop(0.28, 'rgba(14, 14, 16, 0.78)');
  skg.addColorStop(0.5, 'rgba(16, 16, 18, 0.58)');
  skg.addColorStop(0.72, 'rgba(14, 14, 16, 0.78)');
  skg.addColorStop(0.86, 'rgba(18, 18, 20, 0.52)');
  skg.addColorStop(1, 'rgba(18, 18, 20, 0)');
  skctx.fillStyle = skg;
  skctx.fillRect(0, 0, 128, 128);
  // Subtle longitudinal tread grooves (clear water-channels so real tire rubber shows through!)
  skctx.globalCompositeOperation = 'destination-out';
  const grooveXs = [36, 56, 72, 92];
  for (const gx of grooveXs) {
    const gg = skctx.createLinearGradient(gx - 5, 0, gx + 5, 0);
    gg.addColorStop(0, 'rgba(0,0,0,0)');
    gg.addColorStop(0.5, 'rgba(0,0,0,0.48)');
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    skctx.fillStyle = gg;
    skctx.fillRect(gx - 5, 0, 10, 128);
  }
  // Fine asphalt speckle breakup so rubber clings organically to rough pavement
  for (let i = 0; i < 420; i++) {
    const px = Math.random() * 128;
    const py = Math.random() * 128;
    const sz = 1 + Math.random() * 2.2;
    skctx.fillStyle = `rgba(0,0,0,${0.08 + Math.random() * 0.18})`;
    skctx.fillRect(px, py, sz, sz);
  }
  skctx.globalCompositeOperation = 'source-over';
  const skidMarkMap = track(finishTexture(skc, maxAnisotropy, true, 1, 1));
  skidMarkMap.wrapS = THREE.ClampToEdgeWrapping;
  skidMarkMap.wrapT = THREE.RepeatWrapping;

  // 10. License plate
  const [pc, pctx] = makeCanvas(256, 64);
  pctx.fillStyle = '#f2f3f5';
  pctx.fillRect(0, 0, 256, 64);
  pctx.strokeStyle = '#181a1f';
  pctx.lineWidth = 4;
  pctx.strokeRect(2, 2, 252, 60);
  pctx.fillStyle = '#1c1f24';
  pctx.font = 'bold 34px "JetBrains Mono", monospace';
  pctx.textAlign = 'center';
  pctx.textBaseline = 'middle';
  pctx.fillText('PLG 077', 128, 34);
  const plateMap = track(finishTexture(pc, maxAnisotropy, true, 1, 1));

  // 11. Wooden shipping crate planks + diagonal grain + nail heads
  const [wdc, wdctx] = makeCanvas(512, 512);
  const randWd = seededRand(812);
  wdctx.fillStyle = '#a87d4e';
  wdctx.fillRect(0, 0, 512, 512);
  const plankCount = 6;
  const plankH = 512 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const y0 = i * plankH;
    const shade = -12 + Math.floor(randWd() * 24);
    wdctx.fillStyle = `rgb(${168 + shade},${125 + shade},${78 + Math.floor(shade * 0.7)})`;
    wdctx.fillRect(0, y0, 512, plankH - 2);
    // Fine horizontal wood grain streaks
    for (let g = 0; g < 65; g++) {
      const gy = y0 + randWd() * (plankH - 4);
      wdctx.fillStyle = randWd() > 0.5 ? 'rgba(92,58,28,0.18)' : 'rgba(220,185,130,0.14)';
      wdctx.fillRect(0, gy, 512, 1 + randWd() * 2.5);
    }
    // Plank gap shadow
    wdctx.fillStyle = 'rgba(42,26,12,0.72)';
    wdctx.fillRect(0, y0 + plankH - 3, 512, 3);
    // Nail heads along ends
    wdctx.fillStyle = '#33363b';
    for (const nx of [22, 490]) {
      wdctx.beginPath();
      wdctx.arc(nx, y0 + plankH * 0.28, 3.2, 0, Math.PI * 2);
      wdctx.arc(nx, y0 + plankH * 0.72, 3.2, 0, Math.PI * 2);
      wdctx.fill();
    }
  }
  const woodCrateMap = track(finishTexture(wdc, maxAnisotropy, true, 1, 1));

  // 12. Industrial oil drum side texture (white stripe + hazard emblem)
  const [brc, brctx] = makeCanvas(512, 256);
  brctx.fillStyle = '#b9382c';
  brctx.fillRect(0, 0, 512, 256);
  const randBr = seededRand(913);
  for (let i = 0; i < 3200; i++) {
    const v = randBr() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.09)';
    brctx.fillStyle = v;
    brctx.fillRect(randBr() * 512, randBr() * 256, 3 + randBr() * 8, 2);
  }
  brctx.fillStyle = '#e5e7eb';
  brctx.fillRect(0, 96, 512, 64);
  brctx.fillStyle = '#181a1f';
  brctx.font = 'bold 34px "JetBrains Mono", monospace';
  brctx.textAlign = 'center';
  brctx.textBaseline = 'middle';
  brctx.fillText('OIL · 200L', 128, 128);
  brctx.fillText('OIL · 200L', 384, 128);
  // Subtle grime bands near chimes
  const brTopGrad = brctx.createLinearGradient(0, 0, 0, 48);
  brTopGrad.addColorStop(0, 'rgba(0,0,0,0.45)');
  brTopGrad.addColorStop(1, 'rgba(0,0,0,0)');
  brctx.fillStyle = brTopGrad;
  brctx.fillRect(0, 0, 512, 48);
  const brBotGrad = brctx.createLinearGradient(0, 208, 0, 256);
  brBotGrad.addColorStop(0, 'rgba(0,0,0,0)');
  brBotGrad.addColorStop(1, 'rgba(0,0,0,0.5)');
  brctx.fillStyle = brBotGrad;
  brctx.fillRect(0, 208, 512, 48);
  const barrelSideMap = track(finishTexture(brc, maxAnisotropy, true, 1, 1));

  // 13. Brushed diamond-plate steel with edge rivets
  const [stc, stctx] = makeCanvas(256, 256);
  stctx.fillStyle = '#55606e';
  stctx.fillRect(0, 0, 256, 256);
  const randSt = seededRand(614);
  for (let i = 0; i < 4000; i++) {
    const g = 75 + Math.floor(randSt() * 35);
    stctx.fillStyle = `rgba(${g},${g + 5},${g + 10},0.35)`;
    stctx.fillRect(randSt() * 256, randSt() * 256, 12, 1.5);
  }
  stctx.strokeStyle = 'rgba(210,220,235,0.28)';
  stctx.lineWidth = 3;
  for (let y = 16; y < 256; y += 32) {
    for (let x = 16; x < 256; x += 32) {
      const horiz = ((x + y) / 32) % 2 === 0;
      stctx.beginPath();
      if (horiz) {
        stctx.moveTo(x - 6, y);
        stctx.lineTo(x + 6, y);
      } else {
        stctx.moveTo(x, y - 6);
        stctx.lineTo(x, y + 6);
      }
      stctx.stroke();
    }
  }
  stctx.strokeStyle = 'rgba(20,24,30,0.55)';
  stctx.lineWidth = 8;
  stctx.strokeRect(4, 4, 248, 248);
  const steelPlateMap = track(finishTexture(stc, maxAnisotropy, true, 1, 1));

  // 14. Crash-test dummy EuroNCAP yellow/black quadrant fiducial target disc
  const [dtc, dtctx] = makeCanvas(128, 128);
  dtctx.fillStyle = '#f2c230';
  dtctx.beginPath();
  dtctx.arc(64, 64, 62, 0, Math.PI * 2);
  dtctx.fill();
  dtctx.fillStyle = '#14171c';
  dtctx.beginPath();
  dtctx.moveTo(64, 64);
  dtctx.arc(64, 64, 58, 0, Math.PI * 0.5);
  dtctx.closePath();
  dtctx.fill();
  dtctx.beginPath();
  dtctx.moveTo(64, 64);
  dtctx.arc(64, 64, 58, Math.PI, Math.PI * 1.5);
  dtctx.closePath();
  dtctx.fill();
  dtctx.strokeStyle = '#14171c';
  dtctx.lineWidth = 6;
  dtctx.beginPath();
  dtctx.arc(64, 64, 59, 0, Math.PI * 2);
  dtctx.stroke();
  const dummyTargetMap = track(finishTexture(dtc, maxAnisotropy, true, 1, 1));

  // 15. Rough alpine pine bark texture
  const [bkc, bkctx] = makeCanvas(128, 256);
  const randBk = seededRand(715);
  bkctx.fillStyle = '#4f3a29';
  bkctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 650; i++) {
    const x = randBk() * 128;
    const y = randBk() * 256;
    const dark = randBk() > 0.38;
    bkctx.fillStyle = dark ? 'rgba(38,24,14,0.48)' : 'rgba(116,86,58,0.34)';
    bkctx.fillRect(x, y, 2 + randBk() * 6, 12 + randBk() * 34);
  }
  const barkMap = track(finishTexture(bkc, maxAnisotropy, true, 2, 3));

  // 16. Cross-drilled brushed steel brake rotor disc face
  const [rkc, rkctx] = makeCanvas(256, 256);
  rkctx.fillStyle = '#737a84';
  rkctx.fillRect(0, 0, 256, 256);
  for (let r = 36; r < 124; r += 3) {
    const g = 112 + Math.round(Math.sin(r * 0.9) * 18);
    rkctx.strokeStyle = `rgb(${g},${g + 3},${g + 6})`;
    rkctx.lineWidth = 2;
    rkctx.beginPath();
    rkctx.arc(128, 128, r, 0, Math.PI * 2);
    rkctx.stroke();
  }
  // Inner rotor hat
  rkctx.fillStyle = '#2d3238';
  rkctx.beginPath();
  rkctx.arc(128, 128, 48, 0, Math.PI * 2);
  rkctx.fill();
  // Cross-drilled cooling hole spiral
  rkctx.fillStyle = '#181b20';
  for (let s = 0; s < 10; s++) {
    const baseA = (s / 10) * Math.PI * 2;
    for (let h = 0; h < 3; h++) {
      const a = baseA + h * 0.12;
      const rad = 64 + h * 20;
      rkctx.beginPath();
      rkctx.arc(128 + Math.cos(a) * rad, 128 + Math.sin(a) * rad, 3.6, 0, Math.PI * 2);
      rkctx.fill();
    }
  }
  const brakeRotorMap = track(finishTexture(rkc, maxAnisotropy, true, 1, 1));

  return {
    asphaltMap,
    asphaltRoughness,
    terrainMap,
    concreteMap,
    crashWallMap,
    hazardStripeMap,
    tireTreadMap,
    crackedGlassMap,
    contactShadowMap,
    skidMarkMap,
    plateMap,
    woodCrateMap,
    barrelSideMap,
    steelPlateMap,
    dummyTargetMap,
    barkMap,
    brakeRotorMap,
    dispose: () => {
      for (const t of created) t.dispose();
    },
  };
}
