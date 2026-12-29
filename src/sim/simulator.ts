import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SimAudio } from './audio';
import { CrashEffects } from './effects';
import { PROP_CATALOG, PropKind, PropSpawnMode } from './propsCatalog';
import { SoftBodyLattice, SoftBodyVehicleObstacle } from './softBody';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import {
  CameraMode,
  DEFAULT_GRAPHICS_SETTINGS,
  GraphicsSettings,
  InputState,
  MapId,
  PAINT_FINISHES,
  SpawnedVehicleInfo,
  TelemetrySnapshot,
  VehicleId,
  VehicleSpec,
} from './types';
import { CANYON_START_Z } from './canyonMap';
import {
  MOUNTAIN_SUMMIT_Z,
  mountainRoadCenterX,
  mountainRoadSlopeX,
} from './mountainMap';
import {
  buildSemiTrailerMesh,
  SemiTrailerMesh,
  TRACTOR_HITCH_LOCAL,
  TRAILER_BOGIE_Z,
  TRAILER_BOX_BOTTOM_Y,
  TRAILER_BOX_HEIGHT,
  TRAILER_KINGPIN_LOCAL,
  TRAILER_LENGTH,
  TRAILER_SPEC,
  TRAILER_TRACK_HALF,
  TRAILER_WHEEL_RADIUS,
  TRAILER_WIDTH,
} from './trailerBuilder';
import { DeformableVehicleMesh } from './vehicleMesh';
import { VEHICLE_SPECS } from './vehicles';
import { DynamicProp, ProvingGroundWorld, RAGDOLL_NODE_COUNT, SeatedDummyRig } from './world';
import { NetCarImpact, NetCarState, NetPlayerInfo } from '../net/multiplayer';

export const MAX_VEHICLES = 6;
const REMOTE_OBSTACLE_BASE = 1000;

export interface SimulatorMultiplayerHooks {
  onCarChange?: (vehicleId: VehicleId, paintId: string) => void;
  onPaintChange?: (paintId: string) => void;
  onRepair?: () => void;
  onRemoteImpact?: (payload: {
    targetId: string;
    fromMass: number;
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    ny: number;
    nz: number;
    speed: number;
  }) => void;
  onPropSpawn?: (data: {
    kind: PropKind;
    mode: PropSpawnMode;
    x: number;
    z: number;
    yaw: number;
    mass: number;
  }) => void;
  onPropClear?: () => void;
  onMapChange?: (mapId: MapId) => void;
}

interface RemoteSimPlayer {
  id: string;
  name: string;
  vehicleId: VehicleId;
  paintId: string;
  spec: VehicleSpec;
  lattice: SoftBodyLattice;
  carMesh: DeformableVehicleMesh;
  nameSprite: THREE.Sprite;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  targetVel: THREE.Vector3;
  targetAngVel: THREE.Vector3;
  wc: [number, number, number, number];
  ws: [number, number, number, number];
  wst: [number, number, number, number];
  brake: boolean;
  reverse: boolean;
  damage: number;
  engineDamage: number;
  stalled: boolean;
  smokeTimer: number;
  hasState: boolean;
  lastImpactSentAt: number;
}

interface FlyingPart {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  kind: 'panel' | 'wheel';
  radius: number;
  active: boolean;
  age: number;
}

interface TrailerRig {
  lattice: SoftBodyLattice;
  mesh: SemiTrailerMesh;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  wheelSpin: number;
  wheelComp: [number, number];
  wheelCompVel: [number, number];
  mass: number;
  detached: boolean;
  kingpinStrain: number;
  landingGearIntact: boolean;
}

interface SimVehicle {
  trackId: number;
  id: VehicleId;
  paintId: string;
  spec: VehicleSpec;
  lattice: SoftBodyLattice;
  carMesh: DeformableVehicleMesh;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  prevVel: THREE.Vector3;
  angVel: THREE.Vector3;
  wheelCompression: number[];
  wheelCompVel: number[];
  wheelSpin: number[];
  wheelAngVel: number[];
  wheelGrounded: boolean[];
  wheelVisualSteer: number[];
  wheelLocalForce: Array<[number, number, number]>;
  steerRackAngle: number;
  gear: number;
  shiftTimer: number;
  rpm: number;
  turboBoost: number;
  engineStalled: boolean;
  gForce: number;
  peakImpactG: number;
  airborne: boolean;
  smokeTimer: number;
  skidTimer: number;
  scrapeSparkTimer: number;
  flameTimer: number;
  rotorHeat: number;
  lastWindshieldCrack: number;
  prevGear: number;
  spawnedFrontBumper: boolean;
  spawnedRearBumper: boolean;
  spawnedHood: boolean;
  spawnedDoors: [boolean, boolean, boolean, boolean];
  spawnedWheels: [boolean, boolean, boolean, boolean];
  lastMaxSlip: number;
  lastRpmFrac: number;
  lastEffThrottle: number;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  occupants: Array<{
    seatIdx: number;
    localPos: THREE.Vector3;
    mesh: THREE.Group;
    rig: SeatedDummyRig;
    torsoX: number;
    torsoZ: number;
    torsoVx: number;
    torsoVz: number;
    headX: number;
    headZ: number;
    headVx: number;
    headVz: number;
    lArmX: number;
    lArmZ: number;
    lArmVx: number;
    lArmVz: number;
    rArmX: number;
    rArmZ: number;
    rArmVx: number;
    rArmVz: number;
    legX: number;
    legVx: number;
    slumpX: number;
    slumpZ: number;
    koFactor: number;
  }>;
  trailer?: TrailerRig;
}

