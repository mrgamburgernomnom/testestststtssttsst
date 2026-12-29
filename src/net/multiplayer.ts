
import { PropKind, PropSpawnMode } from '../sim/propsCatalog';
import { MapId, VehicleId } from '../sim/types';

const SERVER_HTTP_URL = 'https://testestststtssttsst.onrender.com';
const SERVER_WS_URL = 'wss://testestststtssttsst.onrender.com/ws';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export type RegionCode = 'EU' | 'NA' | 'SA' | 'AS' | 'AF' | 'OC' | 'GL';

export const REGION_LABELS: Record<RegionCode, string> = {
  EU: 'Европа',
  NA: 'Сев. Америка',
  SA: 'Юж. Америка',
  AS: 'Азия',
  AF: 'Африка',
  OC: 'Океания',
  GL: 'Весь мир',
};

const SA_CITIES =
  /Argentina|Buenos_Aires|Sao_Paulo|Bogota|Lima|Santiago|Caracas|Montevideo|La_Paz|Asuncion|Guayaquil|Cayenne|Paramaribo|Recife|Fortaleza|Belem|Manaus|Cuiaba|Bahia|Maceio|Cordoba|Mendoza/i;

export function detectClientRegion(): RegionCode {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.startsWith('Europe/')) return 'EU';
    if (tz.startsWith('Asia/')) return 'AS';
    if (tz.startsWith('Africa/')) return 'AF';
    if (tz.startsWith('Australia/') || tz.startsWith('Pacific/')) return 'OC';
    if (tz.startsWith('America/')) {
      return SA_CITIES.test(tz) ? 'SA' : 'NA';
    }
  } catch {
    // ignore
  }
  return 'GL';
}

const CYR_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function slugifyRoomId(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (!lower) return 'main';
  let out = '';
  for (const ch of lower) {
    if (ch in CYR_MAP) {
      out += CYR_MAP[ch];
    } else if (/[a-z0-9_-]/.test(ch)) {
      out += ch;
    } else if (/\s/.test(ch)) {
      out += '-';
    }
  }
  const clean = out.replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  return clean || 'main';
}

export interface NetCarState {
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  avx: number;
  avy: number;
  avz: number;
  wc: [number, number, number, number];
  ws: [number, number, number, number];
  wst: [number, number, number, number];
  brake: boolean;
  reverse: boolean;
  damage: number;
  engineDamage: number;
  stalled: boolean;
  deform?: number[];
}

export interface NetPlayerInfo {
  id: string;
  name: string;
  vehicleId: VehicleId;
  paintId: string;
  region?: RegionCode;
  slotIndex: number;
  state: NetCarState | null;
}

export interface NetRoomSummary {
  id: string;
  title: string;
  mapId: MapId;
  count: number;
  max: number;
  regions: RegionCode[];
  hostName: string;
  players: Array<{ name: string; vehicleId: VehicleId; region: RegionCode }>;
  createdAt: number;
}

export interface FriendEntry {
  username: string;
  isOnline: boolean;
  currentRoomId: string | null;
  currentRoomTitle: string | null;
}

export interface UserProfile {
  username: string;
  friends: FriendEntry[];
  incomingRequests: string[];
}

export interface NetPropEntry {
  id: string;
  kind: PropKind;
  mode: PropSpawnMode;
  x: number;
  z: number;
  yaw: number;
  mass: number;
  ownerId: string;
}

export interface NetChatEntry {
  id: string;
  playerId: string;
  name: string;
  text: string;
  at: number;
}

export interface NetCarImpact {
  fromId: string;
  fromMass: number;
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  speed: number;
}

export interface MultiplayerCallbacks {
  onStatus?: (status: ConnectionStatus, error?: string | null) => void;
  onPing?: (rttMs: number) => void;
  onRoomsUpdate?: (rooms: NetRoomSummary[]) => void;
  onProfileUpdate?: (profile: UserProfile) => void;
  onFriendNotice?: (msg: string, isError?: boolean) => void;
  onRoomInit?: (data: {
    roomId: string;
    title: string;
    mapId: MapId;
    selfId: string;
    slotIndex: number;
    players: NetPlayerInfo[];
    props: NetPropEntry[];
    chat: NetChatEntry[];
  }) => void;
  onRoomMapChange?: (mapId: MapId) => void;
  onPlayerJoined?: (player: NetPlayerInfo) => void;
  onPlayerUpdated?: (data: {
    id: string;
    name: string;
    vehicleId: VehicleId;
    paintId: string;
    region?: RegionCode;
  }) => void;
  onPlayerLeft?: (id: string) => void;
  onCarState?: (id: string, state: NetCarState) => void;
  onCarRepair?: (id: string) => void;
  onCarImpact?: (impact: NetCarImpact) => void;
  onPropSpawn?: (prop: NetPropEntry) => void;
  onPropClear?: (byId: string) => void;
  onChatMsg?: (entry: NetChatEntry) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private lobbyWs: WebSocket | null = null;
  private lobbyOpen = false;
  private lobbyRetryTimer = 0;
  private status: ConnectionStatus = 'disconnected';
  private wantedRoom = 'main';
  private wantedTitle = 'main';
  private wantedMapId: MapId = 'proving';
  private playerName = 'Пилот';
  private authToken: string | null = null;
  private vehicleId: VehicleId = 'herbst1934';
  private paintId = 'forest';
  private region: RegionCode = detectClientRegion();
  private selfId: string | null = null;
  private intentionallyClosed = true;
  private reconnectAttempts = 0;
  private reconnectTimer = 0;
  private pingTimer = 0;
  private callbacks: MultiplayerCallbacks;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
    this.authToken = null;
    try {
      localStorage.removeItem('polygon_auth_token');
    } catch {
      // ignore
    }
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getSelfId(): string | null {
    return this.selfId;
  }

