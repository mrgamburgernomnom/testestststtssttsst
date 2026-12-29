import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  RotateCcw,
  Settings,
  Volume2,
  VolumeX,
  Users,
  Wrench,
  Grid3X3,
  Download,
} from 'lucide-react';
import MultiplayerPanel from './components/MultiplayerPanel';
import SettingsPanel from './components/SettingsPanel';
import SpawnMenu, { PlacementSelection } from './components/SpawnMenu';
import {
  ConnectionStatus,
  detectClientRegion,
  MultiplayerClient,
  NetChatEntry,
  NetPlayerInfo,
  NetRoomSummary,
  RegionCode,
  UserProfile,
} from './net/multiplayer';
import { PROP_CATALOG } from './sim/propsCatalog';
import { CrashSimulator } from './sim/simulator';
import {
  CameraMode,
  DamageZones,
  DEFAULT_GRAPHICS_SETTINGS,
  GraphicsSettings,
  MapId,
  PAINT_FINISHES,
  TelemetrySnapshot,
  VehicleId,
} from './sim/types';
import { VEHICLE_SPECS } from './sim/vehicles';

const SETTINGS_STORAGE_KEY = 'polygon_settings_v1';

function loadSavedSettings(): GraphicsSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GRAPHICS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
    return {
      ...DEFAULT_GRAPHICS_SETTINGS,
      ...parsed,
      renderScale:
        typeof parsed.renderScale === 'number'
          ? Math.max(0.5, Math.min(1.5, parsed.renderScale))
          : DEFAULT_GRAPHICS_SETTINGS.renderScale,
      skidOpacity:
        typeof parsed.skidOpacity === 'number'
          ? Math.max(0.1, Math.min(1.0, parsed.skidOpacity))
          : DEFAULT_GRAPHICS_SETTINGS.skidOpacity,
      fogScale:
        typeof parsed.fogScale === 'number'
          ? Math.max(0.35, Math.min(1.6, parsed.fogScale))
          : DEFAULT_GRAPHICS_SETTINGS.fogScale,
    };
  } catch {
    return { ...DEFAULT_GRAPHICS_SETTINGS };
  }
}

const INITIAL_ZONES: DamageZones = {
  frontLeft: 0,
  frontCenter: 0,
  frontRight: 0,
  sideLeft: 0,
  sideRight: 0,
  roof: 0,
  rearLeft: 0,
  rearCenter: 0,
  rearRight: 0,
  engine: 0,
  overall: 0,
  wheelsDetached: [false, false, false, false],
};

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  speedKmh: 0,
  rpm: 850,
  maxRpm: 6800,
  redlineRpm: 6200,
  gear: 1,
  throttle: 0,
  brake: 0,
  steer: 0,
  gForce: 0,
  peakImpactG: 0,
  airborne: false,
  zones: INITIAL_ZONES,
  deformedNodes: 0,
  brokenBeams: 0,
  totalBeams: 0,
  engineStalled: false,
  timeScale: 1,
  cameraMode: 'chase',
  showSkeleton: false,
  vehicleId: 'herbst1934',
  paintId: 'forest',
  vehicles: [],
  activeVehicleIndex: 0,
  maxVehicles: 6,
  muted: false,
  started: false,
  propCount: 0,
  activePropCount: 0,
  mapId: 'proving',
  noBrakesMode: false,
};

function damageColor(v: number): string {
  if (v < 0.08) return '#3f4956';
  if (v < 0.35) return '#65a30d';
  if (v < 0.65) return '#f59e0b';
  return '#ef4444';
}

const CAMERA_OPTIONS: Array<{ id: CameraMode; label: string }> = [
  { id: 'chase', label: 'Погоня' },
  { id: 'hood', label: 'Капот' },
  { id: 'orbit', label: 'Орбита' },
  { id: 'cinema', label: 'Кино' },
];

const TIME_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: '1×' },
  { value: 0.25, label: '0.25×' },
  { value: 0.1, label: '0.1×' },
];