function getVehicleSeatOffsets(spec: VehicleSpec): THREE.Vector3[] {
  if (spec.isTruck) {
    return [
      new THREE.Vector3(0.52, 0.90, 1.88),
      new THREE.Vector3(-0.52, 0.90, 1.88),
    ];
  }
  if (spec.isClassic1934) {
    return [
      new THREE.Vector3(0.23, 0.35, -0.46),
      new THREE.Vector3(-0.23, 0.35, -0.46),
    ];
  }
  if (spec.isHypercar) {
    return [
      new THREE.Vector3(0.32, 0.08, 0.14),
      new THREE.Vector3(-0.32, 0.08, 0.14),
    ];
  }
  if (spec.isCoupe) {
    return [
      new THREE.Vector3(0.28, 0.16, 0.02),
      new THREE.Vector3(-0.28, 0.16, 0.02),
      new THREE.Vector3(0.28, 0.15, -0.66),
      new THREE.Vector3(-0.28, 0.15, -0.66),
    ];
  }
  if (spec.isPickup || spec.isSuv || spec.isVan) {
    const seats = [
      new THREE.Vector3(0.40, 0.38, 0.20),
      new THREE.Vector3(-0.40, 0.38, 0.20),
    ];
    if (spec.isSuv || spec.isVan) {
      seats.push(
        new THREE.Vector3(0.40, 0.38, -0.62),
        new THREE.Vector3(-0.40, 0.38, -0.62),
      );
    }
    return seats;
  }
  return [
    new THREE.Vector3(0.32, 0.28, 0.14),
    new THREE.Vector3(-0.32, 0.28, 0.14),
    new THREE.Vector3(0.32, 0.27, -0.72),
    new THREE.Vector3(-0.32, 0.27, -0.72),
  ];
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _localNorm = new THREE.Vector3();
const _qInv = new THREE.Quaternion();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _euler = new THREE.Euler();
const _wheelGround = { height: 0, nx: 0, ny: 1, nz: 0, onAsphalt: false };
const _tFwd = new THREE.Vector3();
const _tRight = new THREE.Vector3();
const _tUp = new THREE.Vector3();
const _tQInv = new THREE.Quaternion();
const _hitchW = new THREE.Vector3();
const _pinW = new THREE.Vector3();
const _rHitch = new THREE.Vector3();
const _rPin = new THREE.Vector3();
const _pErr = new THREE.Vector3();
const _vRel = new THREE.Vector3();
const _fHitch = new THREE.Vector3();
const _trq = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _tGround = { height: 0, nx: 0, ny: 1, nz: 0, onAsphalt: false };

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Pacejka-inspired lateral tire force curve.
 * Slip angle alpha (rad) -> normalized lateral grip multiplier [-1..+1].
 */
function pacejkaLateral(slipAngleRad: number, stiffnessB: number, shapeC: number, peakD: number): number {
  const bx = stiffnessB * slipAngleRad;
  return peakD * Math.sin(shapeC * Math.atan(bx));
}

function getEqHeight(spec: VehicleSpec): { eqY: number; staticSag: number } {
  const staticSag = (spec.mass * 9.81) / (4 * spec.springStiffness);
  const eqY = Math.max(
    0.28,
    spec.wheelRadius + spec.restLength - staticSag - (spec.bodyClearance + 0.16),
  );
  return { eqY, staticSag };
}

export class CrashSimulator {
  private readonly container: HTMLElement;
  private readonly onTelemetry: (snap: TelemetrySnapshot) => void;
  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly textures: ProceduralTextureSet;
  private world: ProvingGroundWorld;
  private skyDome!: THREE.Mesh;
  private noBrakesMode = false;
  private settings: GraphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
  private baseFogDensity = 0.0044;
  private nextVehicleTrackId = 1;
  private readonly frustum = new THREE.Frustum();
  private readonly frustumMatrix = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere();
  private readonly effects: CrashEffects;
  private readonly audio = new SimAudio();

  // Multi-vehicle garage (up to MAX_VEHICLES live soft-body cars simultaneously!)
  private vehicles: SimVehicle[] = [];
  private activeVehicleIdx = 0;
  private carObstacles: SoftBodyVehicleObstacle[] = [];
  private remoteObstacleIds: string[] = [];

  // Real-time multiplayer remote players
  private remotePlayers = new Map<string, RemoteSimPlayer>();
  private mpHooks: SimulatorMultiplayerHooks | null = null;
  private isRemotePropAction = false;

  private lastImpactSoundAt = 0;
  private camShake = 0;

  // Detached bumper visuals
  private flyingParts: FlyingPart[] = [];

  // Mode & controls
  private input: InputState = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
    boost: false,
  };
  private timeScale = 1.0;
  private cameraMode: CameraMode = 'chase';
  private showSkeleton = false;
  private started = false;
  private orbitYaw = Math.PI * 0.25;
  private orbitPitch = 0.22;
  private orbitDist = 7.4;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private cinemaTime = 0;
  private camPosSmooth = new THREE.Vector3(4.8, 3.0, -31.5);
  private camLookSmooth = new THREE.Vector3(0, 0.72, -22.5);

  // BeamNG-style Node & Prop Grabber (hold G) across ALL spawned cars, trailers & props/ragdolls
  private grabKeyHeld = false;
  private onGrabChange: ((active: boolean) => void) | null = null;
  private grabMode: 'none' | 'node' | 'prop' = 'none';
  private grabVehicleIdx = -1;
  private grabTargetIsTrailer = false;
  private grabNodeIdx = -1;
  private grabProp: DynamicProp | null = null;
  private grabRagdollNodeIdx = -1;
  private hoverMode: 'none' | 'node' | 'prop' = 'none';
  private hoverVehicleIdx = -1;
  private hoverTargetIsTrailer = false;
  private hoverNodeIdx = -1;
  private hoverProp: DynamicProp | null = null;
  private hoverRagdollNodeIdx = -1;
  private grabDist = 8;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerNdc = new THREE.Vector2();
  private grabRaycaster = new THREE.Raycaster();
  private grabTarget = new THREE.Vector3();
  private grabLine!: THREE.Line;
  private grabLinePos!: Float32Array;
  private grabAnchorMesh!: THREE.Mesh;
  private grabTargetMesh!: THREE.Mesh;

  // Interactive Click-to-Place Prop Preview
  private placementConfig: { kind: PropKind; mode: PropSpawnMode; mass: number } | null = null;
  private placementYaw = 0;
  private placementValid = false;
  private placementHit = new THREE.Vector3();
  private placementGhostGroup = new THREE.Group();
  private placementGhostMat!: THREE.MeshBasicMaterial;
  private placementRing!: THREE.Mesh;
  private placementGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private placementSeatTarget: { vehicleIdx: number; seatIdx: number; localPos: THREE.Vector3 } | null = null;
  private placementGhostIsSeated = false;
  private onPlacementCancel: (() => void) | null = null;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;

  // Loop & lifecycle
  private frameId = 0;
  private lastTs = 0;
  private telemetryAccum = 0;
  private disposed = false;
  private contextLost = false;

  // Bound event listeners
  private readonly handleResizeBound: () => void;
  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: () => void;
  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handleBlurBound: () => void;
  private readonly handleContextLostBound: (e: Event) => void;
  private readonly handleContextRestoredBound: () => void;

  constructor(container: HTMLElement, onTelemetry: (snap: TelemetrySnapshot) => void) {
    this.container = container;
    this.onTelemetry = onTelemetry;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9bc0dc);
    this.scene.fog = new THREE.FogExp2(0xaecae0, 0.0044);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.buildSkyDome();

    const hemi = new THREE.HemisphereLight(0xc2dcf7, 0x6f6752, 0.9);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.35);
    this.sunLight.position.set(42, 68, 28);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 175;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rim = new THREE.DirectionalLight(0x9ec5e8, 0.6);
    rim.position.set(-45, 22, -40);
    this.scene.add(rim);

    const aspect =
      (container.clientWidth || window.innerWidth) /
      Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(56, aspect, 0.15, 980);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.world = new ProvingGroundWorld(this.textures, 'proving');
    this.scene.add(this.world.group);

    this.effects = new CrashEffects(this.textures);
    this.scene.add(this.effects.group);

    this.initGrabberVisuals();
    this.loadVehicle('herbst1934', 'forest');

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.handleResizeBound = this.handleResize.bind(this);
    this.handleKeyDownBound = this.handleKeyDown.bind(this);
    this.handleKeyUpBound = this.handleKeyUp.bind(this);
    this.handlePointerDownBound = this.handlePointerDown.bind(this);
    this.handlePointerMoveBound = this.handlePointerMove.bind(this);
    this.handlePointerUpBound = this.handlePointerUp.bind(this);
    this.handleWheelBound = this.handleWheel.bind(this);
    this.handleContextMenuBound = (e: MouseEvent) => {
      if (this.placementConfig) {
        e.preventDefault();
        this.setPlacementMode(null);
        this.onPlacementCancel?.();
      }
    };
    this.handleBlurBound = () => {
      if (this.grabKeyHeld) {
        this.grabKeyHeld = false;
        this.onGrabChange?.(false);
      }
      this.releaseGrab();
      this.isDragging = false;
      this.updateGrabCursor();
    };
    this.handleContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this.handleContextRestoredBound = () => {
      this.contextLost = false;
    };

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    window.addEventListener('blur', this.handleBlurBound);
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerUpBound);
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: true });
    canvas.addEventListener('contextmenu', this.handleContextMenuBound);
    canvas.addEventListener('webglcontextlost', this.handleContextLostBound);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.emitTelemetry();
    this.lastTs = performance.now();
    this.tick(this.lastTs);
  }

  private get active(): SimVehicle {
    return this.vehicles[this.activeVehicleIdx] ?? this.vehicles[0];
  }

  private initGrabberVisuals(): void {
    this.grabLinePos = new Float32Array(6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.grabLinePos, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.grabLine = new THREE.Line(lineGeo, lineMat);
    this.grabLine.visible = false;
    this.grabLine.frustumCulled = false;
    this.grabLine.renderOrder = 998;
    this.scene.add(this.grabLine);

    const anchorGeo = new THREE.SphereGeometry(0.11, 14, 10);
    const anchorMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.grabAnchorMesh = new THREE.Mesh(anchorGeo, anchorMat);
    this.grabAnchorMesh.visible = false;
    this.grabAnchorMesh.renderOrder = 999;
    this.scene.add(this.grabAnchorMesh);

    const targetGeo = new THREE.SphereGeometry(0.085, 12, 8);
    const targetMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.grabTargetMesh = new THREE.Mesh(targetGeo, targetMat);
    this.grabTargetMesh.visible = false;
    this.grabTargetMesh.renderOrder = 1000;
    this.scene.add(this.grabTargetMesh);

    this.placementGhostMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.placementGhostGroup.visible = false;
    this.placementGhostGroup.renderOrder = 950;
    this.scene.add(this.placementGhostGroup);

    const ringGeo = new THREE.RingGeometry(0.45, 0.56, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.placementRing = new THREE.Mesh(ringGeo, ringMat);
    this.placementRing.visible = false;
    this.scene.add(this.placementRing);
  }

  private buildSkyDome(): void {
    const skyGeo = new THREE.SphereGeometry(1250, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x4a7eb5) },
        horizonColor: { value: new THREE.Color(0xc8d9e6) },
        sunDir: { value: new THREE.Vector3(42, 68, 28).normalize() },
      },
      vertexShader: `
        varying vec3 vLocalDir;
        void main() {
          vLocalDir = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        varying vec3 vLocalDir;
        void main() {
          vec3 dir = normalize(vLocalDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.58));
          float sunDot = max(dot(dir, sunDir), 0.0);
          col += vec3(1.0, 0.92, 0.72) * pow(sunDot, 22.0) * 0.45;
          col += vec3(1.0, 0.97, 0.9) * smoothstep(0.996, 0.9992, sunDot) * 1.1;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);
  }

  private getDefaultSpawn(): { x: number; z: number; yaw: number } {
    if (this.world.mapId === 'mountain') {
      return {
        x: mountainRoadCenterX(MOUNTAIN_SUMMIT_Z),
        z: MOUNTAIN_SUMMIT_Z,
        yaw: 0,
      };
    }
    if (this.world.mapId === 'canyon') {
      return { x: 0, z: CANYON_START_Z, yaw: 0 };
    }
    return { x: 0, z: -24, yaw: 0 };
  }

  private snapCameraBehindVehicle(v: SimVehicle): void {
    _forward.set(0, 0, 1).applyQuaternion(v.quat);
    _right.set(1, 0, 0).applyQuaternion(v.quat);
    const isRig = Boolean(v.spec.isTruck && (!v.trailer || !v.trailer.detached));
    this.camPosSmooth
      .copy(v.pos)
      .addScaledVector(_forward, isRig ? -14.2 : -7.2)
      .addScaledVector(_right, isRig ? 2.1 : 1.2);
    this.camPosSmooth.y = v.pos.y + (isRig ? 4.8 : 2.6);
    this.camLookSmooth
      .copy(v.pos)
      .addScaledVector(_forward, isRig ? 2.5 : 6.0);
    this.camLookSmooth.y = v.pos.y + (isRig ? 1.4 : 0.5);
  }

  public setNoBrakesMode(enabled: boolean): void {
    this.noBrakesMode = enabled;
    this.emitTelemetry();
  }

  public clearSkidMarks(): void {
    this.effects.clearSkidMarks();
  }

  public applySettings(next: GraphicsSettings): void {
    this.settings = { ...next };

    // 1. Resolution / pixel ratio
    if (!this.isSoftwareGl) {
      const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetPr = Math.max(0.5, Math.min(2.25, baseDpr * next.renderScale));
      this.renderer.setPixelRatio(targetPr);
      const w = this.container.clientWidth || window.innerWidth;
      const h = Math.max(1, this.container.clientHeight || window.innerHeight);
      this.renderer.setSize(w, h);
    }

    // 2. Shadows (toggle + dynamic mapSize rebuild)
    const allowShadows = !this.isSoftwareGl && next.shadows !== 'off';
    const wantSize =
      next.shadows === 'ultra' ? 4096 : next.shadows === 'high' ? 2048 : 1024;
    const prevEnabled = this.renderer.shadowMap.enabled;
    this.renderer.shadowMap.enabled = allowShadows;
    this.sunLight.castShadow = allowShadows;
    if (allowShadows && this.sunLight.shadow.mapSize.width !== wantSize) {
      this.sunLight.shadow.mapSize.width = wantSize;
      this.sunLight.shadow.mapSize.height = wantSize;
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      this.renderer.shadowMap.needsUpdate = true;
    } else if (prevEnabled !== allowShadows) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    // 3. Fog density multiplier + adaptive camera far plane to skip rendering fog-hidden far terrain
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = this.baseFogDensity * next.fogScale;
    }
    const targetFar = Math.max(680, Math.min(1320, Math.round(1080 / Math.max(0.65, next.fogScale))));
    if (this.camera.far !== targetFar) {
      this.camera.far = targetFar;
      this.camera.updateProjectionMatrix();
    }

    // 4. Skid marks & particle quality
    this.effects.setSkidSettings(next.skidMarks, next.skidOpacity);
    this.effects.setParticleQuality(next.particles);
  }

  public loadMap(mapId: MapId, silent = false): void {
    if (this.world.mapId === mapId) return;
    this.releaseGrab();
    this.clearFlyingParts();
    this.effects.clear();

    this.scene.remove(this.world.group);
    this.world.dispose();
    this.world = new ProvingGroundWorld(this.textures, mapId);
    this.scene.add(this.world.group);

    const skyMat = this.skyDome.material as THREE.ShaderMaterial;
    if (mapId === 'mountain') {
      this.baseFogDensity = 0.0022;
      this.scene.background = new THREE.Color(0xbcd1e2);
      this.scene.fog = new THREE.FogExp2(0xc4d6e4, this.baseFogDensity * this.settings.fogScale);
      skyMat.uniforms.topColor.value.setHex(0x4a7eb5);
      skyMat.uniforms.horizonColor.value.setHex(0xc8d9e6);
      skyMat.uniforms.sunDir.value.set(42, 68, 28).normalize();
      this.sunLight.color.setHex(0xfff5e4);
    } else if (mapId === 'canyon') {
      this.baseFogDensity = 0.0031;
      this.scene.background = new THREE.Color(0xdba77a);
      this.scene.fog = new THREE.FogExp2(0xe2b285, this.baseFogDensity * this.settings.fogScale);
      skyMat.uniforms.topColor.value.setHex(0x3a6a9c);
      skyMat.uniforms.horizonColor.value.setHex(0xe8b684);
      skyMat.uniforms.sunDir.value.set(62, 30, 54).normalize();
      this.sunLight.color.setHex(0xffe0b2);
      this.noBrakesMode = false;
    } else {
      this.baseFogDensity = 0.0044;
      this.scene.background = new THREE.Color(0x9bc0dc);
      this.scene.fog = new THREE.FogExp2(0xaecae0, this.baseFogDensity * this.settings.fogScale);
      skyMat.uniforms.topColor.value.setHex(0x4a7eb5);
      skyMat.uniforms.horizonColor.value.setHex(0xc8d9e6);
      skyMat.uniforms.sunDir.value.set(42, 68, 28).normalize();
      this.sunLight.color.setHex(0xfff5e4);
      this.noBrakesMode = false;
    }

    const base = this.getDefaultSpawn();
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const col = i === 0 ? 0 : ((i + 1) % 3 - 1) * 3.8;
      const row = Math.floor(i / 3);
      const sx = base.x + col;
      const sz = base.z - row * 6.8;
      const gy = this.world.sampleGround(sx, sz).height;
      const { eqY, staticSag } = getEqHeight(v.spec);
      v.lattice.reset();
      v.carMesh.syncDeformation(v.lattice, true);
      v.spawnedFrontBumper = false;
      v.spawnedRearBumper = false;
      v.spawnedHood = false;
      v.spawnedDoors = [false, false, false, false];
      v.spawnedWheels = [false, false, false, false];
      v.pos.set(sx, gy + eqY, sz);
      v.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), base.yaw);
      v.homePos.copy(v.pos);
      v.homeQuat.copy(v.quat);
      v.vel.set(0, 0, 0);
      v.prevVel.set(0, 0, 0);
      v.angVel.set(0, 0, 0);
      v.wheelCompression = [staticSag, staticSag, staticSag, staticSag];
      v.wheelCompVel = [0, 0, 0, 0];
      v.wheelSpin = [0, 0, 0, 0];
      v.wheelAngVel = [0, 0, 0, 0];
      v.wheelVisualSteer = [0, 0, 0, 0];
      v.steerRackAngle = 0;
      v.gear = 1;
      v.shiftTimer = 0;
      v.rpm = v.spec.idleRpm;
      v.turboBoost = 0;
      v.engineStalled = false;
      v.gForce = 0;
      v.peakImpactG = 0;
      v.lattice.placeAt(v.pos, v.quat);
      v.carMesh.root.position.copy(v.pos);
      v.carMesh.root.quaternion.copy(v.quat);
      this.placeTrailerBehindTractor(v);
    }

    this.camShake = 0;
    const act = this.active;
    if (act) {
      this.snapCameraBehindVehicle(act);
    }
    this.emitTelemetry();
    if (!silent) {
      this.mpHooks?.onMapChange?.(mapId);
    }
  }

  private createSimVehicle(
    id: VehicleId,
    paintIdOverride: string | undefined,
    posX: number,
    posZ: number,
    yaw: number,
  ): SimVehicle {
    const spec = VEHICLE_SPECS[id];
    const targetPaintId = paintIdOverride ?? spec.defaultPaint;
    const paint = PAINT_FINISHES.find((p) => p.id === targetPaintId) ?? PAINT_FINISHES[0];

    const lattice = new SoftBodyLattice(spec);
    lattice.skeletonGroup.visible = this.showSkeleton;
    const carMesh = new DeformableVehicleMesh(spec, lattice, this.textures, paint, this.isSoftwareGl);
    carMesh.root.add(lattice.skeletonGroup);

    this.scene.add(carMesh.root);
    this.scene.add(carMesh.contactShadow);

    const { eqY, staticSag } = getEqHeight(spec);
    const groundY = this.world.sampleGround(posX, posZ).height;
    const pos = new THREE.Vector3(posX, groundY + eqY, posZ);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

    lattice.placeAt(pos, quat);
    carMesh.root.position.copy(pos);
    carMesh.root.quaternion.copy(quat);

    let trailer: TrailerRig | undefined;
    if (spec.isTruck) {
      const tLattice = new SoftBodyLattice(TRAILER_SPEC);
      tLattice.skeletonGroup.visible = this.showSkeleton;
      const tMesh = buildSemiTrailerMesh(this.textures, tLattice, paint);
      tMesh.root.add(tLattice.skeletonGroup);
      this.scene.add(tMesh.root);
      this.scene.add(tMesh.contactShadow);
      trailer = {
        lattice: tLattice,
        mesh: tMesh,
        pos: new THREE.Vector3(),
        quat: quat.clone(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        wheelSpin: 0,
        wheelComp: [0.1, 0.1],
        wheelCompVel: [0, 0],
        mass: TRAILER_SPEC.mass,
        detached: false,
        kingpinStrain: 0,
        landingGearIntact: true,
      };
    }

    const simVeh: SimVehicle = {
      trackId: this.nextVehicleTrackId++,
      id,
      paintId: targetPaintId,
      spec,
      lattice,
      carMesh,
      pos,
      quat,
      vel: new THREE.Vector3(),
      prevVel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      wheelCompression: [staticSag, staticSag, staticSag, staticSag],
      wheelCompVel: [0, 0, 0, 0],
      wheelSpin: [0, 0, 0, 0],
      wheelAngVel: [0, 0, 0, 0],
      wheelGrounded: [false, false, false, false],
      wheelVisualSteer: [0, 0, 0, 0],
      wheelLocalForce: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      steerRackAngle: 0,
      gear: 1,
      shiftTimer: 0,
      rpm: spec.idleRpm,
      turboBoost: 0,
      engineStalled: false,
      gForce: 0,
      peakImpactG: 0,
      airborne: false,
      smokeTimer: 0,
      skidTimer: 0,
      scrapeSparkTimer: 0,
      flameTimer: 0,
      rotorHeat: 0,
      lastWindshieldCrack: 0,
      prevGear: 1,
      spawnedFrontBumper: false,
      spawnedRearBumper: false,
      spawnedHood: false,
      spawnedDoors: [false, false, false, false],
      spawnedWheels: [false, false, false, false],
      lastMaxSlip: 0,
      lastRpmFrac: 0,
      lastEffThrottle: 0,
      homePos: pos.clone(),
      homeQuat: quat.clone(),
      occupants: [],
      trailer,
    };

    if (trailer) {
      this.placeTrailerBehindTractor(simVeh);
    }

    return simVeh;
  }

  private placeTrailerBehindTractor(v: SimVehicle): void {
    const tr = v.trailer;
    if (!tr) return;
    tr.lattice.reset();
    tr.detached = false;
    tr.kingpinStrain = 0;
    tr.landingGearIntact = true;
    tr.quat.copy(v.quat);
    _v1.copy(TRACTOR_HITCH_LOCAL).sub(TRAILER_KINGPIN_LOCAL).applyQuaternion(v.quat);
    tr.pos.copy(v.pos).add(_v1);
    tr.vel.set(0, 0, 0);
    tr.angVel.set(0, 0, 0);
    tr.wheelComp = [0.1, 0.1];
    tr.wheelCompVel = [0, 0];
    tr.lattice.placeAt(tr.pos, tr.quat);
    tr.mesh.syncDeformation(tr.lattice, true);
    tr.lattice.visualDirty = false;
    tr.mesh.root.position.copy(tr.pos);
    tr.mesh.root.quaternion.copy(tr.quat);
    const gy = this.world.sampleGroundHeight(tr.pos.x, tr.pos.z);
    tr.mesh.contactShadow.position.set(tr.pos.x, gy + 0.025, tr.pos.z);
    tr.mesh.contactShadow.rotation.y = Math.atan2(
      2 * (tr.quat.w * tr.quat.y + tr.quat.x * tr.quat.z),
      1 - 2 * (tr.quat.y * tr.quat.y + tr.quat.z * tr.quat.z),
    );
  }

  private destroySimVehicle(v: SimVehicle): void {
    for (let i = 0; i < 4; i++) {
      this.effects.endSkidTrack(`v${v.trackId}_w${i}`);
    }
    this.scene.remove(v.carMesh.root);
    this.scene.remove(v.carMesh.contactShadow);
    v.carMesh.dispose();
    v.lattice.dispose();
    if (v.trailer) {
      this.effects.endSkidTrack(`v${v.trackId}_tr0`);
      this.effects.endSkidTrack(`v${v.trackId}_tr1`);
      this.scene.remove(v.trailer.mesh.root);
      this.scene.remove(v.trailer.mesh.contactShadow);
      v.trailer.mesh.dispose();
      v.trailer.lattice.dispose();
    }
  }

  private isSpotClear(x: number, z: number, minRadius: number): boolean {
    if (Math.abs(x) > this.world.worldLimit - 6 || Math.abs(z) > this.world.worldLimit - 6) {
      return false;
    }
    for (let i = 0; i < this.vehicles.length; i++) {
      const ov = this.vehicles[i];
      const needD = minRadius + Math.max(ov.spec.width, ov.spec.length * 0.65) + 0.65;
      if (Math.hypot(x - ov.pos.x, z - ov.pos.z) < needD) return false;
      if (ov.trailer && Math.hypot(x - ov.trailer.pos.x, z - ov.trailer.pos.z) < minRadius + TRAILER_LENGTH * 0.52) {
        return false;
      }
    }
    for (let i = 0; i < this.world.solidBoxes.length; i++) {
      const b = this.world.solidBoxes[i];
      if (
        Math.abs(x - b.cx) < b.hx + minRadius + 0.8 &&
        Math.abs(z - b.cz) < b.hz + minRadius + 0.8
      ) {
        return false;
      }
    }
    for (let i = 0; i < this.world.solidCylinders.length; i++) {
      const c = this.world.solidCylinders[i];
      if (Math.hypot(x - c.x, z - c.z) < c.radius + minRadius + 0.8) return false;
    }
    return true;
  }

  private findSpawnSpotNearActive(spec: VehicleSpec): { x: number; z: number; yaw: number } {
    const ref = this.active;
    if (!ref) return { x: 0, z: -24, yaw: 0 };
    _euler.setFromQuaternion(ref.quat, 'YXZ');
    const yaw = _euler.y;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const myR = Math.max(spec.width * 0.55, spec.length * 0.38);

    // Preferred neighbor slots beside / ahead / behind active car
    const candidates: Array<[number, number]> = [
      [3.4, 0],
      [-3.4, 0],
      [6.8, 0],
      [-6.8, 0],
      [0, -6.6],
      [0, 6.6],
      [4.2, -6.2],
      [-4.2, -6.2],
      [4.2, 6.2],
      [-4.2, 6.2],
    ];
    for (const [lat, fwd] of candidates) {
      const cx = ref.pos.x + rx * lat + fx * fwd;
      const cz = ref.pos.z + rz * lat + fz * fwd;
      if (this.isSpotClear(cx, cz, myR)) {
        return { x: cx, z: cz, yaw };
      }
    }
    // Expanding ring fallback
    for (let dist = 9; dist <= 28; dist += 4) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const cx = ref.pos.x + Math.cos(ang) * dist;
        const cz = ref.pos.z + Math.sin(ang) * dist;
        if (this.isSpotClear(cx, cz, myR)) {
          return { x: cx, z: cz, yaw };
        }
      }
    }
    return { x: ref.pos.x + 4, z: ref.pos.z, yaw };
  }

  /** Replace the currently active car in-place (preserves all other spawned cars). */
  public loadVehicle(id: VehicleId, paintIdOverride?: string): void {
    this.releaseGrab();
    const prev = this.vehicles[this.activeVehicleIdx];
    if (prev) {
      _euler.setFromQuaternion(prev.quat, 'YXZ');
      const px = prev.pos.x;
      const pz = prev.pos.z;
      const yaw = _euler.y;
      this.destroySimVehicle(prev);
      const next = this.createSimVehicle(id, paintIdOverride, px, pz, yaw);
      this.vehicles[this.activeVehicleIdx] = next;
    } else {
      const sp = this.getDefaultSpawn();
      const first = this.createSimVehicle(id, paintIdOverride, sp.x, sp.z, sp.yaw);
      this.vehicles = [first];
      this.activeVehicleIdx = 0;
      this.snapCameraBehindVehicle(first);
    }
    const activeCar = this.active;
    if (activeCar) this.mpHooks?.onCarChange?.(activeCar.id, activeCar.paintId);
    this.emitTelemetry();
  }

  /** Spawn an additional live soft-body car near the active vehicle and switch control to it. */
  public spawnVehicle(id: VehicleId, paintIdOverride?: string): boolean {
    if (this.vehicles.length >= MAX_VEHICLES) return false;
    this.releaseGrab();
    const spec = VEHICLE_SPECS[id];
    const spot = this.findSpawnSpotNearActive(spec);
    const v = this.createSimVehicle(id, paintIdOverride, spot.x, spot.z, spot.yaw);
    this.vehicles.push(v);
    this.activeVehicleIdx = this.vehicles.length - 1;
    this.audio.unlock();
    this.emitTelemetry();
    return true;
  }

  public selectVehicleAt(index: number): void {
    if (index < 0 || index >= this.vehicles.length) return;
    if (index === this.activeVehicleIdx) return;
    this.releaseGrab();
    this.activeVehicleIdx = index;
    this.emitTelemetry();
  }

  public removeVehicleAt(index: number): void {
    if (this.vehicles.length <= 1 || index < 0 || index >= this.vehicles.length) return;
    this.releaseGrab();
    const [removed] = this.vehicles.splice(index, 1);
    this.destroySimVehicle(removed);
    if (this.activeVehicleIdx >= this.vehicles.length) {
      this.activeVehicleIdx = this.vehicles.length - 1;
    } else if (index < this.activeVehicleIdx) {
      this.activeVehicleIdx--;
    }
    this.emitTelemetry();
  }

  public clearExtraVehicles(): void {
    if (this.vehicles.length <= 1) return;
    this.releaseGrab();
    const keep = this.active;
    for (let i = 0; i < this.vehicles.length; i++) {
      if (this.vehicles[i] !== keep) {
        this.destroySimVehicle(this.vehicles[i]);
      }
    }
    this.vehicles = [keep];
    this.activeVehicleIdx = 0;
    this.emitTelemetry();
  }

  public setPaint(paintId: string): void {
    const v = this.active;
    if (!v) return;
    v.paintId = paintId;
    const paint = PAINT_FINISHES.find((p) => p.id === paintId);
    if (paint) {
      v.carMesh.setPaint(paint);
      v.trailer?.mesh.setPaint(paint);
    }
    this.mpHooks?.onPaintChange?.(paintId);
    this.emitTelemetry();
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.emitTelemetry();
  }

  public setTimeScale(scale: number): void {
    this.timeScale = scale;
    this.emitTelemetry();
  }

  public setShowSkeleton(show: boolean): void {
    this.showSkeleton = show;
    for (let i = 0; i < this.vehicles.length; i++) {
      this.vehicles[i].lattice.skeletonGroup.visible = show;
      if (this.vehicles[i].trailer) {
        this.vehicles[i].trailer!.lattice.skeletonGroup.visible = show;
      }
    }
    this.emitTelemetry();
  }

  public setMuted(muted: boolean): void {
    this.audio.unlock();
    this.audio.setMuted(muted);
    this.emitTelemetry();
  }

  public setOnPlacementCancel(cb: (() => void) | null): void {
    this.onPlacementCancel = cb;
  }

  public setPlacementMode(config: { kind: PropKind; mode: PropSpawnMode; mass: number } | null): void {
    const prevKind = this.placementConfig?.kind;
    const prevMode = this.placementConfig?.mode;
    this.placementConfig = config;
    if (config && this.grabKeyHeld) {
      this.setGrabActive(false);
    }

    if (!config) {
      this.placementValid = false;
      this.placementGhostGroup.visible = false;
      this.placementRing.visible = false;
      this.updateGrabCursor();
      return;
    }

    if (!prevKind && this.active) {
      _forward.set(0, 0, 1).applyQuaternion(this.active.quat);
      this.placementYaw = Math.atan2(_forward.x, _forward.z);
    }

    if (prevKind !== config.kind || prevMode !== config.mode) {
      this.rebuildPlacementGhost();
    }
    this.updatePlacementFromPointer();
    this.updateGrabCursor();
  }

  private rebuildPlacementGhost(seatedOverride = false): void {
    while (this.placementGhostGroup.children.length > 0) {
      this.placementGhostGroup.remove(this.placementGhostGroup.children[0]);
    }
    this.placementGhostIsSeated = seatedOverride;
    if (!this.placementConfig) return;
    const { kind, mode } = this.placementConfig;
    const def = PROP_CATALOG[kind];
    const effectiveMode: PropSpawnMode = mode === 'pyramid' && !def.supportsPyramid ? 'row' : mode;

    if (kind === 'dummy' && effectiveMode === 'single' && seatedOverride) {
      const m = this.world.buildDummySeated(this.placementGhostMat);
      this.placementGhostGroup.add(m);
      return;
    }

    if (effectiveMode === 'single') {
      const m = this.world.createPropVisual(kind, this.placementGhostMat);
      m.position.set(0, def.halfY, 0);
      this.placementGhostGroup.add(m);
    } else if (effectiveMode === 'row') {
      const count = 5;
      for (let i = 0; i < count; i++) {
        const m = this.world.createPropVisual(kind, this.placementGhostMat);
        m.position.set((i - (count - 1) * 0.5) * def.spacingX, def.halfY, 0);
        this.placementGhostGroup.add(m);
      }
    } else {
      const rows = kind === 'concrete' || kind === 'steel' ? 3 : 4;
      for (let row = 0; row < rows; row++) {
        const count = rows - row;
        for (let col = 0; col < count; col++) {
          const m = this.world.createPropVisual(kind, this.placementGhostMat);
          m.position.set((col - (count - 1) * 0.5) * def.spacingX, def.halfY + row * (def.halfY * 2), 0);
          this.placementGhostGroup.add(m);
        }
      }
    }
  }

  private updatePlacementFromPointer(): void {
    if (!this.placementConfig) {
      this.placementValid = false;
      this.placementGhostGroup.visible = false;
      this.placementRing.visible = false;
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const px = this.pointerClientX > 0 ? this.pointerClientX : rect.left + w * 0.5;
    const py = this.pointerClientY > 0 ? this.pointerClientY : rect.top + h * 0.5;
    this.pointerNdc.set(((px - rect.left) / w) * 2 - 1, -(((py - rect.top) / h) * 2 - 1));
    this.grabRaycaster.setFromCamera(this.pointerNdc, this.camera);

    // Snap single dummy placement onto the nearest unoccupied car seat when aiming at a vehicle cabin!
    this.placementSeatTarget = null;
    if (this.placementConfig.kind === 'dummy' && this.placementConfig.mode === 'single') {
      let bestRayDistSq = 0.72 * 0.72;
      let bestCamDist = Infinity;
      let bestTarget: { vehicleIdx: number; seatIdx: number; localPos: THREE.Vector3; worldPos: THREE.Vector3; quat: THREE.Quaternion } | null = null;
      const seatWorld = new THREE.Vector3();

      for (let vi = 0; vi < this.vehicles.length; vi++) {
        const veh = this.vehicles[vi];
        const seats = getVehicleSeatOffsets(veh.spec);
        for (let si = 0; si < seats.length; si++) {
          if (veh.occupants.some((o) => o.seatIdx === si)) continue;
          // Target upper torso/seat center so hovering over window/roof/seat snaps smoothly
          seatWorld.copy(seats[si]).add(_v2.set(0, 0.25, 0)).applyQuaternion(veh.quat).add(veh.pos);
          const dSq = this.grabRaycaster.ray.distanceSqToPoint(seatWorld);
          if (dSq < bestRayDistSq) {
            const camDist = this.camera.position.distanceTo(seatWorld);
            if (dSq < bestRayDistSq * 0.85 || camDist < bestCamDist) {
              bestRayDistSq = dSq;
              bestCamDist = camDist;
              bestTarget = {
                vehicleIdx: vi,
                seatIdx: si,
                localPos: seats[si].clone(),
                worldPos: seats[si].clone().applyQuaternion(veh.quat).add(veh.pos),
                quat: veh.quat,
              };
            }
          }
        }
      }

      if (bestTarget) {
        if (!this.placementGhostIsSeated) this.rebuildPlacementGhost(true);
        this.placementSeatTarget = {
          vehicleIdx: bestTarget.vehicleIdx,
          seatIdx: bestTarget.seatIdx,
          localPos: bestTarget.localPos,
        };
        this.placementValid = true;
        this.placementHit.copy(bestTarget.worldPos);
        this.placementGhostGroup.position.copy(bestTarget.worldPos);
        this.placementGhostGroup.quaternion.copy(bestTarget.quat);
        this.placementGhostGroup.visible = true;
        this.placementRing.position.copy(bestTarget.worldPos);
        this.placementRing.scale.set(0.55, 0.55, 0.55);
        this.placementRing.visible = true;
        return;
      }
    }

    if (this.placementGhostIsSeated) {
      this.rebuildPlacementGhost(false);
    }

    const hit = new THREE.Vector3();
    if (!this.grabRaycaster.ray.intersectPlane(this.placementGroundPlane, hit)) {
      this.placementValid = false;
      this.placementGhostGroup.visible = false;
      this.placementRing.visible = false;
      return;
    }

    const cx = THREE.MathUtils.clamp(hit.x, -this.world.worldLimit + 4, this.world.worldLimit - 4);
    const cz = THREE.MathUtils.clamp(hit.z, -this.world.worldLimit + 4, this.world.worldLimit - 4);
    const sy =
      this.placementConfig.mode === 'single'
        ? this.world.getPlacementSurfaceY(cx, cz)
        : this.world.sampleGround(cx, cz).height;
    if (sy > 0.2 && this.camera.position.y > sy) {
      const elevPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -sy);
      if (this.grabRaycaster.ray.intersectPlane(elevPlane, hit)) {
        const rx = THREE.MathUtils.clamp(hit.x, -this.world.worldLimit + 4, this.world.worldLimit - 4);
        const rz = THREE.MathUtils.clamp(hit.z, -this.world.worldLimit + 4, this.world.worldLimit - 4);
        const sy2 =
          this.placementConfig.mode === 'single'
            ? this.world.getPlacementSurfaceY(rx, rz)
            : this.world.sampleGround(rx, rz).height;
        if (Math.abs(sy2 - sy) < 1.2) {
          this.placementHit.set(rx, sy2, rz);
        } else {
          this.placementHit.set(cx, sy, cz);
        }
      } else {
        this.placementHit.set(cx, sy, cz);
      }
    } else {
      this.placementHit.set(cx, sy, cz);
    }

    this.placementValid = true;
    this.placementGhostGroup.position.copy(this.placementHit);
    this.placementGhostGroup.rotation.set(0, this.placementYaw, 0);
    this.placementGhostGroup.visible = true;

    const ringScale = Math.max(0.75, PROP_CATALOG[this.placementConfig.kind].radius * 1.65);
    this.placementRing.position.set(this.placementHit.x, this.placementHit.y + 0.04, this.placementHit.z);
    this.placementRing.scale.set(ringScale, ringScale, ringScale);
    this.placementRing.visible = true;
  }

  public spawnProp(kind: PropKind, mode: PropSpawnMode, customMass?: number): void {
    this.audio.unlock();
    const v = this.active;
    if (!v) return;
    _forward.set(0, 0, 1).applyQuaternion(v.quat);
    const len = Math.hypot(_forward.x, _forward.z) || 1;
    this.world.spawnPropFormation(
      kind,
      mode,
      v.pos.x,
      v.pos.z,
      _forward.x / len,
      _forward.z / len,
      customMass,
    );
    this.emitTelemetry();
  }

  public clearProps(): void {
    if (this.grabMode === 'prop' || this.hoverMode === 'prop') {
      this.releaseGrab();
    }
    this.world.clearProps();
    for (const veh of this.vehicles) {
      for (const occ of veh.occupants) {
        veh.carMesh.bodyGroup.remove(occ.mesh);
      }
      veh.occupants.length = 0;
    }
    if (!this.isRemotePropAction) {
      this.mpHooks?.onPropClear?.();
    }
    this.emitTelemetry();
  }

  public startDriving(): void {
    this.audio.unlock();
    this.started = true;
    this.emitTelemetry();
  }

  public setTouchInput(key: keyof InputState, pressed: boolean): void {
    this.audio.unlock();
    this.started = true;
    this.input[key] = pressed;
  }

  public setOnGrabChange(cb: (active: boolean) => void): void {
    this.onGrabChange = cb;
  }

  public setGrabActive(active: boolean): void {
    if (this.grabKeyHeld === active) return;
    this.grabKeyHeld = active;
    if (active) {
      this.isDragging = false;
      this.updateGrabHover();
    } else {
      this.releaseGrab();
    }
    this.updateGrabCursor();
    this.onGrabChange?.(active);
  }

  private repairSingleVehicle(v: SimVehicle): void {
    v.lattice.reset();
    v.carMesh.syncDeformation(v.lattice, true);
    v.spawnedFrontBumper = false;
    v.spawnedRearBumper = false;
    v.spawnedHood = false;
    v.spawnedDoors = [false, false, false, false];
    v.spawnedWheels = [false, false, false, false];
    v.engineStalled = false;
    v.peakImpactG = 0;
    v.rotorHeat = 0;
    v.lastWindshieldCrack = 0;
    v.scrapeSparkTimer = 0;
    v.flameTimer = 0;
    v.prevGear = 1;
    for (const occ of v.occupants) {
      occ.torsoX = occ.torsoZ = occ.torsoVx = occ.torsoVz = 0;
      occ.headX = occ.headZ = occ.headVx = occ.headVz = 0;
      occ.lArmX = occ.lArmZ = occ.lArmVx = occ.lArmVz = 0;
      occ.rArmX = occ.rArmZ = occ.rArmVx = occ.rArmVz = 0;
      occ.legX = occ.legVx = 0;
      occ.slumpX = occ.slumpZ = occ.koFactor = 0;
      occ.rig.torsoPivot.rotation.set(0, 0, 0);
      occ.rig.headPivot.rotation.set(0, 0, 0);
      occ.rig.lArmPivot.rotation.set(0, 0, 0);
      occ.rig.rArmPivot.rotation.set(0, 0, 0);
      occ.rig.lLegPivot.rotation.set(0, 0, 0);
      occ.rig.rLegPivot.rotation.set(0, 0, 0);
    }

    const { eqY, staticSag } = getEqHeight(v.spec);
    const ground = this.world.sampleGround(v.pos.x, v.pos.z, v.pos.y + 1.0);
    _euler.setFromQuaternion(v.quat, 'YXZ');
    v.quat.setFromEuler(_euler.set(0, _euler.y, 0, 'YXZ'));
    v.pos.y = ground.height + eqY;
    v.vel.set(0, 0, 0);
    v.prevVel.set(0, 0, 0);
    v.angVel.set(0, 0, 0);
    v.wheelCompression = [staticSag, staticSag, staticSag, staticSag];
    v.wheelCompVel = [0, 0, 0, 0];
    v.wheelAngVel = [0, 0, 0, 0];
    v.turboBoost = 0;
    for (let i = 0; i < 4; i++) {
      this.effects.endSkidTrack(`v${v.trackId}_w${i}`);
    }
    v.lattice.placeAt(v.pos, v.quat);
    v.carMesh.root.position.copy(v.pos);
    v.carMesh.root.quaternion.copy(v.quat);
    this.placeTrailerBehindTractor(v);
  }

  public repairInPlace(): void {
    this.audio.unlock();
    const v = this.active;
    if (!v) return;
    this.repairSingleVehicle(v);
    this.clearFlyingParts();
    this.mpHooks?.onRepair?.();
    this.emitTelemetry();
  }

  public resetVehicle(resetWorldProps = true): void {
    this.clearFlyingParts();
    this.effects.clear();
    if (resetWorldProps) {
      this.world.resetProps();
    }

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      v.lattice.reset();
      v.carMesh.syncDeformation(v.lattice, true);
      v.spawnedFrontBumper = false;
      v.spawnedRearBumper = false;
      v.spawnedHood = false;
      v.spawnedDoors = [false, false, false, false];
      v.spawnedWheels = [false, false, false, false];
      const { staticSag } = getEqHeight(v.spec);
      v.pos.copy(v.homePos);
      v.quat.copy(v.homeQuat);
      v.vel.set(0, 0, 0);
      v.prevVel.set(0, 0, 0);
      v.angVel.set(0, 0, 0);
      v.wheelCompression = [staticSag, staticSag, staticSag, staticSag];
      v.wheelCompVel = [0, 0, 0, 0];
      v.wheelSpin = [0, 0, 0, 0];
      v.wheelAngVel = [0, 0, 0, 0];
      v.wheelVisualSteer = [0, 0, 0, 0];
      v.steerRackAngle = 0;
      v.gear = 1;
      v.shiftTimer = 0;
      v.rpm = v.spec.idleRpm;
      v.turboBoost = 0;
      v.engineStalled = false;
      v.gForce = 0;
      v.peakImpactG = 0;
      v.rotorHeat = 0;
      v.lastWindshieldCrack = 0;
      v.scrapeSparkTimer = 0;
      v.flameTimer = 0;
      v.prevGear = 1;
      v.lattice.placeAt(v.pos, v.quat);
      v.carMesh.root.position.copy(v.pos);
      v.carMesh.root.quaternion.copy(v.quat);
      this.placeTrailerBehindTractor(v);
    }

    this.camShake = 0;
    const act = this.active;
    if (act) {
      this.snapCameraBehindVehicle(act);
    }
    this.emitTelemetry();
  }

  public teleportToZone(
    zone:
      | 'wall'
      | 'ramps'
      | 'bollards'
      | 'washboard'
      | 'summit'
      | 'upper'
      | 'middle'
      | 'finish'
      | 'canyon_start'
      | 'canyon_jump'
      | 'canyon_floor'
      | 'canyon_landing',
  ): void {
    this.audio.unlock();
    this.started = true;
    const v = this.active;
    if (!v) return;
    this.repairSingleVehicle(v);
    const { eqY } = getEqHeight(v.spec);
    let tx = 0;
    let tz = -24;
    let yaw = 0;
    if (zone === 'wall') {
      tx = 0;
      tz = -28;
    } else if (zone === 'ramps') {
      tx = 44;
      tz = -62;
    } else if (zone === 'bollards') {
      tx = -12;
      tz = -22;
    } else if (zone === 'washboard') {
      tx = 13.5;
      tz = -38;
    } else if (zone === 'summit') {
      tz = MOUNTAIN_SUMMIT_Z;
      tx = mountainRoadCenterX(tz);
      yaw = 0;
    } else if (zone === 'upper') {
      tz = -380;
      tx = mountainRoadCenterX(tz);
      yaw = Math.atan(mountainRoadSlopeX(tz));
    } else if (zone === 'middle') {
      tz = -100;
      tx = mountainRoadCenterX(tz);
      yaw = Math.atan(mountainRoadSlopeX(tz));
    } else if (zone === 'finish') {
      tz = 215;
      tx = mountainRoadCenterX(tz);
      yaw = Math.atan(mountainRoadSlopeX(tz));
    } else if (zone === 'canyon_start') {
      tx = 0;
      tz = CANYON_START_Z;
      yaw = 0;
    } else if (zone === 'canyon_jump') {
      tx = 0;
      tz = -68;
      yaw = 0;
    } else if (zone === 'canyon_floor') {
      tx = -34;
      tz = 4.5;
      yaw = Math.PI * 0.5;
    } else if (zone === 'canyon_landing') {
      tx = 0;
      tz = 78;
      yaw = 0;
    }
    const gy = this.world.sampleGround(tx, tz).height;
    v.pos.set(tx, gy + eqY, tz);
    v.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    v.vel.set(0, 0, 0);
    v.prevVel.set(0, 0, 0);
    v.angVel.set(0, 0, 0);
    v.lattice.placeAt(v.pos, v.quat);
    v.carMesh.root.position.copy(v.pos);
    v.carMesh.root.quaternion.copy(v.quat);
    this.placeTrailerBehindTractor(v);
    this.snapCameraBehindVehicle(v);
  }

  private disposeFlyingPart(fp: FlyingPart): void {
    this.scene.remove(fp.mesh);
    fp.mesh.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }

  private clearFlyingParts(): void {
    for (const fp of this.flyingParts) {
      this.disposeFlyingPart(fp);
    }
    this.flyingParts = [];
  }

  private pushFlyingPart(part: FlyingPart): void {
    if (this.flyingParts.length >= 44) {
      const oldest = this.flyingParts.shift();
      if (oldest) this.disposeFlyingPart(oldest);
    }
    this.scene.add(part.mesh);
    this.flyingParts.push(part);
  }

  private spawnDetachedGroup(
    v: SimVehicle,
    sourceGroup: THREE.Group,
    localImpulse: THREE.Vector3,
    angVel: THREE.Vector3,
  ): void {
    const clone = new THREE.Group();
    const box = new THREE.Box3();
    const tmpBox = new THREE.Box3();
    const mat = new THREE.Matrix4();
    const clonedMeshes: THREE.Mesh[] = [];

    sourceGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geo = obj.geometry.clone();

      // Bake any nested transforms between obj and sourceGroup into cloned geometry
      mat.identity();
      const chain: THREE.Object3D[] = [];
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== sourceGroup) {
        chain.push(cur);
        cur = cur.parent;
      }
      for (let k = chain.length - 1; k >= 0; k--) {
        chain[k].updateMatrix();
        mat.multiply(chain[k].matrix);
      }
      geo.applyMatrix4(mat);
      geo.computeBoundingBox();
      if (geo.boundingBox) {
        tmpBox.copy(geo.boundingBox);
        box.union(tmpBox);
      }

      const m = new THREE.Mesh(geo, obj.material);
      m.castShadow = obj.castShadow;
      m.receiveShadow = obj.receiveShadow;
      clonedMeshes.push(m);
    });

    if (clonedMeshes.length === 0) return;

    const center = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getCenter(center);
    }
    for (const m of clonedMeshes) {
      m.geometry.translate(-center.x, -center.y, -center.z);
      clone.add(m);
    }

    const size = new THREE.Vector3();
    box.getSize(size);
    const radius = Math.max(0.14, Math.min(size.x, size.y, size.z) * 0.45);

    _v1.copy(center).applyQuaternion(v.quat).add(v.pos);
    clone.position.copy(_v1);
    clone.quaternion.copy(v.quat);

    const worldImpulse = localImpulse.clone().applyQuaternion(v.quat);
    this.pushFlyingPart({
      mesh: clone,
      vel: v.vel.clone().multiplyScalar(0.62).add(worldImpulse),
      angVel,
      kind: 'panel',
      radius,
      active: true,
      age: 0,
    });
  }

  private spawnFlyingWheel(v: SimVehicle, wheelIdx: number): void {
    const spinGroup = v.carMesh.wheelSpinMeshes[wheelIdx];
    const clone = new THREE.Group();
    const mat = new THREE.Matrix4();

    spinGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geo = obj.geometry.clone();
      mat.identity();
      const chain: THREE.Object3D[] = [];
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== spinGroup) {
        chain.push(cur);
        cur = cur.parent;
      }
      for (let k = chain.length - 1; k >= 0; k--) {
        chain[k].updateMatrix();
        mat.multiply(chain[k].matrix);
      }
      geo.applyMatrix4(mat);
      const m = new THREE.Mesh(geo, obj.material);
      m.castShadow = obj.castShadow;
      m.receiveShadow = obj.receiveShadow;
      clone.add(m);
    });

    if (clone.children.length === 0) return;

    const th = v.spec.trackHalf;
    const wb = v.spec.wheelBaseHalf;
    const outSign = wheelIdx % 2 === 0 ? 1 : -1;
    const wOff = v.lattice.wheelOffset[wheelIdx];
    const lx = outSign * th + wOff.x;
    const lz = (wheelIdx < 2 ? wb : -wb) + wOff.z;
    const hubY = v.spec.bodyClearance + 0.16 - v.spec.restLength + v.wheelCompression[wheelIdx] + wOff.y;

    _v1.set(lx, hubY, lz).applyQuaternion(v.quat).add(v.pos);
    clone.position.copy(_v1);

    const bend = v.lattice.wheelBend[wheelIdx];
    const camber = wheelIdx % 2 === 0 ? -bend * 0.78 : bend * 0.78;
    _euler.set(v.wheelSpin[wheelIdx], v.wheelVisualSteer[wheelIdx], camber, 'YXZ');
    clone.quaternion.copy(v.quat).multiply(new THREE.Quaternion().setFromEuler(_euler));

    const worldImpulse = new THREE.Vector3(
      outSign * (3.2 + Math.random() * 2.8),
      2.6 + Math.random() * 2.4,
      (Math.random() - 0.5) * 3.2,
    ).applyQuaternion(v.quat);

    this.pushFlyingPart({
      mesh: clone,
      vel: v.vel.clone().multiplyScalar(0.75).add(worldImpulse),
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 8 + (v.vel.length() > 3 ? 12 : 4),
        (Math.random() - 0.5) * 6,
        -outSign * (2.5 + Math.random() * 3.5),
      ),
      kind: 'wheel',
      radius: v.spec.wheelRadius,
      active: true,
      age: 0,
    });
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
      e.preventDefault();
    }
    this.audio.unlock();

    if (code === 'Tab' && !e.repeat) {
      if (this.vehicles.length > 1) {
        this.selectVehicleAt((this.activeVehicleIdx + 1) % this.vehicles.length);
      }
      return;
    }

    if (code === 'KeyW' || code === 'ArrowUp') {
      this.input.throttle = true;
      this.started = true;
    } else if (code === 'KeyS' || code === 'ArrowDown') {
      this.input.brake = true;
      this.started = true;
    } else if (code === 'KeyA' || code === 'ArrowLeft') {
      this.input.left = true;
      this.started = true;
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      this.input.right = true;
      this.started = true;
    } else if (code === 'Space') {
      this.input.handbrake = true;
    } else if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.input.boost = true;
    } else if (code === 'KeyR' && !e.repeat) {
      if (e.shiftKey) this.resetVehicle(true);
      else this.repairInPlace();
    } else if (code === 'KeyB' && !e.repeat) {
      this.setShowSkeleton(!this.showSkeleton);
    } else if (code === 'KeyG') {
      if (!this.grabKeyHeld) {
        this.grabKeyHeld = true;
        this.updateGrabHover();
        this.updateGrabCursor();
        this.onGrabChange?.(true);
      }
    } else if (code === 'KeyC' && !e.repeat) {
      const order: CameraMode[] = ['chase', 'hood', 'orbit', 'cinema'];
      const idx = order.indexOf(this.cameraMode);
      this.setCameraMode(order[(idx + 1) % order.length]);
    } else if (code === 'KeyT' && !e.repeat) {
      const scales = [1.0, 0.25, 0.1];
      const idx = scales.indexOf(this.timeScale);
      this.setTimeScale(scales[(idx + 1) % scales.length]);
    } else if (code === 'Digit1' && !e.repeat) this.loadVehicle('herbst1934');
    else if (code === 'Digit2' && !e.repeat) this.loadVehicle('sedan');
    else if (code === 'Digit3' && !e.repeat) this.loadVehicle('coupe');
    else if (code === 'Digit4' && !e.repeat) this.loadVehicle('muscle');
    else if (code === 'Digit5' && !e.repeat) this.loadVehicle('wagon');
    else if (code === 'Digit6' && !e.repeat) this.loadVehicle('pickup');
    else if (code === 'Digit7' && !e.repeat) this.loadVehicle('suv');
    else if (code === 'Digit8' && !e.repeat) this.loadVehicle('van');
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    if (code === 'KeyW' || code === 'ArrowUp') this.input.throttle = false;
    else if (code === 'KeyS' || code === 'ArrowDown') this.input.brake = false;
    else if (code === 'KeyA' || code === 'ArrowLeft') this.input.left = false;
    else if (code === 'KeyD' || code === 'ArrowRight') this.input.right = false;
    else if (code === 'Space') this.input.handbrake = false;
    else if (code === 'ShiftLeft' || code === 'ShiftRight') this.input.boost = false;
    else if (code === 'KeyG') {
      this.grabKeyHeld = false;
      this.releaseGrab();
      this.updateGrabCursor();
      this.onGrabChange?.(false);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    this.audio.unlock();
    this.pointerClientX = e.clientX;
    this.pointerClientY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.grabKeyHeld && e.button === 0) {
      this.updateGrabHover();
      if (this.hoverMode === 'node' && this.hoverVehicleIdx >= 0 && this.hoverNodeIdx >= 0) {
        this.grabMode = 'node';
        this.grabVehicleIdx = this.hoverVehicleIdx;
        this.grabTargetIsTrailer = this.hoverTargetIsTrailer;
        this.grabNodeIdx = this.hoverNodeIdx;
        this.grabProp = null;
        const lat = this.getGrabLattice(this.grabVehicleIdx, this.grabTargetIsTrailer);
        if (!lat) return;
        const ax = lat.wx[this.grabNodeIdx];
        const ay = lat.wy[this.grabNodeIdx];
        const az = lat.wz[this.grabNodeIdx];
        this.grabDist = Math.max(2.2, this.camera.position.distanceTo(_v1.set(ax, ay, az)));
        this.grabTarget.set(ax, ay, az);
        this.started = true;
        this.updateGrabCursor();
        return;
      }
      if (this.hoverMode === 'prop' && this.hoverProp) {
        this.grabMode = 'prop';
        this.grabProp = this.hoverProp;
        this.grabVehicleIdx = -1;
        this.grabNodeIdx = -1;
        this.grabRagdollNodeIdx = this.hoverRagdollNodeIdx;
        this.world.wakeProp(this.grabProp, true);
        if (this.grabProp.ragdoll && this.grabProp.ragdollData && this.grabRagdollNodeIdx >= 0) {
          const rd = this.grabProp.ragdollData;
          const idx = this.grabRagdollNodeIdx;
          rd.grabNodeIdx = idx;
          _v1.set(rd.px[idx], rd.py[idx], rd.pz[idx]);
          this.grabDist = Math.max(2.2, this.camera.position.distanceTo(_v1));
          this.grabTarget.copy(_v1);
        } else {
          this.grabRagdollNodeIdx = -1;
          this.grabDist = Math.max(2.2, this.camera.position.distanceTo(this.grabProp.pos));
          this.grabTarget.copy(this.grabProp.pos);
        }
        this.started = true;
        this.updateGrabCursor();
        return;
      }
      return;
    }

    if (this.placementConfig) {
      if (e.button === 0) {
        this.updatePlacementFromPointer();
        if (this.placementValid) {
          if (this.placementSeatTarget) {
            const veh = this.vehicles[this.placementSeatTarget.vehicleIdx];
            if (veh) {
              const dummyMesh = this.world.buildDummySeated();
              const rig = dummyMesh.userData.seatedRig as SeatedDummyRig;
              dummyMesh.position.copy(this.placementSeatTarget.localPos);
              veh.carMesh.bodyGroup.add(dummyMesh);
              veh.occupants.push({
                seatIdx: this.placementSeatTarget.seatIdx,
                localPos: this.placementSeatTarget.localPos.clone(),
                mesh: dummyMesh,
                rig,
                torsoX: 0,
                torsoZ: 0,
                torsoVx: 0,
                torsoVz: 0,
                headX: 0,
                headZ: 0,
                headVx: 0,
                headVz: 0,
                lArmX: 0,
                lArmZ: 0,
                lArmVx: 0,
                lArmVz: 0,
                rArmX: 0,
                rArmZ: 0,
                rArmVx: 0,
                rArmVz: 0,
                legX: 0,
                legVx: 0,
                slumpX: 0,
                slumpZ: 0,
                koFactor: 0,
              });
              this.audio.playImpact(0.2, false);
              this.emitTelemetry();
              this.updatePlacementFromPointer();
              return;
            }
          }
          this.world.spawnPropFormationAt(
            this.placementConfig.kind,
            this.placementConfig.mode,
            this.placementHit.x,
            this.placementHit.z,
            this.placementYaw,
            this.placementConfig.mass,
          );
          if (!this.isRemotePropAction) {
            this.mpHooks?.onPropSpawn?.({
              kind: this.placementConfig.kind,
              mode: this.placementConfig.mode,
              x: this.placementHit.x,
              z: this.placementHit.z,
              yaw: this.placementYaw,
              mass: this.placementConfig.mass,
            });
          }
          this.emitTelemetry();
          this.updatePlacementFromPointer();
        }
        return;
      }
      if (e.button === 2) {
        this.setPlacementMode(null);
        this.onPlacementCancel?.();
        return;
      }
    }

    this.isDragging = true;
  }

  private handlePointerMove(e: PointerEvent): void {
    this.pointerClientX = e.clientX;
    this.pointerClientY = e.clientY;

    if (this.grabMode !== 'none') {
      this.updateGrabTargetFromPointer();
      return;
    }
    if (this.grabKeyHeld) {
      this.updateGrabHover();
      this.updateGrabCursor();
      return;
    }
    if (this.placementConfig) {
      this.updatePlacementFromPointer();
      return;
    }
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.orbitYaw -= dx * 0.007;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.006, -0.45, 1.25);
    if (this.cameraMode !== 'orbit' && Math.hypot(dx, dy) > 2) {
      this.cameraMode = 'orbit';
      this.emitTelemetry();
    }
  }

  private handlePointerUp(): void {
    this.isDragging = false;
    if (this.grabMode !== 'none') {
      if (this.grabProp?.ragdollData) this.grabProp.ragdollData.grabNodeIdx = -1;
      this.grabMode = 'none';
      this.grabVehicleIdx = -1;
      this.grabTargetIsTrailer = false;
      this.grabNodeIdx = -1;
      this.grabProp = null;
      this.grabRagdollNodeIdx = -1;
      this.updateGrabCursor();
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (this.grabMode !== 'none') {
      this.grabDist = THREE.MathUtils.clamp(this.grabDist - e.deltaY * 0.012, 2.2, 42);
      this.updateGrabTargetFromPointer();
      return;
    }
    if (this.placementConfig) {
      this.placementYaw += e.deltaY > 0 ? -0.26 : 0.26;
      this.updatePlacementFromPointer();
      return;
    }
    this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.006, 2.8, 28.0);
  }

  private getGrabLattice(vi: number, isTrailer: boolean): SoftBodyLattice | null {
    const veh = this.vehicles[vi];
    if (!veh) return null;
    if (isTrailer) return veh.trailer?.lattice ?? null;
    return veh.lattice;
  }

  private releaseGrab(): void {
    if (this.grabProp?.ragdollData) this.grabProp.ragdollData.grabNodeIdx = -1;
    this.grabMode = 'none';
    this.grabVehicleIdx = -1;
    this.grabTargetIsTrailer = false;
    this.grabNodeIdx = -1;
    this.grabProp = null;
    this.grabRagdollNodeIdx = -1;
    this.hoverMode = 'none';
    this.hoverVehicleIdx = -1;
    this.hoverTargetIsTrailer = false;
    this.hoverNodeIdx = -1;
    this.hoverProp = null;
    this.hoverRagdollNodeIdx = -1;
    if (this.grabLine) this.grabLine.visible = false;
    if (this.grabAnchorMesh) this.grabAnchorMesh.visible = false;
    if (this.grabTargetMesh) this.grabTargetMesh.visible = false;
  }

  private updateGrabCursor(): void {
    const canvas = this.renderer.domElement;
    if (this.grabMode !== 'none') canvas.style.cursor = 'grabbing';
    else if (this.grabKeyHeld) canvas.style.cursor = this.hoverMode !== 'none' ? 'grab' : 'crosshair';
    else if (this.placementConfig) canvas.style.cursor = 'crosshair';
    else canvas.style.cursor = '';
  }

  private updateGrabHover(): void {
    if (!this.grabKeyHeld || this.vehicles.length === 0) {
      this.hoverMode = 'none';
      this.hoverVehicleIdx = -1;
      this.hoverNodeIdx = -1;
      this.hoverProp = null;
      this.hoverRagdollNodeIdx = -1;
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const mx = this.pointerClientX - rect.left;
    const my = this.pointerClientY - rect.top;

    let bestScore = Infinity;
    let bestDepth = Infinity;
    let foundMode: 'none' | 'node' | 'prop' = 'none';
    let foundVehicle = -1;
    let foundIsTrailer = false;
    let foundNode = -1;
    let foundProp: DynamicProp | null = null;
    let foundRagdollNode = -1;

    // 1. Check all 364 live soft-body nodes across ALL spawned vehicles & attached/detached trailers!
    for (let vi = 0; vi < this.vehicles.length; vi++) {
      const veh = this.vehicles[vi];
      for (let pass = 0; pass < (veh.trailer ? 2 : 1); pass++) {
        const lat = pass === 0 ? veh.lattice : veh.trailer!.lattice;
        for (let i = 0; i < lat.nodeCount; i++) {
          _v1.set(lat.wx[i], lat.wy[i], lat.wz[i]).project(this.camera);
          if (_v1.z < -1 || _v1.z > 1) continue;
          const sx = (_v1.x * 0.5 + 0.5) * w;
          const sy = (-_v1.y * 0.5 + 0.5) * h;
          const dPx = Math.hypot(sx - mx, sy - my);
          if (dPx > 46) continue;
          const score = dPx + _v1.z * 8;
          if (score < bestScore && _v1.z <= bestDepth + 0.04) {
            bestScore = score;
            bestDepth = _v1.z;
            foundMode = 'node';
            foundVehicle = vi;
            foundIsTrailer = pass === 1;
            foundNode = i;
            foundProp = null;
            foundRagdollNode = -1;
          }
        }
      }
    }

    // 2. Check all spawned dynamic props & individual 15-node ragdoll particles
    const props = this.world.props;
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (p.ragdoll && p.ragdollData) {
        const rd = p.ragdollData;
        for (let ni = 0; ni < RAGDOLL_NODE_COUNT; ni++) {
          _v1.set(rd.px[ni], rd.py[ni], rd.pz[ni]).project(this.camera);
          if (_v1.z < -1 || _v1.z > 1) continue;
          const sx = (_v1.x * 0.5 + 0.5) * w;
          const sy = (-_v1.y * 0.5 + 0.5) * h;
          const dPx = Math.hypot(sx - mx, sy - my);
          if (dPx > 46) continue;
          const score = dPx * 0.8 + _v1.z * 8;
          if (score < bestScore) {
            bestScore = score;
            bestDepth = _v1.z;
            foundMode = 'prop';
            foundVehicle = -1;
            foundNode = -1;
            foundProp = p;
            foundRagdollNode = ni;
          }
        }
        continue;
      }
      _v1.copy(p.pos).project(this.camera);
      if (_v1.z < -1 || _v1.z > 1) continue;
      const sx = (_v1.x * 0.5 + 0.5) * w;
      const sy = (-_v1.y * 0.5 + 0.5) * h;
      const dPx = Math.hypot(sx - mx, sy - my);
      const camDist = Math.max(1, this.camera.position.distanceTo(p.pos));
      const approxRadPx = Math.max(40, (p.radius / camDist) * h * 1.15);
      if (dPx > approxRadPx) continue;
      const score = dPx * 0.85 + _v1.z * 8;
      if (score < bestScore) {
        bestScore = score;
        bestDepth = _v1.z;
        foundMode = 'prop';
        foundVehicle = -1;
        foundNode = -1;
        foundProp = p;
        foundRagdollNode = -1;
      }
    }

    this.hoverMode = foundMode;
    this.hoverVehicleIdx = foundVehicle;
    this.hoverTargetIsTrailer = foundIsTrailer;
    this.hoverNodeIdx = foundNode;
    this.hoverProp = foundProp;
    this.hoverRagdollNodeIdx = foundRagdollNode;
  }

  private updateGrabTargetFromPointer(): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.pointerNdc.set(
      ((this.pointerClientX - rect.left) / w) * 2 - 1,
      -(((this.pointerClientY - rect.top) / h) * 2 - 1),
    );
    this.grabRaycaster.setFromCamera(this.pointerNdc, this.camera);
    this.grabTarget
      .copy(this.grabRaycaster.ray.origin)
      .addScaledVector(this.grabRaycaster.ray.direction, this.grabDist);
    const gy = this.world.sampleGround(this.grabTarget.x, this.grabTarget.z).height;
    if (this.grabTarget.y < gy + 0.08) this.grabTarget.y = gy + 0.08;
  }

  private applyGrabToLattice(lat: SoftBodyLattice, effMass: number, vi: number, isTrailer: boolean): void {
    if (
      this.grabMode !== 'node' ||
      this.grabVehicleIdx !== vi ||
      this.grabTargetIsTrailer !== isTrailer ||
      this.grabNodeIdx < 0
    ) {
      return;
    }
    const idx = this.grabNodeIdx;
    const ax = lat.wx[idx];
    const ay = lat.wy[idx];
    const az = lat.wz[idx];

    const dx = this.grabTarget.x - ax;
    const dy = this.grabTarget.y - ay;
    const dz = this.grabTarget.z - az;

    const stiffness = effMass * 24;
    const damping = effMass * 4.2;
    let fx = dx * stiffness - lat.vx[idx] * damping;
    let fy = dy * stiffness - lat.vy[idx] * damping;
    let fz = dz * stiffness - lat.vz[idx] * damping;

    const maxF = effMass * 55;
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen > maxF) {
      const s = maxF / fLen;
      fx *= s;
      fy *= s;
      fz *= s;
    }

    lat.fx[idx] += fx * 0.45;
    lat.fy[idx] += fy * 0.45;
    lat.fz[idx] += fz * 0.45;

    let wSum = 0;
    const rMax = 0.92;
    const rMaxSq = rMax * rMax;
    for (let i = 0; i < lat.nodeCount; i++) {
      if (i === idx) continue;
      const dSq = (lat.wx[i] - ax) ** 2 + (lat.wy[i] - ay) ** 2 + (lat.wz[i] - az) ** 2;
      if (dSq < rMaxSq) wSum += 1 - Math.sqrt(dSq) / rMax;
    }
    if (wSum > 0.001) {
      const scale = 0.55 / wSum;
      for (let i = 0; i < lat.nodeCount; i++) {
        if (i === idx) continue;
        const dSq = (lat.wx[i] - ax) ** 2 + (lat.wy[i] - ay) ** 2 + (lat.wz[i] - az) ** 2;
        if (dSq < rMaxSq) {
          const w = (1 - Math.sqrt(dSq) / rMax) * scale;
          lat.fx[i] += fx * w;
          lat.fy[i] += fy * w;
          lat.fz[i] += fz * w;
        }
      }
    }
  }

  private applyGrabToProp(dt: number): void {
    if (this.grabMode !== 'prop' || !this.grabProp) return;
    const p = this.grabProp;
    this.world.wakeProp(p, true);

    if (p.ragdoll && p.ragdollData && this.grabRagdollNodeIdx >= 0) {
      const rd = p.ragdollData;
      const ni = this.grabRagdollNodeIdx;
      rd.grabNodeIdx = ni;
      const pull = 1 - Math.exp(-16 * dt);
      rd.px[ni] = THREE.MathUtils.lerp(rd.px[ni], this.grabTarget.x, pull);
      rd.py[ni] = THREE.MathUtils.lerp(rd.py[ni], this.grabTarget.y, pull);
      rd.pz[ni] = THREE.MathUtils.lerp(rd.pz[ni], this.grabTarget.z, pull);
      const rdt = Math.max(0.008, rd.lastDt);
      const maxStep = 22 * rdt;
      const dx = rd.px[ni] - rd.ox[ni];
      const dy = rd.py[ni] - rd.oy[ni];
      const dz = rd.pz[ni] - rd.oz[ni];
      const dl = Math.hypot(dx, dy, dz);
      if (dl > maxStep) {
        const s = maxStep / dl;
        rd.ox[ni] = rd.px[ni] - dx * s;
        rd.oy[ni] = rd.py[ni] - dy * s;
        rd.oz[ni] = rd.pz[ni] - dz * s;
      }
      return;
    }

    const body = this.world.propPhysics.getPropBody(p.id);
    if (!body) return;
    body.wakeUp();
    const dx = this.grabTarget.x - body.position.x;
    const dy = this.grabTarget.y - body.position.y;
    const dz = this.grabTarget.z - body.position.z;
    const massFeel = THREE.MathUtils.clamp(680 / (480 + p.mass), 0.2, 1.0);
    const kp = 14 * massFeel;
    const blend = 1 - Math.exp(-12 * massFeel * dt);
    body.velocity.x = THREE.MathUtils.lerp(body.velocity.x, THREE.MathUtils.clamp(dx * kp, -24, 24), blend);
    body.velocity.y = THREE.MathUtils.lerp(body.velocity.y, THREE.MathUtils.clamp(dy * kp, -20, 20), blend);
    body.velocity.z = THREE.MathUtils.lerp(body.velocity.z, THREE.MathUtils.clamp(dz * kp, -24, 24), blend);
    const angDamp = Math.pow(0.14, dt);
    body.angularVelocity.scale(angDamp, body.angularVelocity);
  }

  private syncGrabberVisuals(): void {
    if (
      this.grabMode === 'node' &&
      this.grabVehicleIdx >= 0 &&
      this.grabVehicleIdx < this.vehicles.length &&
      this.grabNodeIdx >= 0
    ) {
      const lat = this.getGrabLattice(this.grabVehicleIdx, this.grabTargetIsTrailer);
      if (lat) {
        const ax = lat.wx[this.grabNodeIdx];
        const ay = lat.wy[this.grabNodeIdx];
        const az = lat.wz[this.grabNodeIdx];
        this.grabLinePos[0] = ax;
        this.grabLinePos[1] = ay;
        this.grabLinePos[2] = az;
        this.grabLinePos[3] = this.grabTarget.x;
        this.grabLinePos[4] = this.grabTarget.y;
        this.grabLinePos[5] = this.grabTarget.z;
        this.grabLine.geometry.attributes.position.needsUpdate = true;
        this.grabLine.visible = true;
        this.grabAnchorMesh.position.set(ax, ay, az);
        this.grabAnchorMesh.visible = true;
        this.grabTargetMesh.position.copy(this.grabTarget);
        this.grabTargetMesh.visible = true;
        return;
      }
    }

    if (this.grabMode === 'prop' && this.grabProp) {
      const p = this.grabProp;
      let ax = p.pos.x;
      let ay = p.pos.y;
      let az = p.pos.z;
      if (p.ragdoll && p.ragdollData && this.grabRagdollNodeIdx >= 0) {
        ax = p.ragdollData.px[this.grabRagdollNodeIdx];
        ay = p.ragdollData.py[this.grabRagdollNodeIdx];
        az = p.ragdollData.pz[this.grabRagdollNodeIdx];
      }
      this.grabLinePos[0] = ax;
      this.grabLinePos[1] = ay;
      this.grabLinePos[2] = az;
      this.grabLinePos[3] = this.grabTarget.x;
      this.grabLinePos[4] = this.grabTarget.y;
      this.grabLinePos[5] = this.grabTarget.z;
      this.grabLine.geometry.attributes.position.needsUpdate = true;
      this.grabLine.visible = true;
      this.grabAnchorMesh.position.set(ax, ay, az);
      this.grabAnchorMesh.visible = true;
      this.grabTargetMesh.position.copy(this.grabTarget);
      this.grabTargetMesh.visible = true;
      return;
    }

    this.grabLine.visible = false;
    this.grabTargetMesh.visible = false;
    if (
      this.grabKeyHeld &&
      this.hoverMode === 'node' &&
      this.hoverVehicleIdx >= 0 &&
      this.hoverVehicleIdx < this.vehicles.length &&
      this.hoverNodeIdx >= 0
    ) {
      const lat = this.getGrabLattice(this.hoverVehicleIdx, this.hoverTargetIsTrailer);
      if (lat) {
        this.grabAnchorMesh.position.set(
          lat.wx[this.hoverNodeIdx],
          lat.wy[this.hoverNodeIdx],
          lat.wz[this.hoverNodeIdx],
        );
        this.grabAnchorMesh.visible = true;
        return;
      }
    }
    if (this.grabKeyHeld && this.hoverMode === 'prop' && this.hoverProp) {
      if (this.hoverProp.ragdoll && this.hoverProp.ragdollData && this.hoverRagdollNodeIdx >= 0) {
        const rd = this.hoverProp.ragdollData;
        const ni = this.hoverRagdollNodeIdx;
        this.grabAnchorMesh.position.set(rd.px[ni], rd.py[ni], rd.pz[ni]);
      } else {
        this.grabAnchorMesh.position.copy(this.hoverProp.pos);
      }
      this.grabAnchorMesh.visible = true;
    } else {
      this.grabAnchorMesh.visible = false;
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick(now: number): void {
    if (this.disposed) return;

    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;
    const simDt = rawDt * this.timeScale;

    if (!this.contextLost && this.vehicles.length > 0) {
      const baseSubsteps =
        this.timeScale < 0.5 ? 2 : this.vehicles.length >= 4 ? 2 : this.vehicles.length >= 2 ? 3 : 4;
      const actSpdSq = this.active ? this.active.vel.lengthSq() : 0;
      const substeps =
        this.timeScale >= 0.5 && actSpdSq > 38 * 38 && this.vehicles.length <= 2
          ? Math.min(6, baseSubsteps + 2)
          : baseSubsteps;
      const stepDt = simDt / substeps;
      for (let s = 0; s < substeps; s++) {
        // Snapshot all vehicles BEFORE stepping so car-vs-car XPBD impacts are 100% symmetric
        this.snapshotCarObstacles();
        for (let vi = 0; vi < this.vehicles.length; vi++) {
          this.stepVehiclePhysics(this.vehicles[vi], vi, vi === this.activeVehicleIdx, stepDt);
        }
      }

      const act = this.active;
      if (act) {
        this.audio.update({
          rpmNorm: act.lastRpmFrac,
          throttle: act.lastEffThrottle,
          speedKmh: act.vel.length() * 3.6,
          tireSlip: act.lastMaxSlip,
          timeScale: this.timeScale,
          stalled: act.engineStalled,
          engineDamage: act.lattice.engineDamage,
        });
      }

      this.effects.update(simDt, (x, z) => this.world.sampleGroundHeight(x, z), this.camera.quaternion);
      this.applyGrabToProp(simDt);
      this.world.updateProps(simDt);
      this.processVehiclePropContacts(simDt);
      this.updateFlyingParts(simDt);
      this.updateRemotePlayers(rawDt);
      if (this.grabKeyHeld && this.grabMode === 'none') {
        this.updateGrabHover();
        this.updateGrabCursor();
      }
      this.syncGrabberVisuals();
      this.updateCamera(rawDt);

      if (act) {
        this.sunLight.position.set(act.pos.x + 42, act.pos.y + 68, act.pos.z + 28);
        this.sunLight.target.position.copy(act.pos);
      }

      this.updateCameraFrustumCulling();
      for (let vi = 0; vi < this.vehicles.length; vi++) {
        this.syncVehicleVisuals(this.vehicles[vi], simDt);
      }
      this.renderer.render(this.scene, this.camera);
    }

    this.telemetryAccum += rawDt;
    if (this.telemetryAccum >= 0.065) {
      this.telemetryAccum = 0;
      this.emitTelemetry();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  /**
   * Explicitly hide dynamic props, secondary vehicles, remote players, and flying parts
   * that sit outside the camera frustum (behind camera or off-screen) so they consume zero GPU draw/shadow cost.
   */
  private updateCameraFrustumCulling(): void {
    this.camera.updateMatrixWorld();
    this.frustumMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    this.frustum.setFromProjectionMatrix(this.frustumMatrix);

    // 1. Dynamic props & ragdoll dummies
    const props = this.world.props;
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (this.grabProp === p) {
        if (!p.ragdoll) p.mesh.visible = true;
        if (p.ragdoll && p.ragdollData) p.ragdollData.visuals.group.visible = true;
        continue;
      }
      if (p.ragdoll && p.ragdollData) {
        const rd = p.ragdollData;
        _v1.set(rd.px[0], rd.py[0], rd.pz[0]);
        this.cullSphere.set(_v1, 2.2);
        rd.visuals.group.visible = this.frustum.intersectsSphere(this.cullSphere);
      } else {
        const r = Math.max(p.radius, p.halfX, p.halfY, p.halfZ) + 1.5;
        this.cullSphere.set(p.pos, r);
        p.mesh.visible = this.frustum.intersectsSphere(this.cullSphere);
      }
    }

    // 2. Local vehicles (never cull active or currently grabbed car)
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (i === this.activeVehicleIdx || (this.grabMode === 'node' && this.grabVehicleIdx === i)) {
        v.carMesh.root.visible = true;
        v.carMesh.contactShadow.visible = true;
        if (v.trailer) {
          v.trailer.mesh.root.visible = true;
          v.trailer.mesh.contactShadow.visible = true;
        }
        continue;
      }
      const r = Math.max(v.spec.length, v.spec.width) * 0.72 + 1.5;
      this.cullSphere.set(v.pos, r);
      const vis = this.frustum.intersectsSphere(this.cullSphere);
      v.carMesh.root.visible = vis;
      v.carMesh.contactShadow.visible = vis;
      if (v.trailer) {
        this.cullSphere.set(v.trailer.pos, 5.2);
        const tVis = this.frustum.intersectsSphere(this.cullSphere);
        v.trailer.mesh.root.visible = tVis;
        v.trailer.mesh.contactShadow.visible = tVis;
      }
    }

    // 3. Remote multiplayer cars & nametag sprites
    for (const rp of this.remotePlayers.values()) {
      const r = Math.max(rp.spec.length, rp.spec.width) * 0.72 + 2.0;
      this.cullSphere.set(rp.pos, r);
      const vis = this.frustum.intersectsSphere(this.cullSphere);
      rp.carMesh.root.visible = vis;
      rp.carMesh.contactShadow.visible = vis;
      rp.nameSprite.visible = vis;
    }

    // 4. Flying detached parts (bumpers, hood, doors, rolling wheels)
    for (let i = 0; i < this.flyingParts.length; i++) {
      const fp = this.flyingParts[i];
      if (!fp.active) continue;
      this.cullSphere.set(fp.mesh.position, fp.kind === 'wheel' ? fp.radius + 0.5 : 2.2);
      fp.mesh.visible = this.frustum.intersectsSphere(this.cullSphere);
    }
  }

  private computeAckermann(spec: VehicleSpec, rackAngle: number): [number, number] {
    if (Math.abs(rackAngle) < 0.001) return [0, 0];
    const L = spec.wheelBaseHalf * 2;
    const W = spec.trackHalf * 2;
    const tanA = Math.tan(Math.abs(rackAngle));
    const R = L / Math.max(0.001, tanA);
    const inner = Math.atan(L / Math.max(0.35, R - W * 0.5));
    const outer = Math.atan(L / (R + W * 0.5));
    return rackAngle > 0 ? [inner, outer] : [-outer, -inner];
  }

  private stepVehiclePhysics(v: SimVehicle, vi: number, isActive: boolean, dt: number): void {
    const spec = v.spec;
    v.lattice.clearForces();
    v.pos.copy(v.lattice.framePos);
    v.quat.copy(v.lattice.frameQuat);
    v.vel.copy(v.lattice.frameVel);
    v.angVel.copy(v.lattice.frameAngVel);
    v.prevVel.copy(v.vel);

    _right.set(1, 0, 0).applyQuaternion(v.quat);
    _up.set(0, 1, 0).applyQuaternion(v.quat);
    _forward.set(0, 0, 1).applyQuaternion(v.quat);

    const forwardSpeed = v.vel.dot(_forward);
    const carLatSpeed = v.vel.dot(_right);
    const bodySlip = Math.abs(forwardSpeed) > 3.0 ? Math.atan2(carLatSpeed, Math.abs(forwardSpeed)) : 0;

    // Speed-sensitive steering with natural counter-steer authority & caster self-alignment
    const steerInput = isActive ? (this.input.left ? 1 : 0) - (this.input.right ? 1 : 0) : 0;
    const speedSteerScale = Math.max(0.28, 1 / (1 + forwardSpeed * forwardSpeed * 0.00115));
    const isCounterSteering = Math.abs(bodySlip) > 0.11 && steerInput * carLatSpeed > 0;
    const effMaxSteer = Math.min(
      spec.maxSteerAngle,
      spec.maxSteerAngle * speedSteerScale * (isCounterSteering ? 1.38 : 1.0),
    );
    const casterAngle =
      isActive && Math.abs(forwardSpeed) > 4.0
        ? THREE.MathUtils.clamp(bodySlip * 0.42, -effMaxSteer * 0.65, effMaxSteer * 0.65)
        : 0;
    const targetRack = steerInput !== 0 ? steerInput * effMaxSteer : casterAngle;
    const rackRate = steerInput !== 0 ? (isCounterSteering ? 11.5 : 8.2) : 6.2 + Math.min(5.0, Math.abs(forwardSpeed) * 0.22);
    v.steerRackAngle = THREE.MathUtils.damp(v.steerRackAngle, targetRack, rackRate, dt);

    const [flAck, frAck] = this.computeAckermann(spec, v.steerRackAngle);
    v.wheelVisualSteer[0] = flAck + v.lattice.wheelBend[0] * 0.65;
    v.wheelVisualSteer[1] = frAck - v.lattice.wheelBend[1] * 0.65;
    v.wheelVisualSteer[2] = v.lattice.wheelBend[2] * 0.35;
    v.wheelVisualSteer[3] = -v.lattice.wheelBend[3] * 0.35;

    const brakesDisabled = this.noBrakesMode && this.world.mapId === 'mountain' && isActive;
    let throttle = isActive && this.input.throttle && !v.engineStalled ? 1 : 0;
    const brake = isActive && this.input.brake && !brakesDisabled ? 1 : 0;
    if (isActive && this.input.boost && !v.engineStalled) throttle = 1.45;

    if (isActive) {
      if (v.gear === -1) {
        if (this.input.throttle && forwardSpeed > -1.0) v.gear = 1;
      } else if (!brakesDisabled && this.input.brake && forwardSpeed < 1.0 && !this.input.throttle) {
        v.gear = -1;
      }
    }

    const effThrottle = isActive
      ? v.gear === -1
        ? this.input.brake && !v.engineStalled
          ? 1
          : 0
        : throttle
      : 0;
    const effBrake = isActive
      ? v.gear === -1
        ? this.input.throttle && !brakesDisabled
          ? 1
          : 0
        : brake
      : Math.abs(forwardSpeed) < 3.5
        ? 0.36
        : 0.05;

    // Average driven wheel speed (allows genuine burnouts & gravel wheelspin RPM)
    let drivenAngSum = 0;
    let drivenCount = 0;
    for (let i = 0; i < 4; i++) {
      if (v.lattice.wheelsDetached[i]) continue;
      const isFront = i < 2;
      const isDriven =
        spec.driveType === 'AWD' ||
        spec.driveType === '4WD' ||
        (spec.driveType === 'RWD' && !isFront);
      if (isDriven) {
        drivenAngSum += Math.abs(v.wheelAngVel[i]);
        drivenCount++;
      }
    }
    const wheelAngSpeed = drivenCount > 0 ? drivenAngSum / drivenCount : Math.abs(forwardSpeed) / spec.wheelRadius;
    const ratioIdx = v.gear === -1 ? 0 : Math.max(1, v.gear);
    const totalRatio = spec.gearRatios[ratioIdx] * spec.finalDrive;
    const coupledRpm = (wheelAngSpeed * totalRatio * 60) / (Math.PI * 2);
    // Realistic clutch slip launch RPM so standing starts feel punchy instead of bogging down
    const clutchBlend = THREE.MathUtils.clamp((coupledRpm - spec.idleRpm * 1.1) / (spec.redlineRpm * 0.28), 0, 1);
    const launchRpm = spec.idleRpm + Math.min(1, effThrottle) * (spec.redlineRpm * 0.56 - spec.idleRpm);
    const targetRpm = THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(Math.max(coupledRpm, launchRpm), coupledRpm, clutchBlend) + (v.shiftTimer > 0 ? -420 : 0),
      spec.idleRpm,
      spec.maxRpm,
    );
    v.rpm = THREE.MathUtils.damp(v.rpm, targetRpm, effThrottle > 0.1 ? 11.5 : 8.5, dt);

    const rpmFrac = THREE.MathUtils.clamp((v.rpm - spec.idleRpm) / (spec.maxRpm - spec.idleRpm), 0, 1);
    const isTurbo = Boolean(spec.isCoupe || spec.isHypercar || spec.isWagon || spec.isTruck);
    const turboTarget = isTurbo && effThrottle > 0.22 && v.shiftTimer <= 0
      ? THREE.MathUtils.clamp((rpmFrac - 0.16) / 0.72, 0, 1) * Math.min(1.2, effThrottle)
      : 0;
    v.turboBoost = THREE.MathUtils.damp(v.turboBoost, turboTarget, turboTarget > v.turboBoost ? 3.5 : 7.8, dt);

    if (v.shiftTimer > 0) {
      v.shiftTimer -= dt;
    } else if (v.gear >= 1 && isActive) {
      const upshiftThresh = effThrottle > 0.7 ? 0.94 : 0.76;
      const downshiftThresh = effThrottle > 0.85 ? 0.48 : 0.34;
      if (v.rpm > spec.redlineRpm * upshiftThresh && v.gear < spec.gearRatios.length - 1 && effThrottle > 0.1) {
        v.gear++;
        v.shiftTimer = spec.isHypercar ? 0.08 : 0.14;
      } else if (v.rpm < spec.redlineRpm * downshiftThresh && v.gear > 1) {
        v.gear--;
        v.shiftTimer = spec.isHypercar ? 0.06 : 0.1;
        // Crisp downshift rev-match blip
        v.rpm = Math.min(spec.maxRpm, v.rpm * 1.18);
      }
    }

    // Torque curve with realistic low-end build, mid-range peak, slight high-RPM taper, & turbo boost
    const torqueCurve = (0.58 + 0.56 * Math.sin(Math.pow(rpmFrac, 0.82) * Math.PI)) * (isTurbo ? 0.84 + v.turboBoost * 0.36 : 1.0);
    const damagePowerMult = Math.max(0.24, 1 - v.lattice.engineDamage * 0.68);
    // Soft rev-limiter cut near maxRpm
    const revCut = v.rpm > spec.redlineRpm * 1.03 ? 0.15 : 1.0;
    const driveForceTotal =
      v.shiftTimer > 0 || v.engineStalled
        ? 0
        : effThrottle *
          torqueCurve *
          revCut *
          spec.engineTorque *
          damagePowerMult *
          (totalRatio / spec.wheelRadius) *
          0.66 *
          (v.gear === -1 ? -0.62 : 1);

    // Subtle lift-off engine braking on driven wheels (tucks nose naturally into corners)
    const engineBrakeTotal =
      effThrottle < 0.05 && !v.engineStalled && Math.abs(forwardSpeed) > 1.4
        ? rpmFrac * spec.engineTorque * 0.24 * (totalRatio / spec.wheelRadius) * (v.gear === -1 ? -0.5 : 1)
        : 0;

    // Aerodynamic drag + rear-biased downforce + mild airborne pitch/yaw damping
    const speedSq = v.vel.lengthSq();
    if (speedSq > 0.01) {
      const spd = Math.sqrt(speedSq);
      const drag = spec.dragCoeff * 1.08 * speedSq;
      const df = -drag / spd;
      const aeroDown = spec.downforce * speedSq * 0.11;
      v.lattice.applyDistributedForce(v.vel.x * df, v.vel.y * df - aeroDown * 0.45, v.vel.z * df);
      if (aeroDown > 5 && _up.y > 0.35) {
        // Plant rear wing/axle slightly harder at high speed for planted straight-line stability
        const rearDown = aeroDown * 0.55;
        v.lattice.applyForceToWheelCluster(2, 0, -rearDown * 0.5, 0);
        v.lattice.applyForceToWheelCluster(3, 0, -rearDown * 0.5, 0);
      }
    }

    let groundedCount = 0;
    let maxSlip = 0;
    let totalFLong = 0;
    let totalFLat = 0;
    const staticWheelLoad = (spec.mass * 9.81) * 0.25;
    const hasAbs = Boolean(spec.isHypercar || spec.isWagon || spec.isSuv || spec.isVan || spec.isTruck);

    // FIXED ANTI-ROLL BARS: compressed side pushes UP harder to fight body roll!
    const maxArbForce = spec.mass * 4.8;
    const fRoll = THREE.MathUtils.clamp(
      (v.wheelCompression[0] - v.wheelCompression[1]) * spec.antiRollStiffness,
      -maxArbForce,
      maxArbForce,
    );
    const rRoll = THREE.MathUtils.clamp(
      (v.wheelCompression[2] - v.wheelCompression[3]) * spec.antiRollStiffness,
      -maxArbForce,
      maxArbForce,
    );
    const rollOffsets = [fRoll, -fRoll, rRoll, -rRoll];

    _qInv.copy(v.quat).invert();

    // Torque split tuned per drivetrain
    const frontShare =
      spec.driveType === 'RWD'
        ? 0
        : spec.isHypercar
          ? 0.175
          : spec.isWagon
            ? 0.225
            : 0.25;
    const rearShare = spec.driveType === 'RWD' ? 0.5 : 0.5 - frontShare;

    for (let i = 0; i < 4; i++) {
      if (v.lattice.wheelsDetached[i]) {
        v.wheelGrounded[i] = false;
        v.wheelCompression[i] = 0;
        v.wheelCompVel[i] = 0;
        v.wheelAngVel[i] = 0;
        v.wheelLocalForce[i] = [0, 0, 0];
        continue;
      }

      v.lattice.getWheelMountWorldState(i, _v3, _v4);
      const mountOffsetY = spec.bodyClearance + 0.16 - v.lattice.wheelClusters[i].restMountY;
      _v3.addScaledVector(_up, mountOffsetY);

      const ground = this.world.sampleGround(_v3.x, _v3.z, _v3.y, _wheelGround);
      const maxRay = spec.restLength + spec.wheelRadius;
      const distToGround = _v3.y - ground.height;
      const isFront = i < 2;
      const isDriven = spec.driveType === 'AWD' || spec.driveType === '4WD' || (spec.driveType === 'RWD' && !isFront);
      const drivenShare = isFront ? frontShare : rearShare;
      const bendAbs = Math.abs(v.lattice.wheelBend[i]);

      if (distToGround < maxRay && _up.y > 0.36) {
        v.wheelGrounded[i] = true;
        groundedCount++;
        const rawComp = THREE.MathUtils.clamp(maxRay - distToGround, 0, spec.restLength * 1.15);
        // Exact kinematic compression velocity (eliminates finite-difference jitter on curbs & ramps!)
        const kinCompVel = -(_v4.x * ground.nx + _v4.y * ground.ny + _v4.z * ground.nz);
        v.wheelCompression[i] = rawComp;
        v.wheelCompVel[i] = THREE.MathUtils.damp(v.wheelCompVel[i], THREE.MathUtils.clamp(kinCompVel, -18, 18), 32, dt);

        const damp = v.wheelCompVel[i] > 0 ? spec.dampingCompression : spec.dampingRebound;
        let springF = rawComp * spec.springStiffness + v.wheelCompVel[i] * damp + rollOffsets[i];
        // Smooth quadratic progressive bump-stop above 78% travel
        if (rawComp > spec.restLength * 0.78) {
          const bump = (rawComp - spec.restLength * 0.78) / Math.max(0.05, spec.restLength * 0.37);
          springF += bump * bump * spec.springStiffness * spec.restLength * 2.1;
        }
        springF = Math.max(0, Math.min(spec.mass * 16, springF));

        const sfx = ground.nx * springF;
        const sfy = ground.ny * springF;
        const sfz = ground.nz * springF;

        const wSteer = v.wheelVisualSteer[i];
        const cosS = Math.cos(wSteer);
        const sinS = Math.sin(wSteer);
        let wfX = _forward.x * cosS + _right.x * sinS;
        let wfY = _forward.y * cosS + _right.y * sinS;
        let wfZ = _forward.z * cosS + _right.z * sinS;
        const dotN = wfX * ground.nx + wfY * ground.ny + wfZ * ground.nz;
        wfX -= ground.nx * dotN;
        wfY -= ground.ny * dotN;
        wfZ -= ground.nz * dotN;
        const wfLen = Math.hypot(wfX, wfY, wfZ) || 1;
        wfX /= wfLen;
        wfY /= wfLen;
        wfZ /= wfLen;

        const wlX = ground.ny * wfZ - ground.nz * wfY;
        const wlY = ground.nz * wfX - ground.nx * wfZ;
        const wlZ = ground.nx * wfY - ground.ny * wfX;

        const vLong = _v4.x * wfX + _v4.y * wfY + _v4.z * wfZ;
        const vLat = _v4.x * wlX + _v4.y * wlY + _v4.z * wlZ;

        let fLong = isDriven ? driveForceTotal * drivenShare : 0;
        if (isDriven && engineBrakeTotal !== 0 && Math.abs(vLong) > 0.8) {
          fLong -= Math.sign(vLong) * Math.abs(engineBrakeTotal) * drivenShare;
        }

        const isHandbrake =
          isActive && this.input.handbrake && !isFront && !(this.noBrakesMode && this.world.mapId === 'mountain');
        const absPulse = hasAbs && effBrake > 0.5 && Math.abs(vLong) > 4.5 ? 0.9 + 0.08 * Math.sin(performance.now() * 0.045 + i) : 1.0;
        const bForce = isHandbrake
          ? spec.handbrakeForce
          : effBrake * spec.brakeForce * (isFront ? 0.32 : 0.18) * absPulse;
        const isLocked = isHandbrake || (!hasAbs && effBrake > 0.88 && Math.abs(vLong) > 3.5);

        if (Math.abs(vLong) > 0.12) {
          fLong -= Math.sign(vLong) * Math.min(bForce, Math.abs(vLong) * spec.mass * 2.8);
        } else if (effBrake > 0 || isHandbrake) {
          // Firm static hold at standstill so cars stay rock-steady on slopes & parking spots
          fLong -= vLong * spec.mass * 4.2;
        }

        // Load-proportional rolling resistance + bent-wheel bearing drag
        const crr = ground.onAsphalt ? 0.014 : 0.048;
        const rollDrag = springF * crr + bendAbs * springF * 0.045;
        if (Math.abs(vLong) > 0.05) {
          fLong -= Math.sign(vLong) * Math.min(rollDrag, Math.abs(vLong) * spec.mass * 1.6);
        }

        // Realistic tire load sensitivity (heavy spikes don't yield infinite grip)
        const effLoad = Math.min(springF, staticWheelLoad * 2.6);
        const loadSens = Math.pow(Math.max(0.28, effLoad / Math.max(100, staticWheelLoad)), -0.08);
        const surfaceMu = ground.onAsphalt ? 1.02 : 0.66;
        const lockMu = isHandbrake ? 0.54 : isLocked ? 0.78 : 1.0;
        const mu = spec.lateralGrip * surfaceMu * lockMu * loadSens;
        const maxGripForce = springF * mu;

        const fLongClamped = THREE.MathUtils.clamp(fLong, -maxGripForce * 0.96, maxGripForce * 0.96);
        const longRatio = maxGripForce > 1 ? fLongClamped / maxGripForce : 0;
        const remainingGrip = maxGripForce * Math.sqrt(Math.max(0.06, 1.0 - longRatio * longRatio * 0.78));

        // Sharper Pacejka lateral curve: crisp turn-in peak (~8-10 deg) & progressive drift slide
        let fLat = 0;
        if (Math.abs(vLong) < 0.85) {
          fLat = THREE.MathUtils.clamp(-vLat * spec.mass * 1.8, -remainingGrip, remainingGrip);
        } else {
          const slipAngle = Math.atan2(vLat, Math.abs(vLong));
          const stiffnessB = (isFront ? 10.6 : 10.0) * (ground.onAsphalt ? 1.0 : 0.68);
          fLat = -pacejkaLateral(slipAngle, stiffnessB, 1.56, remainingGrip);
        }

        // Mild high-frequency wobble from bent axles
        if (bendAbs > 0.08 && Math.abs(vLong) > 2.0) {
          fLat += Math.sin(v.wheelSpin[i] * 2) * bendAbs * springF * 0.08;
        }

        totalFLong += wfX * fLongClamped * _forward.x + wfY * fLongClamped * _forward.y + wfZ * fLongClamped * _forward.z;
        totalFLat += wlX * fLat * _right.x + wlY * fLat * _right.y + wlZ * fLat * _right.z;

        const tfx = wfX * fLongClamped + wlX * fLat;
        const tfy = wfY * fLongClamped + wlY * fLat;
        const tfz = wfZ * fLongClamped + wlZ * fLat;

        v.lattice.applyForceToWheelCluster(i, sfx + tfx, sfy + tfy, sfz + tfz);

        const lf = _localNorm.set(tfx, tfy, tfz).applyQuaternion(_qInv);
        v.wheelLocalForce[i] = [lf.x, lf.y, lf.z];

        // Realistic wheel angular velocity (burnouts, wheelspin & lockups)
        const groundAngVel = vLong / spec.wheelRadius;
        const driveSign = v.gear === -1 ? -1 : 1;
        const driveExcess = fLong * driveSign - maxGripForce * 0.9;
        if (isHandbrake || (isLocked && effBrake > 0.88)) {
          v.wheelAngVel[i] = THREE.MathUtils.damp(v.wheelAngVel[i], 0, 22, dt);
        } else if (isDriven && driveExcess > 0 && Math.abs(effThrottle) > 0.25) {
          const spinExcess = driveExcess / Math.max(400, staticWheelLoad * 0.6);
          const targetAngVel = groundAngVel + driveSign * Math.min(24, spinExcess * 16);
          v.wheelAngVel[i] = THREE.MathUtils.damp(v.wheelAngVel[i], targetAngVel, 14, dt);
        } else {
          v.wheelAngVel[i] = THREE.MathUtils.damp(v.wheelAngVel[i], groundAngVel, 24, dt);
        }
        v.wheelSpin[i] += v.wheelAngVel[i] * dt;

        const longSlip = Math.abs(v.wheelAngVel[i] * spec.wheelRadius - vLong);
        const slipMag =
          (Math.abs(vLat) > 1.8 ? (Math.abs(vLat) - 1.8) / 7.5 : 0) +
          (longSlip > 2.6 ? (longSlip - 2.6) / 10.0 : 0) +
          (isHandbrake && Math.abs(vLong) > 2.2 ? 0.85 : 0);
        if (slipMag > maxSlip) maxSlip = slipMag;
        const trackKey = `v${v.trackId}_w${i}`;
        if (slipMag > 0.28 && ground.onAsphalt) {
          this.effects.recordSkidPoint(
            trackKey,
            _v3.x,
            ground.height,
            _v3.z,
            ground.nx,
            ground.ny,
            ground.nz,
            spec.wheelWidth,
            slipMag,
          );
        } else {
          this.effects.endSkidTrack(trackKey);
        }
      } else {
        this.effects.endSkidTrack(`v${v.trackId}_w${i}`);
        v.wheelGrounded[i] = false;
        v.wheelCompression[i] = THREE.MathUtils.damp(v.wheelCompression[i], 0, 12, dt);
        v.wheelCompVel[i] = 0;
        v.wheelLocalForce[i] = [0, 0, 0];
        if (isDriven && effThrottle > 0.1) {
          const freeTarget = ((effThrottle * spec.redlineRpm * 0.65) / 60) * Math.PI * 2 / totalRatio * (v.gear === -1 ? -1 : 1);
          v.wheelAngVel[i] = THREE.MathUtils.damp(v.wheelAngVel[i], freeTarget, 5.5, dt);
        } else {
          v.wheelAngVel[i] = THREE.MathUtils.damp(v.wheelAngVel[i], 0, 1.4, dt);
        }
        v.wheelSpin[i] += v.wheelAngVel[i] * dt;
      }
    }

    // Real dynamic weight transfer couple (nose dive on braking, rear squat on launch, roll in corners)
    // Net vertical force is strictly zero so no energy is injected!
    if (groundedCount >= 2 && _up.y > 0.45) {
      const groundScale = groundedCount * 0.25;
      const cgHeight =
        spec.wheelRadius +
        spec.restLength * 0.45 +
        (spec.isSuv || spec.isTruck ? 0.26 : spec.isVan ? 0.22 : spec.isPickup ? 0.15 : spec.isHypercar ? -0.04 : 0.05);
      const pitchCouple =
        THREE.MathUtils.clamp(
          (totalFLong * Math.max(0.25, cgHeight)) / Math.max(1.2, spec.wheelBaseHalf * 2),
          -spec.mass * 2.8,
          spec.mass * 2.8,
        ) * groundScale;
      const rollCouple =
        THREE.MathUtils.clamp(
          (totalFLat * Math.max(0.25, cgHeight)) / Math.max(1.0, spec.trackHalf * 2),
          -spec.mass * 2.4,
          spec.mass * 2.4,
        ) * groundScale;
      const fCouple = pitchCouple * 0.5;
      const rCouple = -pitchCouple * 0.5;
      const lCouple = rollCouple * 0.5;
      const rtCouple = -rollCouple * 0.5;
      v.lattice.applyForceToWheelCluster(0, 0, fCouple + lCouple, 0);
      v.lattice.applyForceToWheelCluster(1, 0, fCouple + rtCouple, 0);
      v.lattice.applyForceToWheelCluster(2, 0, rCouple + lCouple, 0);
      v.lattice.applyForceToWheelCluster(3, 0, rCouple + rtCouple, 0);
    }

    if (v.skidTimer > 0) v.skidTimer -= dt;

    v.airborne = groundedCount === 0;
    v.lastMaxSlip = maxSlip;
    v.lastRpmFrac = rpmFrac;
    v.lastEffThrottle = effThrottle;

    this.applyGrabToLattice(v.lattice, v.spec.mass, vi, false);

    if (v.trailer) {
      v.trailer.lattice.clearForces();
      this.applyGrabToLattice(v.trailer.lattice, v.trailer.mass, vi, true);
      this.stepTrailerPreConstraint(v, effBrake > 0 || (isActive && this.input.handbrake), dt);
    }

    const iters = isActive ? 6 : 5;
    const stats = v.lattice.stepXPBD(
      dt,
      iters,
      (x, y, z, r) => this.world.collidePoint(x, y, z, r),
      this.world.solidCylinders,
      this.world.solidBoxes,
      this.carObstacles.length > 0 ? this.carObstacles : undefined,
      vi,
    );

    v.lattice.extractRigidFrame();
    v.pos.copy(v.lattice.framePos);
    v.quat.copy(v.lattice.frameQuat);
    v.vel.copy(v.lattice.frameVel);
    v.angVel.copy(v.lattice.frameAngVel);

    if (v.trailer) {
      this.stepTrailerPostProject(v, vi, isActive, iters, dt);
    }

    // Aerodynamic wind tear-off if a badly popped hood catches high-speed airflow (> 172 km/h)
    if (v.lattice.hoodPop > 0.72 && !v.lattice.hoodDetached && forwardSpeed > 48) {
      v.lattice.hoodDetached = true;
      v.lattice.visualDirty = true;
    }

    if (v.lattice.bumperDetachFront && !v.spawnedFrontBumper) {
      v.spawnedFrontBumper = true;
      this.spawnDetachedGroup(
        v,
        v.carMesh.frontBumperGroup,
        new THREE.Vector3((Math.random() - 0.5) * 4.2, 2.6 + Math.random() * 2.2, 1.5 + Math.random() * 2.0),
        new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8),
      );
    }
    if (v.lattice.bumperDetachRear && !v.spawnedRearBumper) {
      v.spawnedRearBumper = true;
      this.spawnDetachedGroup(
        v,
        v.carMesh.rearBumperGroup,
        new THREE.Vector3((Math.random() - 0.5) * 4.2, 2.5 + Math.random() * 2.2, -(1.5 + Math.random() * 2.0)),
        new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8),
      );
    }
    if (v.lattice.hoodDetached && !v.spawnedHood) {
      v.spawnedHood = true;
      this.spawnDetachedGroup(
        v,
        v.carMesh.hoodGroup,
        new THREE.Vector3((Math.random() - 0.5) * 3.4, 5.2 + Math.random() * 3.0, -2.0 - Math.random() * 2.5),
        new THREE.Vector3(-(5.5 + Math.random() * 5.0), (Math.random() - 0.5) * 5.5, (Math.random() - 0.5) * 5.5),
      );
    }
    for (let d = 0; d < v.carMesh.doorGroups.length; d++) {
      if (v.lattice.doorsDetached[d] && !v.spawnedDoors[d]) {
        v.spawnedDoors[d] = true;
        const outSign = d % 2 === 0 ? 1 : -1;
        this.spawnDetachedGroup(
          v,
          v.carMesh.doorGroups[d],
          new THREE.Vector3(outSign * (3.6 + Math.random() * 2.6), 2.2 + Math.random() * 2.0, (Math.random() - 0.5) * 2.5),
          new THREE.Vector3((Math.random() - 0.5) * 6, outSign * (4.0 + Math.random() * 4.0), (Math.random() - 0.5) * 6),
        );
      }
    }
    for (let w = 0; w < 4; w++) {
      if (v.lattice.wheelsDetached[w] && !v.spawnedWheels[w]) {
        v.spawnedWheels[w] = true;
        this.effects.endSkidTrack(`v${v.trackId}_w${w}`);
        this.spawnFlyingWheel(v, w);
      }
    }

    const hardImpact =
      stats.newYieldWork > 0.015 ||
      stats.brokenThisStep > 0 ||
      (stats.isRigidWallHit && stats.maxImpactSpeed > 3.0) ||
      stats.maxImpactSpeed > 5.0;
    if (hardImpact) {
      const intensity = Math.min(1, Math.max(stats.maxImpactSpeed / 20, stats.newYieldWork * 2.2));
      const isTrailerHit = stats.hitCarIndex >= REMOTE_OBSTACLE_BASE + 500;
      const trailerOwnerIdx = isTrailerHit ? stats.hitCarIndex - (REMOTE_OBSTACLE_BASE + 500) : -1;
      const isRemoteHit = !isTrailerHit && stats.hitCarIndex >= REMOTE_OBSTACLE_BASE;
      const remoteIdx = isRemoteHit ? stats.hitCarIndex - REMOTE_OBSTACLE_BASE : -1;
      const remoteId = isRemoteHit ? this.remoteObstacleIds[remoteIdx] : undefined;
      const remotePlayer = remoteId ? this.remotePlayers.get(remoteId) : undefined;

      if (
        isActive ||
        stats.hitCarIndex === this.activeVehicleIdx ||
        trailerOwnerIdx === this.activeVehicleIdx
      ) {
        this.camShake = Math.min(1, this.camShake + intensity * 0.72);
      }
      const paintId = remotePlayer
        ? remotePlayer.paintId
        : stats.hitCarIndex >= 0 && stats.hitCarIndex < this.vehicles.length
          ? this.vehicles[stats.hitCarIndex].paintId
          : v.paintId;
      const paint = PAINT_FINISHES.find((p) => p.id === paintId) ?? PAINT_FINISHES[0];
      this.effects.spawnImpactBurst(
        stats.impactX,
        stats.impactY,
        stats.impactZ,
        stats.impactNx,
        stats.impactNy,
        stats.impactNz,
        intensity,
        isTrailerHit ? 0xe6ebf2 : paint.hex,
      );

      // Forward physical crash impulse to the remote player so their car crumples identically!
      if (isActive && remotePlayer && stats.maxImpactSpeed > 2.2) {
        const nowImp = performance.now();
        if (nowImp - remotePlayer.lastImpactSentAt > 65) {
          remotePlayer.lastImpactSentAt = nowImp;
          this.mpHooks?.onRemoteImpact?.({
            targetId: remotePlayer.id,
            fromMass: v.spec.mass,
            cx: stats.impactX,
            cy: stats.impactY,
            cz: stats.impactZ,
            nx: -stats.impactNx,
            ny: -stats.impactNy,
            nz: -stats.impactNz,
            speed: stats.maxImpactSpeed,
          });
        }
      }

      const now = performance.now();
      if (now - this.lastImpactSoundAt > 95) {
        this.lastImpactSoundAt = now;
        this.audio.playImpact(intensity, stats.isRigidWallHit);
      }
    }

    this.resolvePropCollisions(v, isActive, dt);

    const accelWorld = _v1.subVectors(v.vel, v.prevVel).divideScalar(Math.max(0.0001, dt));
    const accel = accelWorld.length();
    const curG = accel / 9.81;
    v.gForce = THREE.MathUtils.damp(v.gForce, curG, 10, dt);
    if (curG > v.peakImpactG && curG > 2.2) {
      v.peakImpactG = Math.min(99, curG);
    } else {
      v.peakImpactG = Math.max(0, v.peakImpactG - dt * 1.4);
    }

    // Real-time relaxed/floppy spring-damper inertia + gravity sag + post-crash slump for seated dummies!
    if (v.occupants.length > 0) {
      _qInv.copy(v.quat).invert();
      // Local acceleration felt by car -> inertial force pushes dummy opposite (-localAccel)
      const localAx = THREE.MathUtils.clamp(accelWorld.dot(_v3.set(1, 0, 0).applyQuaternion(v.quat)), -260, 260);
      const localAy = THREE.MathUtils.clamp(accelWorld.dot(_v3.set(0, 1, 0).applyQuaternion(v.quat)), -260, 260);
      const localAz = THREE.MathUtils.clamp(accelWorld.dot(_v3.set(0, 0, 1).applyQuaternion(v.quat)), -260, 260);
      // Gravity in vehicle local frame so upside-down/rolling cars make dummies hang/sag downward!
      _v2.set(0, -9.81, 0).applyQuaternion(_qInv);
      const gx = _v2.x;
      const gy = _v2.y;
      const gz = _v2.z;
      const effFx = -localAx + gx;
      const effFy = -localAy + gy;
      const effFz = -localAz + gz;

      const sDt = Math.min(dt, 0.033);
      for (const occ of v.occupants) {
        // Heavy impacts permanently loosen muscles & slump dummy forward/sideways until repaired!
        if (curG > 7.5) {
          const hit = Math.min(1, (curG - 7.5) / 14);
          occ.koFactor = Math.min(1, occ.koFactor + hit * 0.65);
          occ.slumpX = THREE.MathUtils.clamp(occ.slumpX + (effFz >= 0 ? 0.28 : -0.14) * hit + 0.14 * hit, -0.25, 0.62);
          occ.slumpZ = THREE.MathUtils.clamp(occ.slumpZ - Math.sign(effFx || (occ.seatIdx % 2 === 0 ? 1 : -1)) * 0.18 * hit, -0.45, 0.45);
          // Instant velocity whip kick on sudden impacts
          occ.torsoVx += effFz * 0.045;
          occ.torsoVz -= effFx * 0.042;
          occ.headVx += effFz * 0.075;
          occ.headVz -= effFx * 0.068;
          occ.lArmVx += (effFz * 0.08 + effFy * 0.03);
          occ.rArmVx += (effFz * 0.08 + effFy * 0.03);
          occ.lArmVz -= effFx * 0.065;
          occ.rArmVz -= effFx * 0.065;
          occ.legVx += effFz * 0.03;
        }

        // Relaxed invisible spring-damper constants so the seated dummy feels loose & organic even at spawn!
        const limp = 1 - occ.koFactor * 0.62;
        const kTorso = 14 * limp;
        const dTorso = 2.9 * (0.72 + limp * 0.28);
        const kHead = 9.5 * limp;
        const dHead = 1.95 * (0.7 + limp * 0.3);
        const kArm = 6.2 * limp;
        const dArm = 1.45 * (0.72 + limp * 0.28);

        // Continuous torque from car braking/accel/cornering/bumps + gravity tilt
        const torqTx = effFz * 0.48 - (gy < -2 ? 0 : (Math.abs(effFy) * 0.14));
        const torqTz = -effFx * 0.44;
        occ.torsoVx += (torqTx + (occ.slumpX - occ.torsoX) * kTorso - occ.torsoVx * dTorso) * sDt;
        occ.torsoVz += (torqTz + (occ.slumpZ - occ.torsoZ) * kTorso - occ.torsoVz * dTorso) * sDt;
        occ.torsoX = THREE.MathUtils.clamp(occ.torsoX + occ.torsoVx * sDt, -0.44, 1.08);
        occ.torsoZ = THREE.MathUtils.clamp(occ.torsoZ + occ.torsoVz * sDt, -0.68, 0.68);

        // Extra whiplash on head driven by acceleration + torso angular snap
        const hRestX = occ.slumpX * 0.65;
        const hRestZ = occ.slumpZ * 0.55;
        occ.headVx += (effFz * 0.62 - occ.torsoVx * 0.25 + (hRestX - occ.headX) * kHead - occ.headVx * dHead) * sDt;
        occ.headVz += (-effFx * 0.56 - occ.torsoVz * 0.25 + (hRestZ - occ.headZ) * kHead - occ.headVz * dHead) * sDt;
        occ.headX = THREE.MathUtils.clamp(occ.headX + occ.headVx * sDt, -0.82, 0.96);
        occ.headZ = THREE.MathUtils.clamp(occ.headZ + occ.headVz * sDt, -0.78, 0.78);

        // Loose flailing arms reacting strongly to vertical bumps, braking, and side hits
        const aRestX = 0.22 + occ.koFactor * 0.45 + (effFy < -14 ? -0.35 : 0);
        occ.lArmVx += (effFz * 0.55 - effFy * 0.12 + (aRestX - occ.lArmX) * kArm - occ.lArmVx * dArm) * sDt;
        occ.lArmVz += (-effFx * 0.52 + (0.08 - occ.lArmZ) * kArm - occ.lArmVz * dArm) * sDt;
        occ.rArmVx += (effFz * 0.52 - effFy * 0.14 + (aRestX + 0.05 - occ.rArmX) * kArm - occ.rArmVx * dArm) * sDt;
        occ.rArmVz += (-effFx * 0.52 + (-0.08 - occ.rArmZ) * kArm - occ.rArmVz * dArm) * sDt;
        occ.lArmX = THREE.MathUtils.clamp(occ.lArmX + occ.lArmVx * sDt, -0.95, 1.15);
        occ.lArmZ = THREE.MathUtils.clamp(occ.lArmZ + occ.lArmVz * sDt, -0.65, 0.85);
        occ.rArmX = THREE.MathUtils.clamp(occ.rArmX + occ.rArmVx * sDt, -0.95, 1.15);
        occ.rArmZ = THREE.MathUtils.clamp(occ.rArmZ + occ.rArmVz * sDt, -0.85, 0.65);

        // Subtle knee/shin sway on hard braking/bumps
        occ.legVx += (effFz * 0.18 + (0 - occ.legX) * 28 - occ.legVx * 5) * sDt;
        occ.legX = THREE.MathUtils.clamp(occ.legX + occ.legVx * sDt, -0.22, 0.34);

        occ.rig.torsoPivot.rotation.set(occ.torsoX, 0, occ.torsoZ);
        occ.rig.headPivot.rotation.set(occ.headX, 0, occ.headZ);
        occ.rig.lArmPivot.rotation.set(occ.lArmX, 0, occ.lArmZ);
        occ.rig.rArmPivot.rotation.set(occ.rArmX, 0, occ.rArmZ);
        occ.rig.lLegPivot.rotation.x = occ.legX;
        occ.rig.rLegPivot.rotation.x = occ.legX * 0.85;
      }
    }

    // Eject seated unbuckled crash-test dummies into live ragdolls on catastrophic impacts (> 38 G)
    if (curG > 38 && v.occupants.length > 0) {
      const occ = v.occupants.pop()!;
      v.carMesh.bodyGroup.remove(occ.mesh);
      const seatWorld = occ.localPos.clone().applyQuaternion(v.quat).add(v.pos);
      const yaw = Math.atan2(
        Math.sin(_euler.setFromQuaternion(v.quat, 'YXZ').y),
        Math.cos(_euler.y),
      );
      const spawned = this.world.spawnProp('dummy', seatWorld.x, seatWorld.y + 0.65, seatWorld.z, yaw);
      if (spawned) {
        spawned.vel.copy(v.prevVel).multiplyScalar(1.05).add(_v2.set(0, 2.8, 0));
        this.world.triggerRagdoll(
          spawned,
          v.prevVel.x * 0.6,
          2.6,
          v.prevVel.z * 0.6,
          seatWorld.y + 0.45,
        );
      }
    }

    if (v.lattice.engineDamage > 0.32) {
      v.smokeTimer -= dt;
      if (v.smokeTimer <= 0) {
        v.smokeTimer = 0.16 - Math.min(0.11, v.lattice.engineDamage * 0.1);
        const isRearEng = Boolean(spec.isHypercar || (spec.isCoupe && !spec.isMuscle));
        const smokeZ = isRearEng ? -spec.length * (spec.isHypercar ? 0.24 : 0.36) : spec.length * 0.36;
        const smokeY = (isRearEng ? spec.trunkHeight : spec.hoodHeight) + 0.1;
        _v1
          .set((Math.random() - 0.5) * 0.5, smokeY, smokeZ)
          .applyQuaternion(v.quat)
          .add(v.pos);
        this.effects.spawnSmoke(_v1.x, _v1.y, _v1.z, v.lattice.engineDamage > 0.72);
      }
      if (v.lattice.engineDamage > 0.92) {
        v.engineStalled = true;
      }
    }

    // 1. Windshield glass shatter burst whenever crack level spikes sharply
    if (v.lattice.windshieldCrack > v.lastWindshieldCrack + 0.14) {
      const jump = v.lattice.windshieldCrack - v.lastWindshieldCrack;
      v.lastWindshieldCrack = v.lattice.windshieldCrack;
      _v1
        .set(0, (spec.hoodHeight + spec.cabinHeight) * 0.52, spec.cabinEndZ - 0.12)
        .applyQuaternion(v.quat)
        .add(v.pos);
      this.effects.spawnGlassBurst(_v1.x, _v1.y, _v1.z, v.vel.x, v.vel.y, v.vel.z, Math.min(1, jump * 2.4));
    } else if (v.lattice.windshieldCrack < v.lastWindshieldCrack) {
      v.lastWindshieldCrack = v.lattice.windshieldCrack;
    }

    // 2. Continuous metal scrape sparks when sliding upside-down/on side or driving on a bare detached rim
    const spd = v.vel.length();
    v.scrapeSparkTimer -= dt;
    if (spd > 2.4 && v.scrapeSparkTimer <= 0) {
      let sparked = false;
      if (_up.y < 0.45) {
        const gy = this.world.sampleGroundHeight(v.pos.x, v.pos.z, v.pos.y + 1.0);
        if (v.pos.y < gy + spec.cabinHeight + 0.32) {
          _v1
            .set((Math.random() - 0.5) * spec.width * 0.65, spec.cabinHeight * 0.9, (Math.random() - 0.5) * spec.length * 0.45)
            .applyQuaternion(v.quat)
            .add(v.pos);
          this.effects.spawnScrapeSpark(_v1.x, Math.max(gy + 0.06, _v1.y), _v1.z, v.vel.x, v.vel.y, v.vel.z);
          sparked = true;
        }
      }
      for (let w = 0; w < 4; w++) {
        if (!v.lattice.wheelsDetached[w]) continue;
        const isLeft = w % 2 === 0;
        const lx = isLeft ? spec.trackHalf : -spec.trackHalf;
        const lz = w < 2 ? spec.wheelBaseHalf : -spec.wheelBaseHalf;
        const wOff = v.lattice.wheelOffset[w];
        _v1.set(lx + wOff.x, spec.bodyClearance + 0.05 + wOff.y, lz + wOff.z).applyQuaternion(v.quat).add(v.pos);
        const gy = this.world.sampleGroundHeight(_v1.x, _v1.z, _v1.y + 0.5);
        if (_v1.y < gy + 0.36) {
          this.effects.spawnScrapeSpark(_v1.x, gy + 0.05, _v1.z, v.vel.x, v.vel.y, v.vel.z);
          sparked = true;
        }
      }
      if (sparked) {
        v.scrapeSparkTimer = Math.max(0.016, 0.055 - spd * 0.0018);
      }
    }

    // 3. Exhaust Nitro jet flames & sporty upshift backfire pops
    const isNitro = isActive && this.input.boost && !v.engineStalled;
    const isUpshiftPop =
      v.gear > v.prevGear &&
      v.gear >= 2 &&
      v.rpm > spec.maxRpm * 0.62 &&
      (spec.isHypercar || spec.isCoupe || spec.isMuscle || v.lattice.engineDamage > 0.25);
    v.prevGear = v.gear;
    v.flameTimer -= dt;
    if ((isNitro && v.flameTimer <= 0) || isUpshiftPop) {
      v.flameTimer = isNitro ? 0.045 : 0.14;
      _v2.set(0, 0, -1).applyQuaternion(v.quat).normalize();
      const dual = spec.isHypercar || spec.isCoupe || spec.isMuscle || spec.isTruck;
      const offsets = dual ? [-0.36, 0.36] : [0.34];
      for (const ox of offsets) {
        _v1
          .set(ox, spec.bodyClearance + 0.12, -spec.length * 0.51)
          .applyQuaternion(v.quat)
          .add(v.pos);
        this.effects.spawnExhaustFlame(_v1.x, _v1.y, _v1.z, _v2.x, _v2.y, _v2.z, isNitro);
      }
    }

    // 4. Glowing hot brake rotors under hard high-speed braking (with natural airflow cooling)
    const hardBrake = isActive && (this.input.brake || this.input.handbrake) && spd > 5.5 && v.gear >= 1;
    if (hardBrake) {
      v.rotorHeat = Math.min(1, v.rotorHeat + dt * (0.28 + Math.min(0.45, spd * 0.014)));
    } else {
      v.rotorHeat = Math.max(0, v.rotorHeat - dt * (0.09 + Math.min(0.14, spd * 0.004)));
    }
  }

  /**
   * Snapshot every local & remote vehicle's pre-step pose, velocity, and stepped hull dimensions
   * so XPBD car-vs-car collisions are 100% symmetric regardless of update order.
   */
  private snapshotCarObstacles(): void {
    const nLocal = this.vehicles.length;
    const nRemote = this.remotePlayers.size;
    const hasTrailers = this.vehicles.some((veh) => Boolean(veh.trailer));
    if (nLocal <= 1 && nRemote === 0 && !hasTrailers) {
      this.carObstacles.length = 0;
      this.remoteObstacleIds.length = 0;
      return;
    }

    let count = 0;
    for (let i = 0; i < nLocal; i++) {
      const v = this.vehicles[i];
      const lat = v.lattice;
      const fp = lat.framePos;
      const fq = lat.frameQuat;
      const fv = lat.frameVel;
      const fa = lat.frameAngVel;
      const spec = v.spec;
      let ob = this.carObstacles[count];
      if (!ob) {
        ob = {
          index: i,
          px: 0, py: 0, pz: 0,
          qx: 0, qy: 0, qz: 0, qw: 1,
          iqx: 0, iqy: 0, iqz: 0, iqw: 1,
          vx: 0, vy: 0, vz: 0,
          avx: 0, avy: 0, avz: 0,
          mass: spec.mass,
          hw: spec.width * 0.5,
          hl: spec.length * 0.5,
          botY: -0.26,
          hoodHeight: spec.hoodHeight,
          trunkHeight: spec.trunkHeight,
          cabinHeight: spec.cabinHeight,
          cabinStartZ: spec.cabinStartZ,
          cabinEndZ: spec.cabinEndZ,
        };
        this.carObstacles[count] = ob;
      }
      ob.index = i;
      ob.px = fp.x; ob.py = fp.y; ob.pz = fp.z;
      ob.qx = fq.x; ob.qy = fq.y; ob.qz = fq.z; ob.qw = fq.w;
      ob.iqx = -fq.x; ob.iqy = -fq.y; ob.iqz = -fq.z; ob.iqw = fq.w;
      ob.vx = fv.x; ob.vy = fv.y; ob.vz = fv.z;
      ob.avx = fa.x; ob.avy = fa.y; ob.avz = fa.z;
      ob.mass = spec.mass;
      ob.hw = spec.width * 0.5;
      ob.hl = spec.length * 0.5;
      ob.botY = spec.isCoupe || spec.isHypercar ? -0.28 : -0.24;
      ob.hoodHeight = spec.hoodHeight;
      ob.trunkHeight = spec.trunkHeight;
      ob.cabinHeight = spec.cabinHeight;
      ob.cabinStartZ = spec.cabinStartZ;
      ob.cabinEndZ = spec.cabinEndZ;
      count++;

      // Register articulated trailer as a live physical obstacle for other cars!
      if (v.trailer) {
        const tr = v.trailer;
        let tob = this.carObstacles[count];
        if (!tob) {
          tob = {
            index: REMOTE_OBSTACLE_BASE + 500 + i,
            px: 0, py: 0, pz: 0,
            qx: 0, qy: 0, qz: 0, qw: 1,
            iqx: 0, iqy: 0, iqz: 0, iqw: 1,
            vx: 0, vy: 0, vz: 0,
            avx: 0, avy: 0, avz: 0,
            mass: tr.mass,
            hw: TRAILER_WIDTH * 0.5,
            hl: TRAILER_LENGTH * 0.5,
            botY: TRAILER_BOX_BOTTOM_Y,
            hoodHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
            trunkHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
            cabinHeight: TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT,
            cabinStartZ: -TRAILER_LENGTH * 0.5,
            cabinEndZ: TRAILER_LENGTH * 0.5,
          };
          this.carObstacles[count] = tob;
        }
        tob.index = REMOTE_OBSTACLE_BASE + 500 + i;
        tob.px = tr.pos.x; tob.py = tr.pos.y; tob.pz = tr.pos.z;
        tob.qx = tr.quat.x; tob.qy = tr.quat.y; tob.qz = tr.quat.z; tob.qw = tr.quat.w;
        tob.iqx = -tr.quat.x; tob.iqy = -tr.quat.y; tob.iqz = -tr.quat.z; tob.iqw = tr.quat.w;
        tob.vx = tr.vel.x; tob.vy = tr.vel.y; tob.vz = tr.vel.z;
        tob.avx = tr.angVel.x; tob.avy = tr.angVel.y; tob.avz = tr.angVel.z;
        tob.mass = tr.mass;
        tob.hw = TRAILER_WIDTH * 0.5;
        tob.hl = TRAILER_LENGTH * 0.5;
        tob.botY = TRAILER_BOX_BOTTOM_Y;
        tob.hoodHeight = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT;
        tob.trunkHeight = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT;
        tob.cabinHeight = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT;
        tob.cabinStartZ = -TRAILER_LENGTH * 0.5;
        tob.cabinEndZ = TRAILER_LENGTH * 0.5;
        count++;
      }
    }

    this.remoteObstacleIds.length = 0;
    let rIdx = 0;
    for (const [id, rp] of this.remotePlayers) {
      if (!rp.hasState) continue;
      const spec = rp.spec;
      let ob = this.carObstacles[count];
      if (!ob) {
        ob = {
          index: REMOTE_OBSTACLE_BASE + rIdx,
          px: 0, py: 0, pz: 0,
          qx: 0, qy: 0, qz: 0, qw: 1,
          iqx: 0, iqy: 0, iqz: 0, iqw: 1,
          vx: 0, vy: 0, vz: 0,
          avx: 0, avy: 0, avz: 0,
          mass: spec.mass,
          hw: spec.width * 0.5,
          hl: spec.length * 0.5,
          botY: -0.26,
          hoodHeight: spec.hoodHeight,
          trunkHeight: spec.trunkHeight,
          cabinHeight: spec.cabinHeight,
          cabinStartZ: spec.cabinStartZ,
          cabinEndZ: spec.cabinEndZ,
        };
        this.carObstacles[count] = ob;
      }
      ob.index = REMOTE_OBSTACLE_BASE + rIdx;
      ob.px = rp.pos.x; ob.py = rp.pos.y; ob.pz = rp.pos.z;
      ob.qx = rp.quat.x; ob.qy = rp.quat.y; ob.qz = rp.quat.z; ob.qw = rp.quat.w;
      ob.iqx = -rp.quat.x; ob.iqy = -rp.quat.y; ob.iqz = -rp.quat.z; ob.iqw = rp.quat.w;
      ob.vx = rp.vel.x; ob.vy = rp.vel.y; ob.vz = rp.vel.z;
      ob.avx = rp.angVel.x; ob.avy = rp.angVel.y; ob.avz = rp.angVel.z;
      ob.mass = spec.mass;
      ob.hw = spec.width * 0.5;
      ob.hl = spec.length * 0.5;
      ob.botY = spec.isCoupe || spec.isHypercar ? -0.28 : -0.24;
      ob.hoodHeight = spec.hoodHeight;
      ob.trunkHeight = spec.trunkHeight;
      ob.cabinHeight = spec.cabinHeight;
      ob.cabinStartZ = spec.cabinStartZ;
      ob.cabinEndZ = spec.cabinEndZ;
      this.remoteObstacleIds.push(id);
      rIdx++;
      count++;
    }
    this.carObstacles.length = count;
  }

  public setMultiplayerHooks(hooks: SimulatorMultiplayerHooks | null): void {
    this.mpHooks = hooks;
  }

  public placeAtSlot(slotIndex: number): void {
    const v = this.active;
    if (!v) return;
    const col = (slotIndex % 5) - 2;
    const row = Math.floor(slotIndex / 5);
    const base = this.getDefaultSpawn();
    const x = base.x + col * 3.8;
    const z = base.z - row * 6.8;
    const { eqY, staticSag } = getEqHeight(v.spec);
    const gy = this.world.sampleGround(x, z).height;
    v.pos.set(x, gy + eqY, z);
    v.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), base.yaw);
    v.vel.set(0, 0, 0);
    v.prevVel.set(0, 0, 0);
    v.angVel.set(0, 0, 0);
    v.wheelCompression = [staticSag, staticSag, staticSag, staticSag];
    v.wheelCompVel = [0, 0, 0, 0];
    v.wheelAngVel = [0, 0, 0, 0];
    v.turboBoost = 0;
    v.homePos.copy(v.pos);
    v.homeQuat.copy(v.quat);
    v.lattice.placeAt(v.pos, v.quat);
    v.carMesh.root.position.copy(v.pos);
    v.carMesh.root.quaternion.copy(v.quat);
    this.placeTrailerBehindTractor(v);
  }

  public getLocalNetState(includeDeform: boolean): NetCarState | null {
    const v = this.active;
    if (!v) return null;
    const dz = v.lattice.getDamageZones();
    return {
      px: Number(v.pos.x.toFixed(3)),
      py: Number(v.pos.y.toFixed(3)),
      pz: Number(v.pos.z.toFixed(3)),
      qx: Number(v.quat.x.toFixed(4)),
      qy: Number(v.quat.y.toFixed(4)),
      qz: Number(v.quat.z.toFixed(4)),
      qw: Number(v.quat.w.toFixed(4)),
      vx: Number(v.vel.x.toFixed(2)),
      vy: Number(v.vel.y.toFixed(2)),
      vz: Number(v.vel.z.toFixed(2)),
      avx: Number(v.angVel.x.toFixed(2)),
      avy: Number(v.angVel.y.toFixed(2)),
      avz: Number(v.angVel.z.toFixed(2)),
      wc: [
        Number(v.wheelCompression[0].toFixed(3)),
        Number(v.wheelCompression[1].toFixed(3)),
        Number(v.wheelCompression[2].toFixed(3)),
        Number(v.wheelCompression[3].toFixed(3)),
      ],
      ws: [
        Number(v.wheelSpin[0].toFixed(2)),
        Number(v.wheelSpin[1].toFixed(2)),
        Number(v.wheelSpin[2].toFixed(2)),
        Number(v.wheelSpin[3].toFixed(2)),
      ],
      wst: [
        Number(v.wheelVisualSteer[0].toFixed(3)),
        Number(v.wheelVisualSteer[1].toFixed(3)),
        Number(v.wheelVisualSteer[2].toFixed(3)),
        Number(v.wheelVisualSteer[3].toFixed(3)),
      ],
      brake: this.input.brake || this.input.handbrake,
      reverse: v.gear === -1,
      damage: Number(dz.zones.overall.toFixed(3)),
      engineDamage: Number(v.lattice.engineDamage.toFixed(3)),
      stalled: v.engineStalled,
      deform: includeDeform ? v.lattice.encodeDeformation() : undefined,
    };
  }

  private createNameTagSprite(name: string, accentCss: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
      const tw = Math.min(260, ctx.measureText(name).width);
      const pw = tw + 46;
      const px = (canvas.width - pw) * 0.5;
      const py = 12;
      const ph = 46;
      ctx.fillStyle = 'rgba(14,17,22,0.78)';
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = accentCss;
      ctx.beginPath();
      ctx.arc(px + 19, py + ph * 0.5, 6.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(name.slice(0, 18), px + 34, py + ph * 0.5 + 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.5, 0.56, 1);
    sprite.renderOrder = 50;
    return sprite;
  }

  private destroyRemotePlayerObject(rp: RemoteSimPlayer): void {
    this.scene.remove(rp.carMesh.root);
    this.scene.remove(rp.carMesh.contactShadow);
    this.scene.remove(rp.nameSprite);
    const smat = rp.nameSprite.material as THREE.SpriteMaterial;
    smat.map?.dispose();
    smat.dispose();
    rp.carMesh.dispose();
    rp.lattice.dispose();
  }

  public upsertRemotePlayer(info: NetPlayerInfo): void {
    const existing = this.remotePlayers.get(info.id);
    if (existing) {
      this.updateRemotePlayerMeta(info.id, info.name, info.vehicleId, info.paintId);
      if (info.state) this.updateRemotePlayerState(info.id, info.state);
      return;
    }
    const spec = VEHICLE_SPECS[info.vehicleId] ?? VEHICLE_SPECS.herbst1934;
    const paint = PAINT_FINISHES.find((p) => p.id === info.paintId) ?? PAINT_FINISHES[0];
    const lattice = new SoftBodyLattice(spec);
    const carMesh = new DeformableVehicleMesh(spec, lattice, this.textures, paint, this.isSoftwareGl);
    const nameSprite = this.createNameTagSprite(info.name, paint.css);

    this.scene.add(carMesh.root);
    this.scene.add(carMesh.contactShadow);
    this.scene.add(nameSprite);

    const { eqY, staticSag } = getEqHeight(spec);
    const col = (info.slotIndex % 5) - 2;
    const row = Math.floor(info.slotIndex / 5);
    const initPos = new THREE.Vector3(col * 3.8, eqY, -24 - row * 6.8);
    const initQuat = new THREE.Quaternion();

    const rp: RemoteSimPlayer = {
      id: info.id,
      name: info.name,
      vehicleId: info.vehicleId,
      paintId: info.paintId,
      spec,
      lattice,
      carMesh,
      nameSprite,
      pos: initPos.clone(),
      quat: initQuat.clone(),
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      targetPos: initPos.clone(),
      targetQuat: initQuat.clone(),
      targetVel: new THREE.Vector3(),
      targetAngVel: new THREE.Vector3(),
      wc: [staticSag, staticSag, staticSag, staticSag],
      ws: [0, 0, 0, 0],
      wst: [0, 0, 0, 0],
      brake: false,
      reverse: false,
      damage: 0,
      engineDamage: 0,
      stalled: false,
      smokeTimer: 0,
      hasState: false,
      lastImpactSentAt: 0,
    };
    rp.carMesh.root.position.copy(initPos);
    rp.nameSprite.position.set(initPos.x, initPos.y + spec.cabinHeight + 0.85, initPos.z);
    this.remotePlayers.set(info.id, rp);
    if (info.state) {
      this.updateRemotePlayerState(info.id, info.state);
    }
  }

  public updateRemotePlayerMeta(id: string, name: string, vehicleId: VehicleId, paintId: string): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    const paint = PAINT_FINISHES.find((p) => p.id === paintId) ?? PAINT_FINISHES[0];

    if (rp.vehicleId !== vehicleId) {
      const savedPos = rp.pos.clone();
      const savedQuat = rp.quat.clone();
      const savedHas = rp.hasState;
      this.destroyRemotePlayerObject(rp);
      this.remotePlayers.delete(id);
      this.upsertRemotePlayer({ id, name, vehicleId, paintId, slotIndex: 0, state: null });
      const rebuilt = this.remotePlayers.get(id);
      if (rebuilt) {
        rebuilt.pos.copy(savedPos);
        rebuilt.targetPos.copy(savedPos);
        rebuilt.quat.copy(savedQuat);
        rebuilt.targetQuat.copy(savedQuat);
        rebuilt.hasState = savedHas;
      }
      return;
    }

    if (rp.paintId !== paintId) {
      rp.paintId = paintId;
      rp.carMesh.setPaint(paint);
    }
    if (rp.name !== name) {
      rp.name = name;
      const oldMat = rp.nameSprite.material as THREE.SpriteMaterial;
      oldMat.map?.dispose();
      oldMat.dispose();
      this.scene.remove(rp.nameSprite);
      rp.nameSprite = this.createNameTagSprite(name, paint.css);
      this.scene.add(rp.nameSprite);
    }
  }

  public updateRemotePlayerState(id: string, state: NetCarState): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    rp.targetPos.set(state.px, state.py, state.pz);
    rp.targetQuat.set(state.qx, state.qy, state.qz, state.qw).normalize();
    rp.targetVel.set(state.vx, state.vy, state.vz);
    rp.targetAngVel.set(state.avx, state.avy, state.avz);
    rp.wc = state.wc;
    rp.ws = state.ws;
    rp.wst = state.wst;
    rp.brake = state.brake;
    rp.reverse = state.reverse;
    rp.damage = state.damage;
    rp.engineDamage = state.engineDamage;
    rp.stalled = state.stalled;

    if (!rp.hasState || rp.pos.distanceToSquared(rp.targetPos) > 100) {
      rp.pos.copy(rp.targetPos);
      rp.quat.copy(rp.targetQuat);
      rp.vel.copy(rp.targetVel);
      rp.angVel.copy(rp.targetAngVel);
      rp.hasState = true;
    }
    if (Array.isArray(state.deform)) {
      rp.lattice.applyRemoteDeformation(state.deform, state.engineDamage);
      rp.carMesh.syncDeformation(rp.lattice, true);
      rp.lattice.visualDirty = false;
    }
  }

  public repairRemotePlayer(id: string): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    rp.lattice.reset();
    rp.carMesh.syncDeformation(rp.lattice, true);
    rp.damage = 0;
    rp.engineDamage = 0;
    rp.stalled = false;
  }

  public removeRemotePlayer(id: string): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    this.destroyRemotePlayerObject(rp);
    this.remotePlayers.delete(id);
  }

  public clearRemotePlayers(): void {
    for (const rp of this.remotePlayers.values()) {
      this.destroyRemotePlayerObject(rp);
    }
    this.remotePlayers.clear();
  }

  public applyRemoteImpact(impact: NetCarImpact): void {
    const v = this.active;
    if (!v) return;
    const share = THREE.MathUtils.clamp(impact.fromMass / (v.spec.mass + impact.fromMass), 0.25, 0.85);
    const dvMag = Math.min(24, impact.speed * share * 1.15);
    v.lattice.applyLocalImpactImpulse(
      impact.cx,
      impact.cy,
      impact.cz,
      1.35,
      impact.nx * dvMag,
      impact.ny * dvMag * 0.4,
      impact.nz * dvMag,
    );
    const intensity = Math.min(1, impact.speed / 20);
    this.camShake = Math.min(1, this.camShake + intensity * 0.72);
    v.peakImpactG = Math.max(v.peakImpactG, impact.speed * 2.0);
    const paint = PAINT_FINISHES.find((p) => p.id === v.paintId) ?? PAINT_FINISHES[0];
    this.effects.spawnImpactBurst(
      impact.cx,
      impact.cy,
      impact.cz,
      impact.nx,
      impact.ny,
      impact.nz,
      intensity,
      paint.hex,
    );
    const now = performance.now();
    if (now - this.lastImpactSoundAt > 95) {
      this.lastImpactSoundAt = now;
      this.audio.playImpact(intensity, true);
    }
  }

  public spawnRemoteProp(
    kind: PropKind,
    mode: PropSpawnMode,
    x: number,
    z: number,
    yaw: number,
    mass: number,
  ): void {
    this.isRemotePropAction = true;
    try {
      this.world.spawnPropFormationAt(kind, mode, x, z, yaw, mass);
      this.emitTelemetry();
    } finally {
      this.isRemotePropAction = false;
    }
  }

  public clearRemoteProps(): void {
    this.isRemotePropAction = true;
    try {
      if (this.grabMode === 'prop' || this.hoverMode === 'prop') {
        this.releaseGrab();
      }
      this.world.clearProps();
      this.emitTelemetry();
    } finally {
      this.isRemotePropAction = false;
    }
  }

  private updateRemotePlayers(dt: number): void {
    const posBlend = 1 - Math.exp(-13 * dt);
    const rotBlend = 1 - Math.exp(-14 * dt);
    const corners: Array<[number, number]> = [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];

    for (const rp of this.remotePlayers.values()) {
      rp.vel.lerp(rp.targetVel, posBlend);
      rp.angVel.lerp(rp.targetAngVel, rotBlend);
      // Light dead-reckoning + exponential snap prevents stuttering between 20Hz packets
      rp.pos.addScaledVector(rp.vel, dt * 0.25);
      rp.pos.lerp(rp.targetPos, posBlend);
      rp.quat.slerp(rp.targetQuat, rotBlend);

      rp.carMesh.root.position.copy(rp.pos);
      rp.carMesh.root.quaternion.copy(rp.quat);
      rp.nameSprite.position.set(rp.pos.x, rp.pos.y + rp.spec.cabinHeight + 0.85, rp.pos.z);

      for (let i = 0; i < 4; i++) {
        const [sx, sz] = corners[i];
        const lx = rp.spec.trackHalf * sx;
        const lz = rp.spec.wheelBaseHalf * sz;
        const hubY = rp.spec.bodyClearance + 0.16 - rp.spec.restLength + rp.wc[i];
        rp.carMesh.wheelPivots[i].position.set(lx, hubY, lz);
        rp.carMesh.wheelSteerGroups[i].rotation.set(0, rp.wst[i], 0);
        rp.carMesh.wheelSpinMeshes[i].rotation.x = rp.ws[i];
        rp.carMesh.suspArmMeshes[i].scale.y = THREE.MathUtils.clamp(
          1 - (rp.wc[i] / rp.spec.restLength) * 0.45,
          0.45,
          1.15,
        );
      }

      const g = this.world.sampleGround(rp.pos.x, rp.pos.z, rp.pos.y + 0.35);
      const heightAbove = Math.max(0, rp.pos.y - g.height - 0.4);
      rp.carMesh.contactShadow.position.set(rp.pos.x, g.height + 0.045, rp.pos.z);
      _euler.setFromQuaternion(rp.quat, 'YXZ');
      rp.carMesh.contactShadow.rotation.y = _euler.y;
      const mat = rp.carMesh.contactShadow.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0.1, 0.64 - heightAbove * 0.09);
      const shadowScale = 1 + heightAbove * 0.12;
      rp.carMesh.contactShadow.scale.set(shadowScale, shadowScale, shadowScale);

      rp.carMesh.updateLights(rp.brake, rp.reverse, rp.lattice);

      if (rp.engineDamage > 0.32) {
        rp.smokeTimer -= dt;
        if (rp.smokeTimer <= 0) {
          rp.smokeTimer = 0.18 - Math.min(0.1, rp.engineDamage * 0.08);
          const isRearEng = Boolean(rp.spec.isHypercar || (rp.spec.isCoupe && !rp.spec.isMuscle));
          const smokeZ = isRearEng ? -rp.spec.length * (rp.spec.isHypercar ? 0.24 : 0.36) : rp.spec.length * 0.36;
          const smokeY = (isRearEng ? rp.spec.trunkHeight : rp.spec.hoodHeight) + 0.1;
          _v1
            .set((Math.random() - 0.5) * 0.45, smokeY, smokeZ)
            .applyQuaternion(rp.quat)
            .add(rp.pos);
          this.effects.spawnSmoke(_v1.x, _v1.y, _v1.z, rp.engineDamage > 0.72);
        }
      }
    }
  }

  private detachTrailer(v: SimVehicle, hitchWorldPos: THREE.Vector3): void {
    const tr = v.trailer;
    if (!tr || tr.detached) return;
    tr.detached = true;
    this.effects.spawnImpactBurst(
      hitchWorldPos.x,
      hitchWorldPos.y,
      hitchWorldPos.z,
      0,
      1,
      0,
      0.95,
      0xfbbf24,
    );
    if (v === this.active) {
      this.camShake = Math.min(1, Math.max(this.camShake, 0.72));
    }
    const now = performance.now();
    if (now - this.lastImpactSoundAt > 65) {
      this.lastImpactSoundAt = now;
      this.audio.playImpact(0.95, true);
    }
  }

  private stepTrailerPreConstraint(v: SimVehicle, braking: boolean, dt: number): void {
    const tr = v.trailer;
    if (!tr) return;

    // Aerodynamic drag distributed across trailer soft-body lattice
    const tSpdSq = tr.vel.lengthSq();
    if (tSpdSq > 0.01) {
      const tSpd = Math.sqrt(tSpdSq);
      const dragForce = 0.78 * tSpdSq;
      tr.lattice.applyDistributedForce(
        (-tr.vel.x / tSpd) * dragForce,
        (-tr.vel.y / tSpd) * dragForce,
        (-tr.vel.z / tSpd) * dragForce,
      );
    }

    _tRight.set(1, 0, 0).applyQuaternion(tr.quat);
    _tUp.set(0, 1, 0).applyQuaternion(tr.quat);
    _tFwd.set(0, 0, 1).applyQuaternion(tr.quat);

    // Rear tandem bogie suspension & dual-tire lateral/longitudinal grip (left = 0/+X, right = 1/-X)
    const trRestLen = 0.26;
    const trK = 148000;
    const trDampComp = 14500;
    const trDampReb = 17500;
    const bogieRoll = (tr.wheelComp[0] - tr.wheelComp[1]) * 36000;

    for (let s = 0; s < 2; s++) {
      const clusterIdx = 2 + s;
      const cluster = tr.lattice.wheelClusters[clusterIdx];
      tr.lattice.getWheelMountWorldState(clusterIdx, _v3, _v4);
      const maxRay = cluster.restMountY + 1.54;
      const velPtX = _v4.x;
      const velPtY = _v4.y;
      const velPtZ = _v4.z;

      const ground = this.world.sampleGround(_v3.x, _v3.z, _v3.y, _tGround);
      const distToGround = _v3.y - ground.height;
      const trackKey = `v${v.trackId}_tr${s}`;

      if (distToGround < maxRay && _tUp.y > 0.35) {
        const rawComp = THREE.MathUtils.clamp(maxRay - distToGround, 0, trRestLen * 1.25);
        const kinCompVel = -(velPtX * ground.nx + velPtY * ground.ny + velPtZ * ground.nz);
        tr.wheelComp[s] = rawComp;
        tr.wheelCompVel[s] = THREE.MathUtils.damp(tr.wheelCompVel[s], THREE.MathUtils.clamp(kinCompVel, -16, 16), 30, dt);

        const damp = tr.wheelCompVel[s] > 0 ? trDampComp : trDampReb;
        // FIXED ANTI-ROLL BAR: compressed side pushes UP harder to prevent trailer tipping!
        let springF =
          rawComp * trK + tr.wheelCompVel[s] * damp + (s === 0 ? bogieRoll : -bogieRoll);
        if (rawComp > trRestLen * 0.8) {
          const bump = (rawComp - trRestLen * 0.8) / Math.max(0.04, trRestLen * 0.45);
          springF += bump * bump * trK * trRestLen * 2.2;
        }
        springF = THREE.MathUtils.clamp(springF, 0, tr.mass * 14);

        const sfx = ground.nx * springF;
        const sfy = ground.ny * springF;
        const sfz = ground.nz * springF;

        const dotN = _tFwd.x * ground.nx + _tFwd.y * ground.ny + _tFwd.z * ground.nz;
        let wfX = _tFwd.x - ground.nx * dotN;
        let wfY = _tFwd.y - ground.ny * dotN;
        let wfZ = _tFwd.z - ground.nz * dotN;
        const wfLen = Math.hypot(wfX, wfY, wfZ) || 1;
        wfX /= wfLen;
        wfY /= wfLen;
        wfZ /= wfLen;

        const wlX = ground.ny * wfZ - ground.nz * wfY;
        const wlY = ground.nz * wfX - ground.nx * wfZ;
        const wlZ = ground.nx * wfY - ground.ny * wfX;

        const vLong = velPtX * wfX + velPtY * wfY + velPtZ * wfZ;
        const vLat = velPtX * wlX + velPtY * wlY + velPtZ * wlZ;

        // Detached trailer experiences moderate emergency spring-brake drag while still rolling realistically
        const trCrr = ground.onAsphalt ? 0.014 : 0.048;
        let fLong = tr.detached
          ? -vLong * 380 - Math.sign(vLong) * Math.min(4800, Math.abs(vLong) * 1400)
          : -Math.sign(vLong) * Math.min(springF * trCrr, Math.abs(vLong) * tr.mass * 1.4);
        if (!tr.detached && braking) {
          if (Math.abs(vLong) > 0.14) {
            fLong -= Math.sign(vLong) * Math.min(24000, Math.abs(vLong) * tr.mass * 2.0);
          } else {
            fLong -= vLong * tr.mass * 3.4;
          }
        }

        const mu = ground.onAsphalt ? 1.1 : 0.72;
        const maxGrip = springF * mu;
        const fLongClamped = THREE.MathUtils.clamp(fLong, -maxGrip * 0.85, maxGrip * 0.85);
        const longRatio = maxGrip > 1 ? fLongClamped / maxGrip : 0;
        const remGrip = maxGrip * Math.sqrt(Math.max(0.06, 1.0 - longRatio * longRatio * 0.68));

        let fLat = 0;
        if (Math.abs(vLong) < 0.85) {
          fLat = THREE.MathUtils.clamp(-vLat * tr.mass * 1.6, -remGrip, remGrip);
        } else {
          const slipAngle = Math.atan2(vLat, Math.abs(vLong));
          fLat = -pacejkaLateral(slipAngle, ground.onAsphalt ? 10.4 : 7.0, 1.56, remGrip);
        }

        tr.lattice.applyForceToWheelCluster(
          clusterIdx,
          sfx + wfX * fLongClamped + wlX * fLat,
          sfy + wfY * fLongClamped + wlY * fLat,
          sfz + wfZ * fLongClamped + wlZ * fLat,
        );

        if (s === 0) {
          tr.wheelSpin += (vLong / TRAILER_WHEEL_RADIUS) * dt;
        }
        const slipMag = Math.abs(vLat) > 2.4 ? (Math.abs(vLat) - 2.4) / 7.5 : 0;
        if (slipMag > 0.34 && ground.onAsphalt) {
          this.effects.recordSkidPoint(
            trackKey,
            _v3.x,
            ground.height,
            _v3.z,
            ground.nx,
            ground.ny,
            ground.nz,
            0.34,
            slipMag,
          );
        } else {
          this.effects.endSkidTrack(trackKey);
        }
      } else {
        this.effects.endSkidTrack(trackKey);
        tr.wheelComp[s] = THREE.MathUtils.damp(tr.wheelComp[s], 0, 12, dt);
        tr.wheelCompVel[s] = 0;
      }
    }

    if (tr.detached) {
      // Landing gear skids support or collapse onto asphalt once fifth-wheel is detached!
      if (tr.landingGearIntact) {
        for (let s = 0; s < 2; s++) {
          const sx = s === 0 ? 0.66 : -0.66;
          _v3.set(sx, -1.13, 2.38).applyQuaternion(tr.quat).add(tr.pos);
          const lgGround = this.world.sampleGround(_v3.x, _v3.z, _v3.y + 0.3, _tGround);
          const pen = lgGround.height - _v3.y;
          if (pen > 0 && _tUp.y > 0.25) {
            _rPin.copy(_v3).sub(tr.pos);
            const lvX = tr.vel.x + (tr.angVel.y * _rPin.z - tr.angVel.z * _rPin.y);
            const lvY = tr.vel.y + (tr.angVel.z * _rPin.x - tr.angVel.x * _rPin.z);
            const lvZ = tr.vel.z + (tr.angVel.x * _rPin.y - tr.angVel.y * _rPin.x);
            const vn = lvX * lgGround.nx + lvY * lgGround.ny + lvZ * lgGround.nz;
            if (vn < -10.5) {
              tr.landingGearIntact = false;
              this.effects.spawnImpactBurst(_v3.x, lgGround.height + 0.08, _v3.z, 0, 1, 0, 0.72, 0xfbbf24);
              break;
            }
            const upF = THREE.MathUtils.clamp(pen * 185000 - vn * 16500, 0, tr.mass * 12);
            const vtX = lvX - lgGround.nx * vn;
            const vtZ = lvZ - lgGround.nz * vn;
            const vtSpd = Math.hypot(vtX, vtZ);
            const drag = vtSpd > 0.15 ? Math.min(upF * 0.68, vtSpd * tr.mass * 0.8) / vtSpd : tr.mass * 0.8;
            tr.lattice.applyForceToWheelCluster(
              s,
              lgGround.nx * upF - vtX * drag,
              lgGround.ny * upF,
              lgGround.nz * upF - vtZ * drag,
            );
          }
        }
      }
      return;
    }

    // Fifth-wheel coupling is solved cleanly via the exact 2-body ball-socket constraint
    // in stepTrailerPostProject (zero explicit spring overshoot / jitter!).
    // Here we only apply gentle saddle roll compliance and track extreme physical twist/separation.
    const isGrabbingRig = this.grabMode === 'node' && this.vehicles[this.grabVehicleIdx] === v;
    _rHitch.copy(TRACTOR_HITCH_LOCAL).applyQuaternion(v.quat);
    _hitchW.copy(v.pos).add(_rHitch);
    tr.lattice.getKingpinWorldState(_pinW, _v4);
    _pErr.subVectors(_hitchW, _pinW);
    const errLen = _pErr.length();

    if (!isGrabbingRig) {
      const rollTwist = Math.abs(_up.dot(_tRight));
      if (errLen > 0.45) {
        tr.kingpinStrain += (errLen - 0.45) * 2.4 * dt;
      }
      if (rollTwist > 0.85 || (_up.y < 0.25 && _tUp.y > 0.65) || (_tUp.y < 0.25 && _up.y > 0.65)) {
        tr.kingpinStrain += 1.1 * dt;
      }
    }

    // Gentle fifth-wheel saddle roll compliance applied onto rear bogie shoulders (preserves free yaw!)
    const relRoll = _right.dot(_tUp) - _up.dot(_tRight);
    const rollF = THREE.MathUtils.clamp(relRoll * 14000, -18000, 18000);
    tr.lattice.applyForceToWheelCluster(2, _tUp.x * rollF, _tUp.y * rollF, _tUp.z * rollF);
    tr.lattice.applyForceToWheelCluster(3, -_tUp.x * rollF, -_tUp.y * rollF, -_tUp.z * rollF);
  }

  private stepTrailerPostProject(
    v: SimVehicle,
    vi: number,
    isActive: boolean,
    iters: number,
    dt: number,
  ): void {
    const tr = v.trailer;
    if (!tr) return;

    const tStats = tr.lattice.stepXPBD(
      dt,
      iters,
      (x, y, z, r) => this.world.collidePoint(x, y, z, r),
      this.world.solidCylinders,
      this.world.solidBoxes,
      this.carObstacles.length > 0 ? this.carObstacles : undefined,
      REMOTE_OBSTACLE_BASE + 500 + vi,
    );

    tr.lattice.extractRigidFrame();
    tr.pos.copy(tr.lattice.framePos);
    tr.quat.copy(tr.lattice.frameQuat);
    tr.vel.copy(tr.lattice.frameVel);
    tr.angVel.copy(tr.lattice.frameAngVel);

    // Trigger sparks, debris & audio whenever the trailer body itself takes an impact
    const hardTrailerHit =
      tStats.newYieldWork > 0.015 ||
      tStats.brokenThisStep > 0 ||
      (tStats.isRigidWallHit && tStats.maxImpactSpeed > 3.0) ||
      tStats.maxImpactSpeed > 5.0;
    if (hardTrailerHit) {
      const intensity = Math.min(1, Math.max(tStats.maxImpactSpeed / 20, tStats.newYieldWork * 2.2));
      if (isActive || tStats.hitCarIndex === this.activeVehicleIdx) {
        this.camShake = Math.min(1, Math.max(this.camShake, intensity * 0.65));
      }
      this.effects.spawnImpactBurst(
        tStats.impactX,
        tStats.impactY,
        tStats.impactZ,
        tStats.impactNx,
        tStats.impactNy,
        tStats.impactNz,
        intensity,
        0xe6ebf2,
      );
      const now = performance.now();
      if (now - this.lastImpactSoundAt > 95) {
        this.lastImpactSoundAt = now;
        this.audio.playImpact(intensity, tStats.isRigidWallHit);
      }
      if (!tr.detached && tStats.maxImpactSpeed > 15.5) {
        tr.kingpinStrain += (tStats.maxImpactSpeed - 14.0) * 0.045;
      }
    }

    if (tr.detached) return;

    const isGrabbingRig = this.grabMode === 'node' && this.grabVehicleIdx === vi;
    const isGrabbingTractor = isGrabbingRig && !this.grabTargetIsTrailer;
    const isGrabbingTrailer = isGrabbingRig && this.grabTargetIsTrailer;

    // Query post-XPBD fifth-wheel kingpin separation
    _rHitch.copy(TRACTOR_HITCH_LOCAL).applyQuaternion(v.quat);
    _hitchW.copy(v.pos).add(_rHitch);
    tr.lattice.getKingpinWorldState(_pinW, _v4);
    _pErr.subVectors(_hitchW, _pinW);
    _rPin.copy(_pinW).sub(tr.pos);

    const errLen = _pErr.length();

    // Gradually recover minor elastic strain when under safe load
    if (errLen < 0.28 || isGrabbingRig) {
      tr.kingpinStrain = Math.max(0, tr.kingpinStrain - 0.35 * dt);
    }

    // Only detach on genuine catastrophic impact/overload (never just from grabbing & tossing the rig!)
    if (!isGrabbingRig && (errLen > 1.35 || tr.kingpinStrain >= 1.0)) {
      this.detachTrailer(v, _hitchW);
      return;
    }

    // 1. Velocity-preserving 2-body position projection (mass-weighted, biased toward ungrabbed half)
    if (errLen > 1e-4) {
      const m1 = v.spec.mass;
      const m2 = tr.mass;
      const wTrailer = isGrabbingTractor ? 0.85 : isGrabbingTrailer ? 0.15 : m1 / (m1 + m2);
      const wTractor = 1 - wTrailer;
      tr.lattice.shiftAllNodesPreserveVel(_pErr.x * wTrailer, _pErr.y * wTrailer, _pErr.z * wTrailer);
      v.lattice.shiftAllNodesPreserveVel(-_pErr.x * wTractor, -_pErr.y * wTractor, -_pErr.z * wTractor);
      tr.pos.copy(tr.lattice.framePos);
      v.pos.copy(v.lattice.framePos);
      _hitchW.copy(v.pos).add(_rHitch);
      _pinW.copy(tr.pos).add(_rPin);
    }

    // 2. Exact momentum- & angular-momentum-conserving 3D ball-socket impulse around TRUE centers of mass!
    const _com1 = _v1;
    const _comV1 = _v2;
    const _com2 = _v3;
    const _comV2 = _v4;
    v.lattice.getCenterOfMassState(_com1, _comV1);
    tr.lattice.getCenterOfMassState(_com2, _comV2);
    const r1x = _hitchW.x - _com1.x;
    const r1y = _hitchW.y - _com1.y;
    const r1z = _hitchW.z - _com1.z;
    const r2x = _pinW.x - _com2.x;
    const r2y = _pinW.y - _com2.y;
    const r2z = _pinW.z - _com2.z;
    const w1x = v.angVel.x;
    const w1y = v.angVel.y;
    const w1z = v.angVel.z;
    const w2x = tr.angVel.x;
    const w2y = tr.angVel.y;
    const w2z = tr.angVel.z;
    let cw1x = w1x;
    let cw1y = w1y;
    let cw1z = w1z;
    let cw2x = w2x;
    let cw2y = w2y;
    let cw2z = w2z;

    for (let pass = 0; pass < 2; pass++) {
      for (let axis = 0; axis < 3; axis++) {
        const nx = axis === 0 ? 1 : 0;
        const ny = axis === 1 ? 1 : 0;
        const nz = axis === 2 ? 1 : 0;

        const v1x = _comV1.x + (cw1y * r1z - cw1z * r1y);
        const v1y = _comV1.y + (cw1z * r1x - cw1x * r1z);
        const v1z = _comV1.z + (cw1x * r1y - cw1y * r1x);

        const v2x = _comV2.x + (cw2y * r2z - cw2z * r2y);
        const v2y = _comV2.y + (cw2z * r2x - cw2x * r2z);
        const v2z = _comV2.z + (cw2x * r2y - cw2y * r2x);

        const relVn = (v2x - v1x) * nx + (v2y - v1y) * ny + (v2z - v1z) * nz;
        if (Math.abs(relVn) < 1e-4) continue;

        const invEff1 = v.lattice.computePointInvEffMass(r1x, r1y, r1z, nx, ny, nz);
        const invEff2 = tr.lattice.computePointInvEffMass(r2x, r2y, r2z, nx, ny, nz);
        const denom = invEff1 + invEff2;
        if (denom < 1e-9) continue;

        const j = (-relVn * 0.9) / denom;
        const jx = nx * j;
        const jy = ny * j;
        const jz = nz * j;

        const prevW1x = v.lattice.frameAngVel.x;
        const prevW1y = v.lattice.frameAngVel.y;
        const prevW1z = v.lattice.frameAngVel.z;
        const prevW2x = tr.lattice.frameAngVel.x;
        const prevW2y = tr.lattice.frameAngVel.y;
        const prevW2z = tr.lattice.frameAngVel.z;

        tr.lattice.applyRigidImpulseAtPoint(_com2.x, _com2.y, _com2.z, r2x, r2y, r2z, jx, jy, jz);
        v.lattice.applyRigidImpulseAtPoint(_com1.x, _com1.y, _com1.z, r1x, r1y, r1z, -jx, -jy, -jz);

        const invM1 = 1 / v.spec.mass;
        const invM2 = 1 / tr.mass;
        _comV1.x -= jx * invM1;
        _comV1.y -= jy * invM1;
        _comV1.z -= jz * invM1;
        _comV2.x += jx * invM2;
        _comV2.y += jy * invM2;
        _comV2.z += jz * invM2;
        cw1x += v.lattice.frameAngVel.x - prevW1x;
        cw1y += v.lattice.frameAngVel.y - prevW1y;
        cw1z += v.lattice.frameAngVel.z - prevW1z;
        cw2x += tr.lattice.frameAngVel.x - prevW2x;
        cw2y += tr.lattice.frameAngVel.y - prevW2y;
        cw2z += tr.lattice.frameAngVel.z - prevW2z;
      }
    }
    tr.vel.copy(tr.lattice.frameVel);
    tr.angVel.copy(tr.lattice.frameAngVel);
    v.vel.copy(v.lattice.frameVel);
    v.angVel.copy(v.lattice.frameAngVel);

    // Extreme jackknife check (> 138 deg): violent snap detaches fifth-wheel rather than tunneling through cab
    if (!isGrabbingRig) {
      _forward.set(0, 0, 1).applyQuaternion(v.quat);
      _right.set(1, 0, 0).applyQuaternion(v.quat);
      _up.set(0, 1, 0).applyQuaternion(v.quat);
      _tFwd.set(0, 0, 1).applyQuaternion(tr.quat);

      const artAngle = Math.atan2(_tFwd.dot(_right), _tFwd.dot(_forward));
      if (Math.abs(artAngle) > 2.4) {
        const yawRel = Math.abs(tr.angVel.dot(_up) - v.angVel.dot(_up));
        if (yawRel > 1.8) {
          this.detachTrailer(v, _hitchW);
        } else {
          tr.kingpinStrain += 1.4 * dt;
        }
      }
    }
  }

  private resolvePropCollisions(v: SimVehicle, isActive: boolean, dt: number): void {
    this.resolvePropCollisionsOnObb(
      v,
      isActive,
      v.pos,
      v.quat,
      v.vel,
      v.angVel,
      v.spec.mass,
      v.spec.width * 0.5,
      v.spec.length * 0.5,
      -0.15,
      v.spec.cabinHeight + 0.15,
      v.spec.hoodHeight + 0.14,
      v.spec.cabinHeight + 0.08,
      v.spec.cabinEndZ,
      v.spec.cabinStartZ,
      true,
      dt,
    );

    if (v.trailer) {
      const tr = v.trailer;
      const boxTop = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT;
      this.resolvePropCollisionsOnObb(
        v,
        isActive,
        tr.pos,
        tr.quat,
        tr.vel,
        tr.angVel,
        tr.mass,
        TRAILER_WIDTH * 0.5,
        TRAILER_LENGTH * 0.5,
        -1.05,
        boxTop + 0.12,
        boxTop,
        boxTop,
        TRAILER_LENGTH * 0.5,
        -TRAILER_LENGTH * 0.5,
        false,
        dt,
      );
    }
  }

  private resolvePropCollisionsOnObb(
    v: SimVehicle,
    _isActive: boolean,
    obbPos: THREE.Vector3,
    obbQuat: THREE.Quaternion,
    obbVel: THREE.Vector3,
    obbAngVel: THREE.Vector3,
    obbMass: number,
    hw: number,
    hl: number,
    sillMinY: number,
    _topMaxY: number,
    hoodH: number,
    cabH: number,
    cabEndZ: number,
    cabStartZ: number,
    deformTractor: boolean,
    _dt: number,
  ): void {
    const props = this.world.props;
    const targetLattice = deformTractor ? v.lattice : v.trailer?.lattice;
    const bodyId = deformTractor ? `veh_${v.trackId}` : `trl_${v.trackId}`;

    // Compute live crushed roof/hood heights so a 5-ton steel cube physically rides the crushing roof down!
    let liveCabTop = cabH;
    let liveHoodTop = hoodH;
    if (targetLattice && deformTractor) {
      liveCabTop = Math.max(hoodH * 0.65, cabH - targetLattice.roofCollapse * Math.max(0.35, cabH - hoodH + 0.25));
      liveHoodTop = Math.max(0.28, hoodH - targetLattice.hoodPop * 0.22);
    }

    // 1. Sync stepped kinematic compound vehicle/trailer body into cannon-es (exact sillMinY bottom to roof)
    this.world.propPhysics.syncVehicleBody(
      {
        id: bodyId,
        hw,
        hl,
        sillMinY,
        hoodH,
        cabH,
        cabStartZ,
        cabEndZ,
        mass: obbMass,
      },
      obbPos,
      obbQuat,
      obbVel,
      obbAngVel,
      liveCabTop,
      liveHoodTop,
    );

    // 2. Resolve ragdoll dummies against the car body shell
    const broadR = Math.max(hw, hl) + 1.65;
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (!p.ragdoll || !p.ragdollData) continue;
      const dxW = p.pos.x - obbPos.x;
      if (dxW > broadR || dxW < -broadR) continue;
      const dzW = p.pos.z - obbPos.z;
      if (dzW > broadR || dzW < -broadR) continue;
      this.world.resolveRagdollCarCollision(
        p,
        obbPos,
        obbQuat,
        obbVel,
        obbAngVel,
        hw,
        hl,
        liveHoodTop,
        liveCabTop,
        cabEndZ,
        cabStartZ,
      );
    }
  }

  /**
   * Processed ONCE per frame directly after propPhysics.step(simDt) so every contact
   * applies exact 2-way momentum conservation, soft-body crushing, roof weight load,
   * sparks, and audio exactly once (never duplicated across vehicle substeps!).
   */
  private processVehiclePropContacts(simDt: number): void {
    const props = this.world.props;
    if (props.length === 0 || simDt <= 0) return;

    for (let vi = 0; vi < this.vehicles.length; vi++) {
      const v = this.vehicles[vi];
      const isActive = vi === this.activeVehicleIdx;
      this.applyContactsForBody(v, isActive, `veh_${v.trackId}`, v.spec.mass, v.vel, v.lattice, true, simDt);
      if (v.trailer) {
        this.applyContactsForBody(
          v,
          isActive,
          `trl_${v.trackId}`,
          v.trailer.mass,
          v.trailer.vel,
          v.trailer.lattice,
          false,
          simDt,
        );
      }
    }
  }

  private applyContactsForBody(
    v: SimVehicle,
    isActive: boolean,
    bodyId: string,
    obbMass: number,
    obbVel: THREE.Vector3,
    targetLattice: SoftBodyLattice | undefined,
    deformTractor: boolean,
    simDt: number,
  ): void {
    const contacts = this.world.propPhysics.consumeVehicleContacts(bodyId);
    if (contacts.length === 0) return;
    const props = this.world.props;

    for (let ci = 0; ci < contacts.length; ci++) {
      const ct = contacts[ci];
      const p = props.find((item) => item.id === ct.propId);
      if (!p || p.ragdoll) continue;

      const groundY = this.world.sampleGroundHeight(p.pos.x, p.pos.z);

      // Soft-body crushing (5-ton cube relentlessly collapses roof/pillars/hood!)
      if (targetLattice && p.mass >= 120) {
        const res = targetLattice.crushByPropBox(
          p.pos,
          p.quat,
          p.vel,
          p.halfX,
          p.halfY,
          p.halfZ,
          p.mass,
          ct.isTopContact,
          simDt,
          groundY,
        );
        if (res.maxCrushDelta > 0.003 && Math.random() < 0.2) {
          const now = performance.now();
          if (now - this.lastImpactSoundAt > 165) {
            this.lastImpactSoundAt = now;
            this.audio.playImpact(Math.min(0.8, res.maxCrushDelta * 18), true);
          }
        }
      }

      // Real vertical weight load pressing suspension down when heavy cargo/cube rides on roof or hood
      if (ct.isTopContact && p.mass >= 140) {
        const downAccel = (p.mass * 9.81) / Math.max(400, obbMass + p.mass * 0.4);
        obbVel.y -= Math.min(4.5, downAccel * simDt * 0.45);
      }

      // True 2-body mass-conservation impulse (prevents infinite-mass kinematic car from launching 5-ton steel cubes!)
      if (ct.impactSpeed > 0.55) {
        const invCar = 1 / Math.max(200, obbMass);
        const invProp = 1 / Math.max(1, p.mass);
        const e = p.kind === 'tire' ? 0.42 : p.mass >= 400 ? 0.06 : 0.14;
        const j = ((1 + e) * ct.impactSpeed) / (invCar + invProp);
        const dvCar = j * invCar;
        const dvProp = j * invProp;

        if (!ct.isTopContact) {
          // 1. Real car recoil along normal (n points FROM prop TO car)
          obbVel.x += ct.nx * dvCar;
          obbVel.y += ct.ny * dvCar * 0.18;
          obbVel.z += ct.nz * dvCar;

          // 2. Override kinematic-punted prop velocity to true mass-weighted outgoing velocity
          const propBody = this.world.propPhysics.getPropBody(p.id);
          if (propBody && p.mass >= 80) {
            const targetVx = ct.propPreVx - ct.nx * dvProp;
            const targetVy = ct.propPreVy - ct.ny * dvProp;
            const targetVz = ct.propPreVz - ct.nz * dvProp;
            // Blend heavier props more strictly so a 5-ton steel cube barely budges when hit by a compact car!
            const blend = THREE.MathUtils.clamp((p.mass - 60) / 500, 0.35, 0.96);
            propBody.velocity.x = THREE.MathUtils.lerp(propBody.velocity.x, targetVx, blend);
            propBody.velocity.y = THREE.MathUtils.lerp(
              propBody.velocity.y,
              Math.min(targetVy, 2.2),
              blend * 0.65,
            );
            propBody.velocity.z = THREE.MathUtils.lerp(propBody.velocity.z, targetVz, blend);
            p.vel.set(propBody.velocity.x, propBody.velocity.y, propBody.velocity.z);
          }

          if (deformTractor) {
            const preSpd = Math.max(0.4, obbVel.length() + dvCar);
            const slowFactor = THREE.MathUtils.clamp(1 - (dvCar * 0.72) / preSpd, 0.25, 1.0);
            v.lattice.scaleVelocity(slowFactor);
          }
        }

        if (deformTractor && p.mass >= 45 && ct.impactSpeed > 1.8 && !ct.isTopContact) {
          v.lattice.applyLocalImpactImpulse(
            ct.contactX,
            ct.contactY,
            ct.contactZ,
            Math.max(0.9, Math.min(1.85, 0.85 + p.radius * 0.85)),
            ct.nx * dvCar * 1.15,
            ct.ny * dvCar * 0.35,
            ct.nz * dvCar * 1.15,
          );
        }

        if (p.mass >= 120 && ct.impactSpeed > 2.4) {
          const paintHex = deformTractor
            ? (PAINT_FINISHES.find((pf) => pf.id === v.paintId)?.hex ?? 0xc22b2b)
            : 0xe6ebf2;
          const burstInt = Math.min(1, (ct.impactSpeed / 18) * Math.min(1.25, p.mass / 550));
          this.effects.spawnImpactBurst(
            ct.contactX,
            Math.max(groundY + 0.15, ct.contactY),
            ct.contactZ,
            -ct.nx,
            Math.max(0.25, -ct.ny),
            -ct.nz,
            burstInt,
            paintHex,
          );
          if (isActive) {
            this.camShake = Math.max(this.camShake, Math.min(1.0, dvCar / 12));
            v.peakImpactG = Math.max(v.peakImpactG, dvCar * 3.4);
          }
        }

        const now = performance.now();
        if (p.mass >= 10 && ct.impactSpeed > 1.8 && now - this.lastImpactSoundAt > 125) {
          this.lastImpactSoundAt = now;
          const intensity = Math.min(1.0, (ct.impactSpeed / 26) * Math.min(1.3, 0.35 + p.mass / 360));
          this.audio.playImpact(intensity, p.rollsOnSide || p.kind === 'steel');
        }
      }
    }
  }

  private resolveFlyingPartVsObb(
    fp: FlyingPart,
    obbPos: THREE.Vector3,
    obbQuat: THREE.Quaternion,
    obbVel: THREE.Vector3,
    obbAngVel: THREE.Vector3,
    hw: number,
    hl: number,
    sillMinY: number,
    hoodH: number,
    cabH: number,
    cabStartZ: number,
    cabEndZ: number,
  ): boolean {
    // Fast broadphase radius check
    const broadR = Math.max(hw, hl) + fp.radius + 0.35;
    const dxW = fp.mesh.position.x - obbPos.x;
    if (dxW > broadR || dxW < -broadR) return false;
    const dzW = fp.mesh.position.z - obbPos.z;
    if (dzW > broadR || dzW < -broadR) return false;

    const r = fp.radius;
    _qInv.copy(obbQuat).invert();
    _v1.set(dxW, fp.mesh.position.y - obbPos.y, dzW).applyQuaternion(_qInv);
    const lx = _v1.x;
    const ly = _v1.y;
    const lz = _v1.z;

    if (Math.abs(lx) >= hw + r || Math.abs(lz) >= hl + r) return false;
    const inCab = lz >= cabStartZ - r * 0.45 && lz <= cabEndZ + r * 0.45;
    const topY = inCab ? cabH : hoodH;
    if (ly <= sillMinY - r || ly >= topY + r) return false;

    // Minimum penetration axis out of the stepped car/trailer body shell
    const pxPos = hw + r - lx;
    const pxNeg = hw + r + lx;
    const pzPos = hl + r - lz;
    const pzNeg = hl + r + lz;
    const pyTop = topY + r - ly;
    const pyBot = ly - (sillMinY - r);

    let lnx = 0;
    let lny = 1;
    let lnz = 0;
    let pen = pyTop;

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
    if (pyBot < pen && ly < sillMinY + 0.25) {
      pen = pyBot;
      lnx = 0;
      lny = -1;
      lnz = 0;
    }

    if (pen <= 0) return false;

    _v2.set(lnx, lny, lnz).applyQuaternion(obbQuat).normalize();
    fp.mesh.position.addScaledVector(_v2, pen);

    // Relative velocity vs moving/rotating vehicle surface point
    _v3.set(
      fp.mesh.position.x - obbPos.x,
      fp.mesh.position.y - obbPos.y,
      fp.mesh.position.z - obbPos.z,
    );
    _v4.crossVectors(obbAngVel, _v3).add(obbVel);

    const rvx = fp.vel.x - _v4.x;
    const rvy = fp.vel.y - _v4.y;
    const rvz = fp.vel.z - _v4.z;
    const rvn = rvx * _v2.x + rvy * _v2.y + rvz * _v2.z;

    if (rvn < 0) {
      const impact = -rvn;
      const bounce = fp.kind === 'wheel' ? 0.44 : 0.26;
      fp.vel.addScaledVector(_v2, -(1 + bounce) * rvn);

      // Tangential friction & slight upward kick so detached panels slide off hood/roof cleanly
      const tx = rvx - rvn * _v2.x;
      const ty = rvy - rvn * _v2.y;
      const tz = rvz - rvn * _v2.z;
      const fric = fp.kind === 'wheel' ? 0.28 : 0.34;
      fp.vel.x -= tx * fric;
      fp.vel.y -= ty * fric;
      fp.vel.z -= tz * fric;

      if (lny < 0.4 && impact > 2.5) {
        fp.vel.y = Math.max(fp.vel.y, Math.min(4.8, impact * 0.26));
      }

      // Spin detached part realistically on hit
      fp.angVel.x += (Math.random() - 0.5) * Math.min(6, impact * 0.45);
      fp.angVel.y += (Math.random() - 0.5) * Math.min(6, impact * 0.45);
      fp.angVel.z += (Math.random() - 0.5) * Math.min(6, impact * 0.45);

      if (impact > 3.2) {
        const now = performance.now();
        if (now - this.lastImpactSoundAt > 120) {
          this.lastImpactSoundAt = now;
          this.audio.playImpact(Math.min(0.45, impact / 26), fp.kind === 'panel');
        }
      }
    }

    fp.active = true;
    return true;
  }

  private updateFlyingParts(dt: number): void {
    for (const fp of this.flyingParts) {
      fp.age += dt;

      // Wake settled debris if any vehicle or trailer moves close enough to hit it
      if (!fp.active) {
        let woken = false;
        for (let vi = 0; vi < this.vehicles.length && !woken; vi++) {
          const v = this.vehicles[vi];
          const reach = Math.max(v.spec.width, v.spec.length) * 0.6 + fp.radius + 0.4;
          if (
            v.vel.lengthSq() > 0.04 &&
            Math.abs(fp.mesh.position.x - v.pos.x) < reach &&
            Math.abs(fp.mesh.position.z - v.pos.z) < reach
          ) {
            fp.active = true;
            woken = true;
          }
          if (!woken && v.trailer && v.trailer.vel.lengthSq() > 0.04) {
            const tr = v.trailer;
            const trReach = Math.max(TRAILER_WIDTH, TRAILER_LENGTH) * 0.55 + fp.radius + 0.4;
            if (
              Math.abs(fp.mesh.position.x - tr.pos.x) < trReach &&
              Math.abs(fp.mesh.position.z - tr.pos.z) < trReach
            ) {
              fp.active = true;
              woken = true;
            }
          }
        }
        if (!fp.active) continue;
      }

      fp.vel.y -= 9.81 * dt;
      fp.mesh.position.addScaledVector(fp.vel, dt);
      fp.mesh.rotation.x += fp.angVel.x * dt;
      fp.mesh.rotation.y += fp.angVel.y * dt;
      fp.mesh.rotation.z += fp.angVel.z * dt;

      // Collide detached parts against every car & semi-trailer (brief 0.16s grace avoids snagging inside break seam)
      if (fp.age > 0.16) {
        for (let vi = 0; vi < this.vehicles.length; vi++) {
          const v = this.vehicles[vi];
          const hoodH = Math.max(0.28, v.spec.hoodHeight + 0.14 - v.lattice.hoodPop * 0.22);
          const cabH = Math.max(
            hoodH * 0.7,
            v.spec.cabinHeight + 0.08 - v.lattice.roofCollapse * Math.max(0.35, v.spec.cabinHeight - v.spec.hoodHeight + 0.25),
          );
          this.resolveFlyingPartVsObb(
            fp,
            v.pos,
            v.quat,
            v.vel,
            v.angVel,
            v.spec.width * 0.5,
            v.spec.length * 0.5,
            -0.15,
            hoodH,
            cabH,
            v.spec.cabinStartZ,
            v.spec.cabinEndZ,
          );
          if (v.trailer) {
            const tr = v.trailer;
            const boxTop = TRAILER_BOX_BOTTOM_Y + TRAILER_BOX_HEIGHT;
            this.resolveFlyingPartVsObb(
              fp,
              tr.pos,
              tr.quat,
              tr.vel,
              tr.angVel,
              TRAILER_WIDTH * 0.5,
              TRAILER_LENGTH * 0.5,
              -1.05,
              boxTop,
              boxTop,
              -TRAILER_LENGTH * 0.5,
              TRAILER_LENGTH * 0.5,
            );
          }
        }
      }

      const gy = this.world.sampleGroundHeight(fp.mesh.position.x, fp.mesh.position.z);
      const minY = gy + fp.radius;
      if (fp.mesh.position.y < minY) {
        fp.mesh.position.y = minY;
        const bounce = fp.kind === 'wheel' ? 0.42 : 0.28;
        const hDrag = fp.kind === 'wheel' ? 0.94 : 0.72;
        const aDrag = fp.kind === 'wheel' ? 0.91 : 0.68;
        fp.vel.y = Math.abs(fp.vel.y) * bounce;
        fp.vel.x *= hDrag;
        fp.vel.z *= hDrag;
        fp.angVel.multiplyScalar(aDrag);
        if (fp.kind === 'wheel' && fp.vel.x * fp.vel.x + fp.vel.z * fp.vel.z > 0.4) {
          fp.angVel.x = Math.hypot(fp.vel.x, fp.vel.z) / Math.max(0.2, fp.radius);
        }
        const stopThresh = fp.kind === 'wheel' ? 0.08 : 0.04;
        if (fp.vel.lengthSq() < stopThresh && fp.angVel.lengthSq() < 0.08) {
          fp.active = false;
        }
      }
    }
  }

  private readonly _forceOriginsScratch: Array<[number, number, number]> = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];

  private syncVehicleVisuals(v: SimVehicle, dt: number): void {
    const isAct = v === this.active;
    const isVisible = v.carMesh.root.visible;

    // Skip expensive vertex skinning & matrix sync for off-screen secondary tractors;
    // lattice.visualDirty stays true so it snaps cleanly as soon as it re-enters view.
    if (isVisible || isAct) {
      v.lattice.syncLocalFromWorld();
      const hoodActive = v.lattice.hoodPop > 0.02 && !v.lattice.hoodDetached;
      let forceHoodGroundClamp = false;
      if (hoodActive) {
        const hoodMidZ = (v.spec.cabinEndZ + v.spec.length * 0.5) * 0.5;
        _v1
          .set(0, v.spec.hoodHeight + v.lattice.hoodPop * 0.78, hoodMidZ)
          .applyQuaternion(v.quat)
          .add(v.pos);
        const gy = this.world.sampleGroundHeight(_v1.x, _v1.z, _v1.y + 0.5);
        forceHoodGroundClamp = _v1.y < gy + 0.16;
      }
      if (v.lattice.visualDirty || forceHoodGroundClamp) {
        v.carMesh.syncDeformation(
          v.lattice,
          v.lattice.maxVisualDelta > 0.014 || forceHoodGroundClamp,
          (wx, wz, refY) => this.world.sampleGroundHeight(wx, wz, refY),
          v.pos,
          v.quat,
        );
        v.lattice.visualDirty = false;
      }
      if (this.showSkeleton) {
        v.lattice.syncSkeletonGeometry();
      }

      v.carMesh.root.position.copy(v.pos);
      v.carMesh.root.quaternion.copy(v.quat);
      v.carMesh.updateClassicDetails(v.vel.length(), dt);

      const th = v.spec.trackHalf;
      const wb = v.spec.wheelBaseHalf;
      for (let i = 0; i < 4; i++) {
        const isLeft = i % 2 === 0;
        const lx = isLeft ? th : -th;
        const lz = i < 2 ? wb : -wb;
        const wOff = v.lattice.wheelOffset[i];
        const mountY = v.spec.bodyClearance + 0.16 + wOff.y;
        const hubY = mountY - v.spec.restLength + v.wheelCompression[i];
        v.carMesh.wheelPivots[i].position.set(lx + wOff.x, hubY, lz + wOff.z);

        const bend = v.lattice.wheelBend[i];
        const camber = v.lattice.wheelMountCamber[i] + (isLeft ? -bend * 0.78 : bend * 0.78);
        const toe = v.lattice.wheelToe[i];
        v.carMesh.wheelSteerGroups[i].rotation.set(0, v.wheelVisualSteer[i] + toe, camber);
        v.carMesh.wheelSpinMeshes[i].rotation.x = v.wheelSpin[i];

        // Keep coilover strut stretched cleanly between the wheel hub and deformed mount tower
        const strutLen = Math.max(0.14, mountY - hubY);
        const strutScaleY = THREE.MathUtils.clamp(strutLen / Math.max(0.22, v.spec.restLength), 0.42, 1.35);
        v.carMesh.suspArmMeshes[i].scale.y = strutScaleY;
        v.carMesh.suspArmMeshes[i].position.y = strutLen * 0.5;
        v.carMesh.suspArmMeshes[i].rotation.z = camber * 0.35;
        v.carMesh.suspArmMeshes[i].rotation.x = toe * 0.25;

        if (this.showSkeleton) {
          const fo = this._forceOriginsScratch[i];
          fo[0] = lx + wOff.x;
          fo[1] = hubY - v.spec.wheelRadius * 0.8;
          fo[2] = lz + wOff.z;
        }
      }

      for (let tw = 0; tw < v.carMesh.tandemWheelPivots.length; tw++) {
        const isLeft = tw === 0;
        const lx = isLeft ? th : -th;
        const rearIdx = 2 + tw;
        const wOff = v.lattice.wheelOffset[rearIdx];
        const hubY = v.spec.bodyClearance + 0.16 - v.spec.restLength + v.wheelCompression[rearIdx] + wOff.y;
        const bend = v.lattice.wheelBend[rearIdx];
        const camber = v.lattice.wheelMountCamber[rearIdx] + (isLeft ? -bend * 0.78 : bend * 0.78);
        v.carMesh.tandemWheelPivots[tw].position.set(lx + wOff.x, hubY, -0.74 + wOff.z);
        v.carMesh.tandemWheelPivots[tw].rotation.set(0, v.lattice.wheelToe[rearIdx], camber);
        v.carMesh.tandemWheelSpinMeshes[tw].rotation.x = v.wheelSpin[rearIdx];
      }
    }

    if (v.trailer && (v.trailer.mesh.root.visible || isAct)) {
      const tr = v.trailer;
      tr.lattice.syncLocalFromWorld();
      if (tr.lattice.visualDirty) {
        tr.mesh.syncDeformation(tr.lattice, tr.lattice.maxVisualDelta > 0.014);
        tr.lattice.visualDirty = false;
      }
      if (this.showSkeleton) {
        tr.lattice.syncSkeletonGeometry();
      }
      tr.mesh.root.position.copy(tr.pos);
      tr.mesh.root.quaternion.copy(tr.quat);
      for (let tw = 0; tw < tr.mesh.wheelSpinGroups.length; tw++) {
        tr.mesh.wheelSpinGroups[tw].rotation.x = tr.wheelSpin;
      }
      const leftDrop = (0.12 - tr.wheelComp[0]) * 0.85;
      const rightDrop = (0.12 - tr.wheelComp[1]) * 0.85;
      for (let tp = 0; tp < tr.mesh.wheelPivots.length; tp++) {
        const axIdx = tp >> 1;
        const sideIdx = tp & 1; // 0 = +X, 1 = -X
        const wOff = tr.lattice.wheelOffset[2 + sideIdx];
        const drop = sideIdx === 0 ? leftDrop : rightDrop;
        const lx = (sideIdx === 0 ? 1 : -1) * TRAILER_TRACK_HALF;
        tr.mesh.wheelPivots[tp].position.set(
          lx + wOff.x,
          -0.94 - drop + wOff.y,
          TRAILER_BOGIE_Z[axIdx] + wOff.z,
        );
      }
      const tgY = this.world.sampleGroundHeight(tr.pos.x, tr.pos.z, tr.pos.y + 0.5);
      const tHeightAbove = Math.max(0, tr.pos.y - tgY - 1.35);
      tr.mesh.contactShadow.position.set(tr.pos.x, tgY + 0.045, tr.pos.z);
      _euler.setFromQuaternion(tr.quat, 'YXZ');
      tr.mesh.contactShadow.rotation.y = _euler.y;
      const tMat = tr.mesh.contactShadow.material as THREE.MeshBasicMaterial;
      tMat.opacity = Math.max(0.1, 0.65 - tHeightAbove * 0.08);
      const tScale = 1 + tHeightAbove * 0.1;
      tr.mesh.contactShadow.scale.set(tScale, tScale, tScale);
    }

    if (!isVisible && !isAct) {
      return;
    }

    v.carMesh.updateSteeringWheel(v.steerRackAngle);
    if (this.showSkeleton || v.carMesh.forceDebugGroup.visible) {
      v.carMesh.updateForceVectors(this.showSkeleton, this._forceOriginsScratch, v.wheelLocalForce);
    }

    const gY = this.world.sampleGroundHeight(v.pos.x, v.pos.z, v.pos.y + 0.35);
    const heightAbove = Math.max(0, v.pos.y - gY - 0.4);
    v.carMesh.contactShadow.position.set(v.pos.x, gY + 0.045, v.pos.z);
    _euler.setFromQuaternion(v.quat, 'YXZ');
    v.carMesh.contactShadow.rotation.y = _euler.y;
    const mat = v.carMesh.contactShadow.material as THREE.MeshBasicMaterial;
    mat.opacity = Math.max(0.1, 0.64 - heightAbove * 0.09);
    const shadowScale = 1 + heightAbove * 0.12;
    v.carMesh.contactShadow.scale.set(shadowScale, shadowScale, shadowScale);

    v.carMesh.updateLights(
      isAct && (this.input.brake || this.input.handbrake),
      isAct && v.gear === -1,
      v.lattice,
    );
    v.carMesh.setBrakeHeat(v.rotorHeat);
  }

  private updateCamera(dt: number): void {
    const v = this.active;
    if (!v) return;
    this.camShake = Math.max(0, this.camShake - dt * 2.8);
    const shakeX = (Math.random() - 0.5) * this.camShake * 0.36;
    const shakeY = (Math.random() - 0.5) * this.camShake * 0.26;
    const speedKmh = v.vel.length() * 3.6;

    const targetFov = this.cameraMode === 'hood' ? 68 : 54 + Math.min(18, speedKmh * 0.09);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
    }

    _forward.set(0, 0, 1).applyQuaternion(v.quat);
    const flatLen = Math.hypot(_forward.x, _forward.z) || 1;
    let dirX = _forward.x / flatLen;
    let dirZ = _forward.z / flatLen;

    if (v.vel.lengthSq() > 16) {
      const vLen = Math.hypot(v.vel.x, v.vel.z) || 1;
      dirX = THREE.MathUtils.lerp(dirX, v.vel.x / vLen, 0.28);
      dirZ = THREE.MathUtils.lerp(dirZ, v.vel.z / vLen, 0.28);
      const nLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= nLen;
      dirZ /= nLen;
    }

    const isRig = Boolean(v.spec.isTruck && v.trailer && !v.trailer.detached);
    const rigCenterX = isRig ? (v.pos.x + v.trailer!.pos.x) * 0.5 : v.pos.x;
    const rigCenterZ = isRig ? (v.pos.z + v.trailer!.pos.z) * 0.5 : v.pos.z;

    if (!this.started && this.cameraMode === 'chase') {
      this.cinemaTime += dt * 0.24;
      const idleRadius = isRig ? 12.6 : 6.8;
      _camDesired.set(
        rigCenterX + Math.sin(this.cinemaTime + 0.72) * idleRadius,
        v.pos.y + (isRig ? 3.8 : 2.0),
        rigCenterZ + Math.cos(this.cinemaTime + 0.72) * idleRadius,
      );
      _camTarget.set(rigCenterX, v.pos.y + (isRig ? 1.25 : 0.62), rigCenterZ);
      this.camPosSmooth.lerp(_camDesired, 1 - Math.exp(-3.5 * dt));
      this.camLookSmooth.lerp(_camTarget, 1 - Math.exp(-5.0 * dt));
    } else if (this.cameraMode === 'chase') {
      const zoomFactor = this.orbitDist / 7.4;
      const baseDist = isRig ? 13.8 : 6.9;
      const baseH = isRig ? 4.35 : 2.45;
      const dist = (baseDist + Math.min(2.4, speedKmh * 0.014)) * zoomFactor;
      const height = Math.max(0.85, (baseH + Math.min(0.8, speedKmh * 0.004)) * zoomFactor);
      _camDesired.set(v.pos.x - dirX * dist, v.pos.y + height, v.pos.z - dirZ * dist);
      const groundAtCam = this.world.sampleGroundHeight(_camDesired.x, _camDesired.z);
      if (_camDesired.y < groundAtCam + 0.85) _camDesired.y = groundAtCam + 0.85;
      const lookFwd = isRig ? -1.4 : 2.2;
      _camTarget.set(v.pos.x + dirX * lookFwd, v.pos.y + (isRig ? 1.35 : 0.78), v.pos.z + dirZ * lookFwd);
      this.camPosSmooth.lerp(_camDesired, 1 - Math.exp(-8.5 * dt));
      this.camLookSmooth.lerp(_camTarget, 1 - Math.exp(-13.0 * dt));
    } else if (this.cameraMode === 'hood') {
      _v1
        .set(0, v.spec.beltHeight + 0.44, v.spec.cabinEndZ - 0.16)
        .applyQuaternion(v.quat)
        .add(v.pos);
      _v2
        .set(0, v.spec.beltHeight + 0.16, v.spec.length * 0.5 + 8)
        .applyQuaternion(v.quat)
        .add(v.pos);
      this.camPosSmooth.copy(_v1);
      this.camLookSmooth.copy(_v2);
    } else if (this.cameraMode === 'orbit') {
      const effDist = isRig ? Math.max(10.5, this.orbitDist * 1.55) : this.orbitDist;
      const cx = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * effDist;
      const cy = Math.sin(this.orbitPitch) * effDist;
      const cz = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * effDist;
      _camDesired.set(rigCenterX + cx, v.pos.y + cy + (isRig ? 0.9 : 0.4), rigCenterZ + cz);
      const groundAtCam = this.world.sampleGroundHeight(_camDesired.x, _camDesired.z);
      if (_camDesired.y < groundAtCam + 0.6) _camDesired.y = groundAtCam + 0.6;
      _camTarget.set(rigCenterX, v.pos.y + (isRig ? 1.15 : 0.68), rigCenterZ);
      this.camPosSmooth.lerp(_camDesired, 1 - Math.exp(-10 * dt));
      this.camLookSmooth.lerp(_camTarget, 1 - Math.exp(-12 * dt));
    } else {
      this.cinemaTime += dt * 0.45;
      const cinR = isRig ? 12.2 : 6.4;
      _camDesired.set(
        rigCenterX + Math.cos(this.cinemaTime) * cinR + dirX * (isRig ? 3.2 : 2.2),
        v.pos.y + (isRig ? 3.2 : 1.35),
        rigCenterZ + Math.sin(this.cinemaTime) * cinR + dirZ * (isRig ? 3.2 : 2.2),
      );
      const groundAtCam = this.world.sampleGround(_camDesired.x, _camDesired.z).height;
      if (_camDesired.y < groundAtCam + 0.8) _camDesired.y = groundAtCam + 0.8;
      _camTarget.set(rigCenterX, v.pos.y + (isRig ? 1.2 : 0.62), rigCenterZ);
      this.camPosSmooth.lerp(_camDesired, 1 - Math.exp(-4.5 * dt));
      this.camLookSmooth.lerp(_camTarget, 1 - Math.exp(-9 * dt));
    }

    this.camera.position.set(this.camPosSmooth.x + shakeX, this.camPosSmooth.y + shakeY, this.camPosSmooth.z);
    this.camera.lookAt(this.camLookSmooth);
    if (this.skyDome) {
      this.skyDome.position.copy(this.camera.position);
    }
  }

  private emitTelemetry(): void {
    const v = this.active;
    if (!v) return;
    const { zones, deformedNodes, brokenBeams } = v.lattice.getDamageZones();
    const vehiclesInfo: SpawnedVehicleInfo[] = this.vehicles.map((veh, idx) => ({
      index: idx,
      id: veh.id,
      name: veh.spec.name,
      paintId: veh.paintId,
      damage: idx === this.activeVehicleIdx ? zones.overall : veh.lattice.getDamageZones().zones.overall,
    }));

    this.onTelemetry({
      speedKmh: Math.round(v.vel.length() * 3.6),
      rpm: Math.round(v.rpm),
      maxRpm: v.spec.maxRpm,
      redlineRpm: v.spec.redlineRpm,
      gear: v.gear,
      throttle: this.input.throttle ? 1 : 0,
      brake: this.input.brake ? 1 : 0,
      steer: v.steerRackAngle / v.spec.maxSteerAngle,
      gForce: Number(v.gForce.toFixed(1)),
      peakImpactG: Number(v.peakImpactG.toFixed(1)),
      airborne: v.airborne,
      zones,
      deformedNodes,
      brokenBeams,
      totalBeams: v.lattice.beams.length,
      engineStalled: v.engineStalled,
      timeScale: this.timeScale,
      cameraMode: this.cameraMode,
      showSkeleton: this.showSkeleton,
      vehicleId: v.id,
      paintId: v.paintId,
      vehicles: vehiclesInfo,
      activeVehicleIndex: this.activeVehicleIdx,
      maxVehicles: MAX_VEHICLES,
      muted: this.audio.isMuted(),
      started: this.started,
      propCount: this.world.getPropCount(),
      activePropCount: this.world.getActivePropCount(),
      mapId: this.world.mapId,
      noBrakesMode: this.noBrakesMode,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    window.removeEventListener('blur', this.handleBlurBound);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerUpBound);
    canvas.removeEventListener('wheel', this.handleWheelBound);
    canvas.removeEventListener('contextmenu', this.handleContextMenuBound);
    canvas.removeEventListener('webglcontextlost', this.handleContextLostBound);
    canvas.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.grabLine.geometry.dispose();
    (this.grabLine.material as THREE.Material).dispose();
    this.grabAnchorMesh.geometry.dispose();
    (this.grabAnchorMesh.material as THREE.Material).dispose();
    this.grabTargetMesh.geometry.dispose();
    (this.grabTargetMesh.material as THREE.Material).dispose();
    this.placementGhostMat.dispose();
    this.placementRing.geometry.dispose();
    (this.placementRing.material as THREE.Material).dispose();

    this.clearFlyingParts();
    this.clearRemotePlayers();
    for (let i = 0; i < this.vehicles.length; i++) {
      this.destroySimVehicle(this.vehicles[i]);
    }
    this.vehicles = [];
    if (this.skyDome) {
      this.skyDome.geometry.dispose();
      (this.skyDome.material as THREE.Material).dispose();
    }
    this.world.dispose();
    this.effects.dispose();
    this.textures.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
