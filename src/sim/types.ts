export type VehicleId =
  | 'herbst1934'
  | 'sedan'
  | 'coupe'
  | 'hypercar'
  | 'pickup'
  | 'wagon'
  | 'muscle'
  | 'suv'
  | 'van'
  | 'truck';
export type CameraMode = 'chase' | 'hood' | 'orbit' | 'cinema';
export type MapId = 'proving' | 'mountain' | 'canyon';

export interface SpawnedVehicleInfo {
  index: number;
  id: VehicleId;
  name: string;
  paintId: string;
  damage: number;
}

export interface PaintFinish {
  id: string;
  label: string;
  hex: number;
  css: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
}

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  subtitle: string;
  mass: number; // kg
  maxSpeedKmh: number; // km/h top speed on level asphalt
  length: number; // m (Z axis)
  width: number; // m (X axis)
  height: number; // m (body height above chassis bottom)
  wheelRadius: number;
  wheelWidth: number;
  wheelBaseHalf: number; // distance from center to front/rear axle
  trackHalf: number; // distance from center to left/right wheel
  restLength: number; // suspension rest travel
  springStiffness: number; // N/m per wheel
  dampingCompression: number;
  dampingRebound: number;
  antiRollStiffness: number;
  engineTorque: number; // Nm peak
  maxRpm: number;
  redlineRpm: number;
  idleRpm: number;
  gearRatios: number[]; // index 0 = R, 1..N = forward
  finalDrive: number;
  driveType: 'RWD' | 'AWD' | '4WD';
  maxSteerAngle: number; // radians
  brakeForce: number;
  handbrakeForce: number;
  lateralGrip: number;
  dragCoeff: number;
  downforce: number;
  bodyClearance: number; // chassis floor height above wheel hub rest
  cabinStartZ: number; // rear of cabin (-Z is rear, +Z is front)
  cabinEndZ: number; // front of cabin (windshield base)
  roofStartZ: number;
  roofEndZ: number;
  cabinHeight: number;
  beltHeight: number;
  hoodHeight: number;
  trunkHeight: number;
  softness: number; // crumple factor
  defaultPaint: string;
  isPickup?: boolean;
  isCoupe?: boolean;
  isClassic1934?: boolean;
  isWagon?: boolean;
  isMuscle?: boolean;
  isSuv?: boolean;
  isVan?: boolean;
  isHypercar?: boolean;
  isTruck?: boolean;
  isTrailer?: boolean;
}

export interface DamageZones {
  frontLeft: number; // 0 = intact, 1 = destroyed
  frontCenter: number;
  frontRight: number;
  sideLeft: number;
  sideRight: number;
  roof: number;
  rearLeft: number;
  rearCenter: number;
  rearRight: number;
  engine: number;
  overall: number;
  wheelsDetached: [boolean, boolean, boolean, boolean]; // FL, FR, RL, RR
}

export interface TelemetrySnapshot {
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  gear: number; // -1 = R, 0 = N, 1..6
  throttle: number;
  brake: number;
  steer: number;
  gForce: number;
  peakImpactG: number;
  airborne: boolean;
  zones: DamageZones;
  deformedNodes: number;
  brokenBeams: number;
  totalBeams: number;
  engineStalled: boolean;
  timeScale: number;
  cameraMode: CameraMode;
  showSkeleton: boolean;
  vehicleId: VehicleId;
  paintId: string;
  vehicles: SpawnedVehicleInfo[];
  activeVehicleIndex: number;
  maxVehicles: number;
  muted: boolean;
  started: boolean;
  propCount: number;
  activePropCount: number;
  mapId: MapId;
  noBrakesMode: boolean;
}

export interface InputState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  boost: boolean;
}

export const PAINT_FINISHES: PaintFinish[] = [
  { id: 'slate', label: 'Сталь', hex: 0x3b6088, css: '#3b6088', metalness: 0.72, roughness: 0.28, clearcoat: 1.0 },
  { id: 'crimson', label: 'Кармин', hex: 0xc22b2b, css: '#c22b2b', metalness: 0.68, roughness: 0.26, clearcoat: 1.0 },
  { id: 'ochre', label: 'Охра', hex: 0xd98a2b, css: '#d98a2b', metalness: 0.58, roughness: 0.34, clearcoat: 0.92 },
  { id: 'pearl', label: 'Жемчуг', hex: 0xe6e8eb, css: '#e6e8eb', metalness: 0.35, roughness: 0.22, clearcoat: 1.0 },
  { id: 'forest', label: 'Хвоя', hex: 0x265947, css: '#265947', metalness: 0.68, roughness: 0.3, clearcoat: 0.95 },
  { id: 'obsidian', label: 'Графит', hex: 0x272b33, css: '#272b33', metalness: 0.82, roughness: 0.24, clearcoat: 1.0 },
  { id: 'cobalt', label: 'Кобальт', hex: 0x1d4ed8, css: '#1d4ed8', metalness: 0.78, roughness: 0.2, clearcoat: 1.0 },
];

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type ShadowQuality = 'off' | 'basic' | 'high' | 'ultra';
export type SkidQuality = 'off' | 'short' | 'medium' | 'long';
export type ParticleQuality = 'off' | 'low' | 'high';
export type TouchUiMode = 'auto' | 'on' | 'off';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  renderScale: number; // 0.5 .. 1.5
  shadows: ShadowQuality;
  skidMarks: SkidQuality;
  skidOpacity: number; // 0.1 .. 1.0
  particles: ParticleQuality;
  fogScale: number; // 0.35 .. 1.6 (higher = denser fog, shorter clear range)
  touchUi: TouchUiMode;
}

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  preset: 'high',
  renderScale: 1.0,
  shadows: 'high',
  skidMarks: 'medium',
  skidOpacity: 0.55,
  particles: 'high',
  fogScale: 1.0,
  touchUi: 'auto',
};

export const GRAPHICS_PRESETS: Record<Exclude<GraphicsPreset, 'custom'>, Omit<GraphicsSettings, 'preset' | 'touchUi'>> = {
  low: {
    renderScale: 0.65,
    shadows: 'off',
    skidMarks: 'short',
    skidOpacity: 0.45,
    particles: 'low',
    fogScale: 1.25,
  },
  medium: {
    renderScale: 0.85,
    shadows: 'basic',
    skidMarks: 'medium',
    skidOpacity: 0.52,
    particles: 'high',
    fogScale: 1.05,
  },
  high: {
    renderScale: 1.0,
    shadows: 'high',
    skidMarks: 'medium',
    skidOpacity: 0.55,
    particles: 'high',
    fogScale: 1.0,
  },
  ultra: {
    renderScale: 1.25,
    shadows: 'ultra',
    skidMarks: 'long',
    skidOpacity: 0.65,
    particles: 'high',
    fogScale: 0.72,
  },
};