function DamageDiagram({ zones, steer }: { zones: DamageZones; steer: number }) {
  const wheelDeg = Math.round(-steer * 34);
  return (
    <svg viewBox="0 0 64 118" className="w-14 h-[104px] shrink-0" aria-label="Схема повреждений кузова">
      {/* Wheels (front two rotate live with steering rack!) */}
      <rect
        x="4" y="18" width="7" height="20" rx="2"
        transform={`rotate(${wheelDeg} 7.5 28)`}
        fill={zones.wheelsDetached[0] ? '#ef4444' : '#cbd5e1'}
        opacity={zones.wheelsDetached[0] ? 0.35 : 0.85}
      />
      <rect
        x="53" y="18" width="7" height="20" rx="2"
        transform={`rotate(${wheelDeg} 56.5 28)`}
        fill={zones.wheelsDetached[1] ? '#ef4444' : '#cbd5e1'}
        opacity={zones.wheelsDetached[1] ? 0.35 : 0.85}
      />
      <rect x="4" y="78" width="7" height="20" rx="2" fill={zones.wheelsDetached[2] ? '#ef4444' : '#252b34'} opacity={zones.wheelsDetached[2] ? 0.35 : 1} />
      <rect x="53" y="78" width="7" height="20" rx="2" fill={zones.wheelsDetached[3] ? '#ef4444' : '#252b34'} opacity={zones.wheelsDetached[3] ? 0.35 : 1} />

      {/* Front bumper & corners */}
      <rect x="13" y="6" width="12" height="14" rx="3" fill={damageColor(zones.frontLeft)} stroke="#12161c" strokeWidth="1" />
      <rect x="26" y="6" width="12" height="14" rx="2" fill={damageColor(zones.frontCenter)} stroke="#12161c" strokeWidth="1" />
      <rect x="39" y="6" width="12" height="14" rx="3" fill={damageColor(zones.frontRight)} stroke="#12161c" strokeWidth="1" />

      {/* Hood / Engine block */}
      <rect x="15" y="21" width="34" height="20" rx="2" fill={damageColor(Math.max(zones.engine, zones.frontCenter * 0.7))} stroke="#12161c" strokeWidth="1" />

      {/* Side doors */}
      <rect x="12" y="42" width="10" height="44" rx="2" fill={damageColor(zones.sideLeft)} stroke="#12161c" strokeWidth="1" />
      <rect x="42" y="42" width="10" height="44" rx="2" fill={damageColor(zones.sideRight)} stroke="#12161c" strokeWidth="1" />

      {/* Roof */}
      <rect x="23" y="44" width="18" height="40" rx="3" fill={damageColor(zones.roof)} stroke="#12161c" strokeWidth="1" />

      {/* Rear trunk & corners */}
      <rect x="13" y="88" width="12" height="22" rx="3" fill={damageColor(zones.rearLeft)} stroke="#12161c" strokeWidth="1" />
      <rect x="26" y="88" width="12" height="22" rx="2" fill={damageColor(zones.rearCenter)} stroke="#12161c" strokeWidth="1" />
      <rect x="39" y="88" width="12" height="22" rx="3" fill={damageColor(zones.rearRight)} stroke="#12161c" strokeWidth="1" />
    </svg>
  );
}

