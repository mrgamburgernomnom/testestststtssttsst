import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoftBodyLattice } from './softBody';
import { createProceduralTextures } from './textures';
import { PAINT_FINISHES, VehicleId } from './types';
import {
  buildSemiTrailerMesh,
  TRACTOR_HITCH_LOCAL,
  TRAILER_KINGPIN_LOCAL,
  TRAILER_SPEC,
} from './trailerBuilder';
import { DeformableVehicleMesh } from './vehicleMesh';
import { VEHICLE_ORDER, VEHICLE_SPECS } from './vehicles';

const THUMB_WIDTH = 288;
const THUMB_HEIGHT = 180;

const cachedThumbnails: Partial<Record<VehicleId, string>> = {};
const listeners = new Set<(map: Partial<Record<VehicleId, string>>) => void>();
let generationStarted = false;

export function getCachedVehicleThumbnails(): Partial<Record<VehicleId, string>> {
  return { ...cachedThumbnails };
}

export function subscribeVehicleThumbnails(
  cb: (map: Partial<Record<VehicleId, string>>) => void,
): () => void {
  listeners.add(cb);
  cb({ ...cachedThumbnails });

  if (!generationStarted) {
    generationStarted = true;
    startThumbnailCapture();
  }

  return () => {
    listeners.delete(cb);
  };
}

function notifyListeners(): void {
  const snapshot = { ...cachedThumbnails };
  for (const cb of listeners) {
    cb(snapshot);
  }
}

function startThumbnailCapture(): void {
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
  } catch {
    return;
  }

  renderer.setPixelRatio(1);
  renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;

  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.95);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.55);
  keyLight.position.set(6.5, 8.5, 7.5);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.15);
  rimLight.position.set(-7, 4.5, -6);
  scene.add(rimLight);

  const fovDeg = 34;
  const aspect = THUMB_WIDTH / THUMB_HEIGHT;
  const camera = new THREE.PerspectiveCamera(fovDeg, aspect, 0.1, 80);
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const textures = createProceduralTextures(maxAniso);

  const yaw = 0.68;
  const pitch = 0.24;
  const dir = new THREE.Vector3(
    Math.cos(pitch) * Math.sin(yaw),
    Math.sin(pitch),
    Math.cos(pitch) * Math.cos(yaw),
  ).normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const camRight = new THREE.Vector3().crossVectors(worldUp, dir).normalize();
  const camUp = new THREE.Vector3().crossVectors(dir, camRight).normalize();
  const tanHalfY = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const tanHalfX = tanHalfY * aspect;

  const queue = VEHICLE_ORDER.filter((id) => !cachedThumbnails[id]);
  let idx = 0;

  const cleanupStudio = () => {
    textures.dispose();
    envRT.dispose();
    pmrem.dispose();
    roomEnv.dispose();
    if (renderer) {
      renderer.dispose();
      renderer.forceContextLoss();
      renderer = null;
    }
  };

  const renderNext = () => {
    if (!renderer || idx >= queue.length) {
      cleanupStudio();
      return;
    }

    const id = queue[idx++];
    const spec = VEHICLE_SPECS[id];
    const paint = PAINT_FINISHES.find((p) => p.id === spec.defaultPaint) ?? PAINT_FINISHES[0];
    const lattice = new SoftBodyLattice(spec);
    const carMesh = new DeformableVehicleMesh(spec, lattice, textures, paint, false);

    // Seat wheels at static equilibrium and turn front wheels slightly for a crisp 3/4 showcase pose
    const staticSag = (spec.mass * 9.81) / (4 * spec.springStiffness);
    const hubY = spec.bodyClearance + 0.16 - spec.restLength + staticSag;
    for (let w = 0; w < 4; w++) {
      const lx = w % 2 === 0 ? spec.trackHalf : -spec.trackHalf;
      const lz = w < 2 ? spec.wheelBaseHalf : -spec.wheelBaseHalf;
      carMesh.wheelPivots[w].position.set(lx, hubY, lz);
      if (w < 2) {
        carMesh.wheelSteerGroups[w].rotation.y = 0.22;
      }
    }
    for (let tw = 0; tw < carMesh.tandemWheelPivots.length; tw++) {
      const lx = tw === 0 ? spec.trackHalf : -spec.trackHalf;
      carMesh.tandemWheelPivots[tw].position.set(lx, hubY, -0.74);
    }
    carMesh.updateLights(false, false, lattice);

    carMesh.contactShadow.position.set(0, hubY - spec.wheelRadius + 0.015, 0);
    const shadowMat = carMesh.contactShadow.material as THREE.MeshBasicMaterial;
    shadowMat.opacity = 0.72;

    const stage = new THREE.Group();
    stage.add(carMesh.root);
    stage.add(carMesh.contactShadow);

    const trailerLattice = spec.isTruck ? new SoftBodyLattice(TRAILER_SPEC) : null;
    const trailer = trailerLattice ? buildSemiTrailerMesh(textures, trailerLattice, paint) : null;
    if (trailer) {
      trailer.root.rotation.y = -0.22;
      const pinRotated = TRAILER_KINGPIN_LOCAL.clone().applyQuaternion(trailer.root.quaternion);
      trailer.root.position.copy(TRACTOR_HITCH_LOCAL).sub(pinRotated);
      trailer.contactShadow.position.set(
        trailer.root.position.x,
        hubY - spec.wheelRadius + 0.015,
        trailer.root.position.z,
      );
      stage.add(trailer.root);
      stage.add(trailer.contactShadow);
    }

    scene.add(stage);
    stage.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(carMesh.root);
    if (trailer) {
      box.expandByObject(trailer.root);
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const halfW =
      0.5 * (Math.abs(camRight.x) * size.x + Math.abs(camRight.y) * size.y + Math.abs(camRight.z) * size.z);
    const halfH =
      0.5 * (Math.abs(camUp.x) * size.x + Math.abs(camUp.y) * size.y + Math.abs(camUp.z) * size.z);
    const depthHalf =
      0.5 * (Math.abs(dir.x) * size.x + Math.abs(dir.y) * size.y + Math.abs(dir.z) * size.z);

    const dist =
      Math.max(halfH / (tanHalfY * 0.78), halfW / (tanHalfX * 0.85)) + depthHalf * 0.72;

    const lookTarget = new THREE.Vector3(center.x, center.y - size.y * 0.03, center.z);
    camera.position.copy(lookTarget).addScaledVector(dir, dist);
    camera.lookAt(lookTarget);

    renderer.render(scene, camera);
    cachedThumbnails[id] = renderer.domElement.toDataURL('image/png');

    scene.remove(stage);
    carMesh.dispose();
    lattice.dispose();
    trailer?.dispose();
    trailerLattice?.dispose();

    notifyListeners();

    if (idx < queue.length) {
      requestAnimationFrame(renderNext);
    } else {
      cleanupStudio();
    }
  };

  requestAnimationFrame(renderNext);
}