  public getRoomId(): string {
    return this.wantedRoom;
  }

  public getRegion(): RegionCode {
    return this.region;
  }

  public getAuthToken(): string | null {
    return this.authToken;
  }

  private getActiveAuthSocket(): WebSocket | null {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return this.ws;
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) return this.lobbyWs;
    return null;
  }

  private sendAuthToAllSockets(payload: unknown): void {
    const raw = JSON.stringify(payload);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(raw);
    }
    if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
      this.lobbyWs.send(raw);
    }
  }

  public async verifyToken(token: string): Promise<UserProfile | null> {
    if (!token) return null;
    try {
      const res = await fetch(`${SERVER_HTTP_URL}/api/auth/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        if (this.authToken === token) this.authToken = null;
        return null;
      }
      const data = (await res.json().catch(() => ({}))) as { profile?: UserProfile };
      if (data.profile) {
        this.authToken = token;
        this.sendAuthToAllSockets({ type: 'auth:bind', token });
        return data.profile;
      }
    } catch {
      // ignore
    }
    return null;
  }

  public async register(username: string, password: string): Promise<{ profile?: UserProfile; error?: string }> {
    try {
      const res = await fetch(`${SERVER_HTTP_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; profile?: UserProfile; error?: string };
      if (!res.ok || !data.token || !data.profile) {
        return { error: data.error || 'Ошибка регистрации.' };
      }
      this.authToken = data.token;
      this.sendAuthToAllSockets({ type: 'auth:bind', token: data.token });
      return { profile: data.profile };
    } catch {
      return { error: 'Не удалось подключиться к серверу.' };
    }
  }

  public async login(username: string, password: string): Promise<{ profile?: UserProfile; error?: string }> {
    try {
      const res = await fetch(`${SERVER_HTTP_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; profile?: UserProfile; error?: string };
      if (!res.ok || !data.token || !data.profile) {
        return { error: data.error || 'Неверный логин или пароль.' };
      }
      this.authToken = data.token;
      this.sendAuthToAllSockets({ type: 'auth:bind', token: data.token });
      return { profile: data.profile };
    } catch {
      return { error: 'Не удалось подключиться к серверу.' };
    }
  }

  public logout(): void {
    const token = this.authToken;
    this.authToken = null;
    try {
      localStorage.removeItem('polygon_auth_token');
    } catch {
      // ignore
    }
    this.sendAuthToAllSockets({ type: 'auth:unbind' });
    if (token) {
      void fetch(`${SERVER_HTTP_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {
        // ignore
      });
    }
  }

  public addFriend(friendName: string): void {
    const socket = this.getActiveAuthSocket();
    if (socket) {
      socket.send(JSON.stringify({ type: 'friend:add', friendName }));
    }
  }

  public acceptFriend(friendName: string): void {
    const socket = this.getActiveAuthSocket();
    if (socket) {
      socket.send(JSON.stringify({ type: 'friend:accept', friendName }));
    }
  }

  public removeFriend(friendName: string): void {
    const socket = this.getActiveAuthSocket();
    if (socket) {
      socket.send(JSON.stringify({ type: 'friend:remove', friendName }));
    }
  }

  public setLobbyOpen(open: boolean): void {
    this.lobbyOpen = open;
    if (open) {
      void this.refreshRooms();
      if (this.status === 'disconnected') {
        this.openLobbySocket();
      } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'lobby:subscribe' });
      }
    } else {
      this.closeLobbySocket();
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'lobby:unsubscribe' });
      }
    }
  }

  public async refreshRooms(): Promise<void> {
    try {
      const res = await fetch(`${SERVER_HTTP_URL}/api/rooms`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { rooms?: NetRoomSummary[] };
      if (Array.isArray(data.rooms)) {
        this.callbacks.onRoomsUpdate?.(data.rooms);
      }
    } catch {
      // ignore
    }
  }

  private openLobbySocket(): void {
    if (!this.lobbyOpen || this.lobbyWs || this.status !== 'disconnected') return;
    const url = SERVER_WS_URL;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      return;
    }
    this.lobbyWs = ws;

    ws.onopen = () => {
      if (this.lobbyWs !== ws) return;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'lobby:subscribe' }));
        if (this.authToken) {
          ws.send(JSON.stringify({ type: 'auth:bind', token: this.authToken }));
        }
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'rooms:list' && Array.isArray(msg.rooms)) {
          this.callbacks.onRoomsUpdate?.(msg.rooms as NetRoomSummary[]);
        } else if (msg.type === 'auth:profile' && msg.profile && this.authToken) {
          this.callbacks.onProfileUpdate?.(msg.profile as UserProfile);
        } else if (msg.type === 'friend:error') {
          this.callbacks.onFriendNotice?.(String(msg.message ?? 'Ошибка'), true);
        } else if (msg.type === 'friend:success') {
          this.callbacks.onFriendNotice?.(String(msg.message ?? 'Успешно'), false);
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (this.lobbyWs === ws) {
        this.lobbyWs = null;
        if (this.lobbyOpen && this.status === 'disconnected') {
          window.clearTimeout(this.lobbyRetryTimer);
          this.lobbyRetryTimer = window.setTimeout(() => this.openLobbySocket(), 2500);
        }
      }
    };

    ws.onerror = () => {};
  }

  private closeLobbySocket(): void {
    window.clearTimeout(this.lobbyRetryTimer);
    this.lobbyRetryTimer = 0;
    if (this.lobbyWs) {
      this.lobbyWs.onopen = null;
      this.lobbyWs.onmessage = null;
      this.lobbyWs.onclose = null;
      this.lobbyWs.onerror = null;
      try {
        this.lobbyWs.close();
      } catch {
        // ignore
      }
      this.lobbyWs = null;
    }
  }

  public connect(
    roomId: string,
    name: string,
    vehicleId: VehicleId,
    paintId: string,
    mapId: MapId = 'proving',
    title?: string,
  ): void {
    const cleanId = slugifyRoomId(roomId);
    this.wantedRoom = cleanId;
    this.wantedTitle = (title ?? roomId).trim().slice(0, 28) || cleanId;
    this.wantedMapId = mapId;
    this.playerName = name.trim().slice(0, 20) || 'Пилот';
    this.vehicleId = vehicleId;
    this.paintId = paintId;
    this.intentionallyClosed = false;
    this.reconnectAttempts = 0;
    this.closeLobbySocket();
    this.clearTimers();
    this.closeSocket();
    this.openSocket(false);
  }

  public disconnect(): void {
    this.intentionallyClosed = true;
    this.selfId = null;
    this.clearTimers();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'room:leave' }));
      } catch {
        // ignore
      }
    }
    this.closeSocket();
    this.setStatus('disconnected', null);
    if (this.lobbyOpen) {
      this.openLobbySocket();
      void this.refreshRooms();
    }
  }

  private setStatus(next: ConnectionStatus, error?: string | null): void {
    this.status = next;
    this.callbacks.onStatus?.(next, error ?? null);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
    }
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
  }

  private closeSocket(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private openSocket(isReconnect: boolean): void {
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting', null);
    const url = SERVER_WS_URL;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect('Не удалось открыть WebSocket соединение.');
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      if (this.authToken) {
        ws.send(JSON.stringify({ type: 'auth:bind', token: this.authToken }));
      }
      this.send({
        type: 'room:join',
        roomId: this.wantedRoom,
        title: this.wantedTitle,
        mapId: this.wantedMapId,
        name: this.playerName,
        vehicleId: this.vehicleId,
        paintId: this.paintId,
        region: this.region,
      });
      if (this.lobbyOpen) {
        this.send({ type: 'lobby:subscribe' });
      }
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', t: Date.now() });
      }, 3500);
      this.send({ type: 'ping', t: Date.now() });
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const type = String(msg.type ?? '');

      if (type === 'pong') {
        const rtt = Math.max(0, Math.round(Date.now() - Number(msg.t ?? Date.now())));
        this.callbacks.onPing?.(rtt);
      } else if (type === 'auth:profile' && msg.profile && this.authToken) {
        this.callbacks.onProfileUpdate?.(msg.profile as UserProfile);
      } else if (type === 'friend:error') {
        this.callbacks.onFriendNotice?.(String(msg.message ?? 'Ошибка'), true);
      } else if (type === 'friend:success') {
        this.callbacks.onFriendNotice?.(String(msg.message ?? 'Успешно'), false);
      } else if (type === 'rooms:list' && Array.isArray(msg.rooms)) {
        this.callbacks.onRoomsUpdate?.(msg.rooms as NetRoomSummary[]);
      } else if (type === 'room:error') {
        this.intentionallyClosed = true;
        this.setStatus('disconnected', String(msg.message ?? 'Ошибка входа в комнату.'));
        this.clearTimers();
        this.closeSocket();
        if (this.lobbyOpen) this.openLobbySocket();
      } else if (type === 'room:init') {
        this.selfId = String(msg.selfId ?? '');
        this.setStatus('connected', null);
        const initMap = (msg.mapId === 'mountain' || msg.mapId === 'canyon' ? msg.mapId : 'proving') as MapId;
        this.callbacks.onRoomInit?.({
          roomId: String(msg.roomId ?? this.wantedRoom),
          title: String(msg.title ?? this.wantedRoom),
          mapId: initMap,
          selfId: this.selfId,
          slotIndex: Number(msg.slotIndex ?? 0),
          players: Array.isArray(msg.players) ? (msg.players as NetPlayerInfo[]) : [],
          props: Array.isArray(msg.props) ? (msg.props as NetPropEntry[]) : [],
          chat: Array.isArray(msg.chat) ? (msg.chat as NetChatEntry[]) : [],
        });
      } else if (type === 'room:map') {
        const nextMap = (msg.mapId === 'mountain' || msg.mapId === 'canyon' ? msg.mapId : 'proving') as MapId;
        this.wantedMapId = nextMap;
        this.callbacks.onRoomMapChange?.(nextMap);
      } else if (type === 'player:joined' && msg.player) {
        this.callbacks.onPlayerJoined?.(msg.player as NetPlayerInfo);
      } else if (type === 'player:updated') {
        this.callbacks.onPlayerUpdated?.({
          id: String(msg.id ?? ''),
          name: String(msg.name ?? ''),
          vehicleId: String(msg.vehicleId ?? 'herbst1934') as VehicleId,
          paintId: String(msg.paintId ?? 'forest'),
          region: (msg.region as RegionCode | undefined) ?? 'GL',
        });
      } else if (type === 'player:left') {
        this.callbacks.onPlayerLeft?.(String(msg.id ?? ''));
      } else if (type === 'car:state') {
        this.callbacks.onCarState?.(String(msg.id ?? ''), msg as unknown as NetCarState);
      } else if (type === 'car:repair') {
        this.callbacks.onCarRepair?.(String(msg.id ?? ''));
      } else if (type === 'car:impact') {
        this.callbacks.onCarImpact?.(msg as unknown as NetCarImpact);
      } else if (type === 'prop:spawn' && msg.prop) {
        this.callbacks.onPropSpawn?.(msg.prop as NetPropEntry);
      } else if (type === 'prop:clear') {
        this.callbacks.onPropClear?.(String(msg.byId ?? ''));
      } else if (type === 'chat:msg' && msg.entry) {
        this.callbacks.onChatMsg?.(msg.entry as NetChatEntry);
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearTimers();
      this.ws = null;
      this.selfId = null;
      if (!this.intentionallyClosed) {
        this.scheduleReconnect('Соединение потеряно, переподключение…');
      }
    };

    ws.onerror = () => {};
  }

  private scheduleReconnect(errMsg: string): void {
    this.reconnectAttempts++;
    const delay = Math.min(8000, 800 * Math.pow(1.6, this.reconnectAttempts - 1));
    this.setStatus('reconnecting', errMsg);
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.intentionallyClosed) this.openSocket(true);
    }, delay);
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public updatePlayer(data: { name?: string; vehicleId?: VehicleId; paintId?: string }): void {
    if (data.name !== undefined) this.playerName = data.name;
    if (data.vehicleId !== undefined) this.vehicleId = data.vehicleId;
    if (data.paintId !== undefined) this.paintId = data.paintId;
    if (this.status === 'connected') {
      this.send({ type: 'player:update', ...data, region: this.region });
    }
  }

  public sendRoomMap(mapId: MapId): void {
    this.wantedMapId = mapId;
    if (this.status !== 'connected') return;
    this.send({ type: 'room:map', mapId });
  }

  public sendCarState(state: NetCarState): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'car:state', ...state });
  }

  public sendRepair(): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'car:repair' });
  }

  public sendCarImpact(payload: {
    targetId: string;
    fromMass: number;
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    ny: number;
    nz: number;
    speed: number;
  }): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'car:impact', ...payload });
  }

  public sendPropSpawn(data: {
    kind: PropKind;
    mode: PropSpawnMode;
    x: number;
    z: number;
    yaw: number;
    mass: number;
  }): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'prop:spawn', ...data });
  }

  public sendPropClear(): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'prop:clear' });
  }

  public sendChat(text: string): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'chat:msg', text });
  }

  public dispose(): void {
    this.lobbyOpen = false;
    this.closeLobbySocket();
    this.disconnect();
  }
}