function SpeedGauge({ speedKmh, rpm, maxRpm, redlineRpm, gear }: {
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  gear: number;
}) {
  const rpmRatio = Math.min(1, Math.max(0, rpm / maxRpm));
  const redlineRatio = redlineRpm / maxRpm;
  const r = 46;
  const circ = Math.PI * 1.45 * r; // 261 deg sweep
  const filled = circ * rpmRatio;
  const isRed = rpm >= redlineRpm * 0.92;
  const gearText = gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);

  return (
    <div className="relative w-[124px] h-[112px] shrink-0 flex flex-col items-center justify-center">
      <svg viewBox="0 0 120 112" className="w-full h-full">
        <g transform="translate(60, 62) rotate(139.5)">
          <circle
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="7"
            strokeDasharray={`${circ} 999`}
            strokeLinecap="round"
          />
          <circle
            r={r}
            fill="none"
            stroke="rgba(239,68,68,0.45)"
            strokeWidth="7"
            strokeDasharray={`${circ * (1 - redlineRatio)} 999`}
            strokeDashoffset={-circ * redlineRatio}
            strokeLinecap="round"
          />
          <circle
            r={r}
            fill="none"
            stroke={isRed ? '#ef4444' : '#f59e0b'}
            strokeWidth="7"
            strokeDasharray={`${filled} 999`}
            strokeLinecap="round"
          />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pt-2">
        <span className="font-display text-3xl leading-none font-bold tracking-tight text-white tabular-nums">
          {speedKmh}
        </span>
        <span className="text-[10px] text-slate-400 mt-0.5">км/ч</span>
        <span className={`font-mono-num text-xs font-semibold mt-1 ${gear === -1 ? 'text-amber-400' : 'text-slate-200'}`}>
          {gearText}
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<CrashSimulator | null>(null);
  const mpRef = useRef<MultiplayerClient | null>(null);
  const [tel, setTel] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [dockOpen, setDockOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mpOpen, setMpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<GraphicsSettings>(() => loadSavedSettings());
  const [placement, setPlacement] = useState<PlacementSelection | null>(null);
  const placementRef = useRef<PlacementSelection | null>(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [grabActive, setGrabActive] = useState(false);
  const showTouchControls =
    settings.touchUi === 'on' ? true : settings.touchUi === 'off' ? false : isTouchDevice;

  const detectMobileTouch = () => {
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
    const uaMobile = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile|BlackBerry/i.test(
      navigator.userAgent || '',
    );
    const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const smallViewport = Math.min(window.innerWidth, window.innerHeight) <= 920 || window.innerWidth <= 960;
    return coarse || uaMobile || (noHover && hasTouch) || (hasTouch && smallViewport);
  };

  // Real-time multiplayer state
  const [mpStatus, setMpStatus] = useState<ConnectionStatus>('disconnected');
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpPing, setMpPing] = useState<number | null>(null);
  const [mpSelfId, setMpSelfId] = useState<string | null>(null);
  const [mpPlayers, setMpPlayers] = useState<NetPlayerInfo[]>([]);
  const [mpRooms, setMpRooms] = useState<NetRoomSummary[]>([]);
  const [mpChat, setMpChat] = useState<NetChatEntry[]>([]);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [mpRoomTitle, setMpRoomTitle] = useState<string>('main');
  const [mpRoomMapId, setMpRoomMapId] = useState<MapId>('proving');
  const [localRegion] = useState<RegionCode>(() => detectClientRegion());
  const [mpName, setMpName] = useState<string>(() => {
    try {
      return localStorage.getItem('polygon_mp_name') || `Пилот ${Math.floor(100 + Math.random() * 899)}`;
    } catch {
      return 'Пилот';
    }
  });
  const [mpRoom, setMpRoom] = useState<string>(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('room');
      return fromUrl?.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'main';
    } catch {
      return 'main';
    }
  });
  const telRef = useRef(tel);
  telRef.current = tel;
  placementRef.current = placement;

  useEffect(() => {
    const updateDevice = () => setIsTouchDevice(detectMobileTouch());
    updateDevice();

    const mqCoarse = window.matchMedia?.('(pointer: coarse)');
    const mqHover = window.matchMedia?.('(hover: none)');
    const onFirstTouch = (e: PointerEvent) => {
      if (e.pointerType === 'touch') setIsTouchDevice(true);
    };
    mqCoarse?.addEventListener?.('change', updateDevice);
    mqHover?.addEventListener?.('change', updateDevice);
    window.addEventListener('resize', updateDevice);
    window.addEventListener('pointerdown', onFirstTouch, { passive: true });
    const el = mountRef.current;
    if (!el) return;
    const sim = new CrashSimulator(el, (snap) => setTel(snap));
    sim.setOnPlacementCancel(() => setPlacement(null));
    sim.setOnGrabChange((active) => setGrabActive(active));
    sim.applySettings(settings);
    simRef.current = sim;

    const mp = new MultiplayerClient({
      onStatus: (status, err) => {
        setMpStatus(status);
        setMpError(err ?? null);
        if (status === 'disconnected') {
          setMpSelfId(null);
          setMpPlayers([]);
          setMpPing(null);
          sim.clearRemotePlayers();
        }
      },
      onPing: (rtt) => setMpPing(rtt),
      onRoomsUpdate: (rooms) => setMpRooms(rooms),
      onProfileUpdate: (profile) => {
        setUserProfile(profile);
        setMpName(profile.username);
      },
      onRoomInit: ({ roomId, title, mapId, selfId, slotIndex, players, props, chat }) => {
        setMpRoom(roomId);
        setMpRoomTitle(title);
        setMpRoomMapId(mapId);
        setMpSelfId(selfId);
        setMpPlayers(players);
        setMpChat(chat);
        sim.clearRemotePlayers();
        sim.loadMap(mapId, true);
        sim.placeAtSlot(slotIndex);
        for (const p of players) {
          if (p.id !== selfId) sim.upsertRemotePlayer(p);
        }
        // Load existing room props for late joiners
        sim.clearRemoteProps();
        for (const pr of props) {
          sim.spawnRemoteProp(pr.kind, pr.mode, pr.x, pr.z, pr.yaw, pr.mass);
        }
      },
      onRoomMapChange: (mapId) => {
        setMpRoomMapId(mapId);
        sim.loadMap(mapId, true);
      },
      onPlayerJoined: (player) => {
        setMpPlayers((prev) => (prev.some((p) => p.id === player.id) ? prev : [...prev, player]));
        sim.upsertRemotePlayer(player);
      },
      onPlayerUpdated: ({ id, name, vehicleId, paintId, region }) => {
        setMpPlayers((prev) =>
          prev.map((p) => (p.id === id ? { ...p, name, vehicleId, paintId, region } : p)),
        );
        sim.updateRemotePlayerMeta(id, name, vehicleId, paintId);
      },
      onPlayerLeft: (id) => {
        setMpPlayers((prev) => prev.filter((p) => p.id !== id));
        sim.removeRemotePlayer(id);
      },
      onCarState: (id, state) => {
        sim.updateRemotePlayerState(id, state);
        setMpPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, state } : p)));
      },
      onCarRepair: (id) => sim.repairRemotePlayer(id),
      onCarImpact: (impact) => sim.applyRemoteImpact(impact),
      onPropSpawn: (pr) => sim.spawnRemoteProp(pr.kind, pr.mode, pr.x, pr.z, pr.yaw, pr.mass),
      onPropClear: () => sim.clearRemoteProps(),
      onChatMsg: (entry) => {
        setMpChat((prev) => (prev.some((c) => c.id === entry.id) ? prev : [...prev.slice(-39), entry]));
      },
    });
    mpRef.current = mp;

    sim.setMultiplayerHooks({
      onCarChange: (vehicleId, paintId) => mp.updatePlayer({ vehicleId, paintId }),
      onPaintChange: (paintId) => mp.updatePlayer({ paintId }),
      onRepair: () => mp.sendRepair(),
      onRemoteImpact: (payload) => mp.sendCarImpact(payload),
      onPropSpawn: (data) => mp.sendPropSpawn(data),
      onPropClear: () => mp.sendPropClear(),
      onMapChange: (mapId) => {
        setMpRoomMapId(mapId);
        mp.sendRoomMap(mapId);
      },
    });

    // 20 Hz pose/wheel sync + periodic soft-body deformation delta sync (~6 Hz)
    let tickCount = 0;
    const syncTimer = window.setInterval(() => {
      if (mp.getStatus() !== 'connected') return;
      tickCount++;
      const includeDeform = tickCount % 3 === 0;
      const state = sim.getLocalNetState(includeDeform);
      if (state) mp.sendCarState(state);
    }, 50);

    // Auto-join if opened via ?room=... invite link
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) {
      const cleanRoom = urlRoom.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'main';
      let savedName = mpName;
      mp.connect(cleanRoom, savedName, telRef.current.vehicleId, telRef.current.paintId, 'proving', cleanRoom);
    } else {
      const token = mp.getAuthToken();
      if (token) {
        void mp.verifyToken(token).then((profile) => {
          if (profile) {
            setUserProfile(profile);
            setMpName(profile.username);
          }
        });
      }
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyH' && !e.repeat) {
        setDockOpen((prev) => !prev);
      } else if (e.code === 'KeyM' && !e.repeat) {
        setMenuOpen((prev) => !prev);
      } else if (e.code === 'Escape') {
        if (placementRef.current) {
          setPlacement(null);
        } else {
          setMenuOpen(false);
          setMpOpen(false);
          setSettingsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      mqCoarse?.removeEventListener?.('change', updateDevice);
      mqHover?.removeEventListener?.('change', updateDevice);
      window.removeEventListener('resize', updateDevice);
      window.removeEventListener('pointerdown', onFirstTouch);
      window.clearInterval(syncTimer);
      window.removeEventListener('keydown', onKey);
      sim.setMultiplayerHooks(null);
      sim.setOnPlacementCancel(null);
      mp.dispose();
      mpRef.current = null;
      sim.dispose();
      simRef.current = null;
    };
  }, []);

  useEffect(() => {
    simRef.current?.setPlacementMode(placement);
  }, [placement]);

  useEffect(() => {
    simRef.current?.applySettings(settings);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    mpRef.current?.setLobbyOpen(mpOpen);
  }, [mpOpen]);

  const handleMpNameChange = (next: string) => {
    setMpName(next);
    try {
      localStorage.setItem('polygon_mp_name', next);
    } catch {
      // ignore
    }
    if (mpRef.current?.getStatus() === 'connected') {
      mpRef.current.updatePlayer({ name: next });
    }
  };

  const handleMpConnect = () => {
    mpRef.current?.connect(mpRoom, mpName, tel.vehicleId, tel.paintId, tel.mapId, mpRoom);
  };

  const handleJoinRoom = (targetId: string, targetTitle: string, targetMapId: MapId) => {
    setMpRoom(targetId);
    setMpRoomTitle(targetTitle);
    setMpRoomMapId(targetMapId);
    mpRef.current?.connect(targetId, mpName, tel.vehicleId, tel.paintId, targetMapId, targetTitle);
  };

  const handleMpDisconnect = () => {
    mpRef.current?.disconnect();
  };

  const authClient = {
    register: async (u: string, p: string) => {
      const res = await mpRef.current?.register(u, p);
      if (res?.profile) {
        setUserProfile(res.profile);
        setMpName(res.profile.username);
      }
      return res || { error: 'Ошибка' };
    },
    login: async (u: string, p: string) => {
      const res = await mpRef.current?.login(u, p);
      if (res?.profile) {
        setUserProfile(res.profile);
        setMpName(res.profile.username);
      }
      return res || { error: 'Ошибка' };
    },
    logout: () => {
      mpRef.current?.logout();
      setUserProfile(null);
    },
    addFriend: (n: string) => mpRef.current?.addFriend(n),
    acceptFriend: (n: string) => mpRef.current?.acceptFriend(n),
    removeFriend: (n: string) => mpRef.current?.removeFriend(n),
  };

  const handleReplaceVehicle = (id: VehicleId) => {
    simRef.current?.loadVehicle(id);
  };

  const handleSpawnVehicle = (id: VehicleId) => {
    simRef.current?.spawnVehicle(id);
  };

  const handleTouch = (
    key: 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'boost',
    down: boolean,
  ) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (down) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
    } else {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
    simRef.current?.setTouchInput(key, down);
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0e1116]">
      {/* Isolated WebGL Canvas Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Top-Left Minimal Title & Key Hints */}
      <div className="pointer-events-none fixed top-4 left-4 z-10 flex flex-col gap-1 max-w-[360px]">
        <div className="flex items-baseline gap-2.5">
          <h1 className="font-display text-2xl font-bold tracking-tight text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]">
            Полигон
          </h1>
          <span className="text-xs text-slate-200/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)]">
            {VEHICLE_SPECS[tel.vehicleId].name}
          </span>
          {tel.mapId === 'mountain' && tel.noBrakesMode && (
            <span className="text-[11px] font-semibold text-red-400 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              Без тормозов
            </span>
          )}
        </div>
        {!showTouchControls && (
          <p className="text-[11px] text-slate-100/85 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] leading-snug">
            WASD — езда · Пробел — ручник · G — захват · M — меню · {tel.vehicles.length > 1 ? 'Tab — смена авто · ' : ''}R — ремонт · B — каркас · T — слоу-мо
          </p>
        )}
      </div>

      {/* Active Placement Mode Hint Bar */}
      {placement && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-3.5 py-2 rounded-lg bg-[#0e1116]/90 border border-amber-500/45 shadow-xl">
          <span className="text-xs text-slate-100 whitespace-nowrap">
            Установка: <strong className="text-amber-400">{PROP_CATALOG[placement.kind].name}</strong>
            <span className="text-slate-400 ml-1.5 hidden md:inline">
              · ЛКМ — поставить · Колесо — поворот · ПКМ / Esc — выход
            </span>
          </span>
          <button
            type="button"
            onClick={() => setPlacement(null)}
            className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Готово
          </button>
        </div>
      )}

      {/* Left Tabbed Side Menu: Vehicles & Weighted Props */}
      <SpawnMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        vehicleId={tel.vehicleId}
        paintId={tel.paintId}
        spawnedVehicles={tel.vehicles}
        activeVehicleIndex={tel.activeVehicleIndex}
        maxVehicles={tel.maxVehicles}
        propCount={tel.propCount}
        placement={placement}
        onReplaceVehicle={handleReplaceVehicle}
        onSpawnVehicle={handleSpawnVehicle}
        onSwitchVehicle={(idx) => simRef.current?.selectVehicleAt(idx)}
        onRemoveVehicle={(idx) => simRef.current?.removeVehicleAt(idx)}
        onClearExtraVehicles={() => simRef.current?.clearExtraVehicles()}
        onSelectPaint={(pid) => simRef.current?.setPaint(pid)}
        onPlacementChange={setPlacement}
        onClearProps={() => simRef.current?.clearProps()}
        mapId={tel.mapId}
        noBrakesMode={tel.noBrakesMode}
        onSelectMap={(id) => simRef.current?.loadMap(id)}
        onToggleNoBrakes={(enabled) => simRef.current?.setNoBrakesMode(enabled)}
      />

      {/* Right Multiplayer Room & Chat Panel */}
      <MultiplayerPanel
        open={mpOpen}
        onClose={() => setMpOpen(false)}
        status={mpStatus}
        error={mpError}
        pingMs={mpPing}
        roomId={mpRoom}
        roomTitle={mpRoomTitle}
        roomMapId={mpStatus === 'connected' ? mpRoomMapId : tel.mapId}
        localRegion={localRegion}
        playerName={mpName}
        selfId={mpSelfId}
        players={mpPlayers}
        rooms={mpRooms}
        chat={mpChat}
        userProfile={userProfile}
        authClient={authClient}
        onNameChange={handleMpNameChange}
        onRoomChange={setMpRoom}
        onConnect={handleMpConnect}
        onJoinRoom={handleJoinRoom}
        onRefreshRooms={() => void mpRef.current?.refreshRooms()}
        onDisconnect={handleMpDisconnect}
        onSendChat={(text) => mpRef.current?.sendChat(text)}
      />

      {/* Right Graphics & Skid Marks Settings Panel */}
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={setSettings}
        onClearSkidMarks={() => simRef.current?.clearSkidMarks()}
      />

      {/* Top-Right Compact Zone Teleport Strip (Quick Crash Scenarios) */}
      <div className="fixed top-4 right-4 z-10 flex items-center gap-1 p-1 rounded-lg bg-[#0e1116]/82 border border-white/10">
        {tel.mapId === 'mountain' ? (
          <>
            <button
              onClick={() => simRef.current?.teleportToZone('summit')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Вершина
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('upper')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Верх
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('middle')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Середина
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('finish')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Финиш
            </button>
          </>
        ) : tel.mapId === 'canyon' ? (
          <>
            <button
              onClick={() => simRef.current?.teleportToZone('canyon_start')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Старт
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('canyon_jump')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Трамплин
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('canyon_floor')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ущелье
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('canyon_landing')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Финиш
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => simRef.current?.teleportToZone('wall')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Стена
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('bollards')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Столбы
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('ramps')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Трамплин
            </button>
            <button
              onClick={() => simRef.current?.teleportToZone('washboard')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Кочки
            </button>
          </>
        )}
      </div>

      {/* Gentle Start Cue (disappears automatically on first input) */}
      {!tel.started && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-10 pointer-events-auto">
          <button
            onClick={() => simRef.current?.startDriving()}
            className="px-6 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Начать заезд
          </button>
        </div>
      )}

      {/* Stalled Engine Notice */}
      {tel.engineStalled && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-10 pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-lg bg-[#0e1116]/90 border border-red-500/40">
          <span className="text-xs font-medium text-red-400 whitespace-nowrap">Двигатель выведен из строя</span>
          <button
            onClick={() => simRef.current?.repairInPlace()}
            className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ремонт (R)
          </button>
        </div>
      )}

      {/* Bottom-Right Speedometer & Damage Diagram */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-10 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0e1116]/82 border border-white/10">
        <div className="hidden sm:flex flex-col items-center gap-1 pr-2 border-r border-white/10">
          <DamageDiagram zones={tel.zones} steer={tel.steer} />
          <div className="flex items-center gap-1.5 text-[10px] font-mono-num text-slate-300">
            <span>{Math.round(tel.zones.overall * 100)}%</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>{tel.peakImpactG > 2 ? `${tel.peakImpactG.toFixed(0)}G` : `${tel.gForce.toFixed(1)}G`}</span>
          </div>
        </div>
        <SpeedGauge
          speedKmh={tel.speedKmh}
          rpm={tel.rpm}
          maxRpm={tel.maxRpm}
          redlineRpm={tel.redlineRpm}
          gear={tel.gear}
        />
      </div>

      {/* Collapsible Unified Bottom-Center Control Dock */}
      <div
        className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200 ${
          dockOpen ? 'translate-y-0' : 'translate-y-[calc(100%-30px)]'
        } max-w-[min(96vw,1080px)]`}
      >
        <button
          onClick={() => setDockOpen((v) => !v)}
          className="flex items-center gap-1 px-3 py-1 rounded-t-lg bg-[#0e1116]/86 border border-b-0 border-white/10 text-[11px] font-medium text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Скрыть или показать панель (H)"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Скрыть' : 'Панель'}</span>
        </button>

        <div className="flex flex-wrap lg:flex-nowrap items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#0e1116]/88 border border-white/10 shadow-2xl">
          {/* Menu Button (Cars & Items Drawer) */}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            title="Машины и предметы (M)"
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              menuOpen
                ? 'bg-amber-500 text-slate-950'
                : 'bg-white/8 text-slate-100 hover:bg-white/15'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Меню</span>
            {tel.propCount > 0 && !menuOpen && (
              <span className="font-mono-num text-[11px] opacity-75">· {tel.propCount}</span>
            )}
          </button>

          {/* Multiplayer Button */}
          <button
            type="button"
            onClick={() => {
              setMpOpen((v) => {
                if (!v) setSettingsOpen(false);
                return !v;
              });
            }}
            title="Мультиплеер"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mpOpen
                ? 'bg-amber-500 text-slate-950'
                : mpStatus === 'connected'
                  ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                  : 'bg-white/8 text-slate-200 hover:bg-white/15'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Сеть</span>
            {mpStatus === 'connected' && (
              <span className="font-mono-num text-[11px]">· {mpPlayers.length}</span>
            )}
          </button>

          {/* Settings Button */}
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((v) => {
                if (!v) setMpOpen(false);
                return !v;
              });
            }}
            title="Настройки графики и следов"
            aria-label="Настройки"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              settingsOpen
                ? 'bg-amber-500 text-slate-950'
                : 'bg-white/8 text-slate-200 hover:bg-white/15'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Настройки</span>
          </button>



          {/* Paint Swatches */}
          <div className="flex items-center gap-1 px-1" aria-label="Цвет кузова">
            {PAINT_FINISHES.map((p) => (
              <button
                key={p.id}
                onClick={() => simRef.current?.setPaint(p.id)}
                title={p.label}
                aria-label={p.label}
                className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${
                  tel.paintId === p.id ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0e1116] scale-110' : 'opacity-80 hover:opacity-100'
                }`}
                style={{ backgroundColor: p.css }}
              />
            ))}
          </div>

          <div className="w-px h-5 bg-white/10 hidden sm:block" />

          {/* Camera Mode */}
          <div className="flex items-center gap-1">
            <Camera className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-white/5">
              {CAMERA_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => simRef.current?.setCameraMode(c.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tel.cameraMode === c.id
                      ? 'bg-white/18 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="w-px h-5 bg-white/10 hidden sm:block" />

          {/* Slow-Mo Time Scale */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-white/5">
            {TIME_OPTIONS.map((t) => (
              <button
                key={t.value}
                onClick={() => simRef.current?.setTimeScale(t.value)}
                className={`px-2 py-1 text-[11px] font-mono-num font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tel.timeScale === t.value
                    ? 'bg-amber-500/25 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => simRef.current?.setShowSkeleton(!tel.showSkeleton)}
              title="Силовой каркас (B)"
              className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tel.showSkeleton
                  ? 'bg-emerald-500/25 text-emerald-300'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Каркас</span>
            </button>

            <button
              onClick={() => simRef.current?.repairInPlace()}
              title="Ремонт на месте (R)"
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Ремонт</span>
            </button>

            <button
              onClick={() => simRef.current?.resetVehicle(true)}
              title="Сбросить машину и полигон (Shift+R)"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-md transition-colors shrink-0 cursor-pointer"
              aria-label="Сбросить"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => simRef.current?.setMuted(!tel.muted)}
              title={tel.muted ? 'Включить звук' : 'Выключить звук'}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-md transition-colors shrink-0 cursor-pointer"
              aria-label="Звук"
            >
              {tel.muted ? <VolumeX className="w-3.5 h-3.5 text-slate-500" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Touch Controls (automatically shown on phones, tablets, or touch input; overridable in Settings) */}
      {showTouchControls && !placement && (
        <>
          {/* Left side: Steering buttons */}
          <div className="fixed bottom-24 left-3 z-20 flex items-center gap-2.5 select-none touch-none">
            <button
              type="button"
              onPointerDown={handleTouch('left', true)}
              onPointerUp={handleTouch('left', false)}
              onPointerCancel={handleTouch('left', false)}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Влево"
              className="w-16 h-16 rounded-2xl bg-[#0e1116]/78 border border-white/18 text-white text-2xl font-bold shadow-lg select-none touch-none active:bg-amber-500 active:text-slate-950"
            >
              ←
            </button>
            <button
              type="button"
              onPointerDown={handleTouch('right', true)}
              onPointerUp={handleTouch('right', false)}
              onPointerCancel={handleTouch('right', false)}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Вправо"
              className="w-16 h-16 rounded-2xl bg-[#0e1116]/78 border border-white/18 text-white text-2xl font-bold shadow-lg select-none touch-none active:bg-amber-500 active:text-slate-950"
            >
              →
            </button>
          </div>

          {/* Right side: Pedals + Handbrake / Nitro */}
          <div className="fixed bottom-32 right-3 z-20 flex flex-col items-end gap-2 select-none touch-none">
            <div className="flex items-center gap-2">
              {tel.vehicles.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    simRef.current?.selectVehicleAt((tel.activeVehicleIndex + 1) % tel.vehicles.length)
                  }
                  className="px-3 h-10 rounded-xl bg-[#0e1116]/78 border border-white/15 text-slate-100 text-xs font-semibold shadow-lg select-none touch-none active:bg-white/20"
                >
                  Авто
                </button>
              )}
              <button
                type="button"
                aria-pressed={grabActive}
                onPointerDown={(e) => {
                  e.preventDefault();
                  simRef.current?.setGrabActive(!grabActive);
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`px-3 h-10 rounded-xl border text-xs font-semibold shadow-lg select-none touch-none transition-colors ${
                  grabActive
                    ? 'bg-emerald-500 border-emerald-200/70 text-slate-950'
                    : 'bg-[#0e1116]/78 border-white/15 text-slate-100 active:bg-emerald-500/80 active:text-slate-950'
                }`}
              >
                {grabActive ? 'Захват: вкл' : 'Захват'}
              </button>
              <button
                type="button"
                onPointerDown={handleTouch('handbrake', true)}
                onPointerUp={handleTouch('handbrake', false)}
                onPointerCancel={handleTouch('handbrake', false)}
                onContextMenu={(e) => e.preventDefault()}
                className="px-3 h-10 rounded-xl bg-[#0e1116]/78 border border-white/15 text-slate-100 text-xs font-semibold shadow-lg select-none touch-none active:bg-red-500/80 active:text-white"
              >
                Ручник
              </button>
              <button
                type="button"
                onPointerDown={handleTouch('boost', true)}
                onPointerUp={handleTouch('boost', false)}
                onPointerCancel={handleTouch('boost', false)}
                onContextMenu={(e) => e.preventDefault()}
                className="px-3 h-10 rounded-xl bg-sky-600/80 border border-sky-300/30 text-white text-xs font-semibold shadow-lg select-none touch-none active:bg-sky-400 active:text-slate-950"
              >
                Нитро
              </button>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onPointerDown={handleTouch('brake', true)}
                onPointerUp={handleTouch('brake', false)}
                onPointerCancel={handleTouch('brake', false)}
                onContextMenu={(e) => e.preventDefault()}
                className="w-16 h-16 rounded-2xl bg-red-600/82 border border-red-300/30 text-white text-xs font-bold shadow-lg select-none touch-none active:bg-red-500"
              >
                Тормоз
              </button>
              <button
                type="button"
                onPointerDown={handleTouch('throttle', true)}
                onPointerUp={handleTouch('throttle', false)}
                onPointerCancel={handleTouch('throttle', false)}
                onContextMenu={(e) => e.preventDefault()}
                className="w-[74px] h-16 rounded-2xl bg-amber-500/88 border border-amber-200/35 text-slate-950 text-sm font-bold shadow-lg select-none touch-none active:bg-amber-400"
              >
                Газ
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
