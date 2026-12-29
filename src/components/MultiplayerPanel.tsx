import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ConnectionStatus,
  FriendEntry,
  NetChatEntry,
  NetPlayerInfo,
  NetRoomSummary,
  REGION_LABELS,
  RegionCode,
  slugifyRoomId,
  UserProfile,
} from '../net/multiplayer';
import { MapId, PAINT_FINISHES } from '../sim/types';
import { VEHICLE_SPECS } from '../sim/vehicles';

interface MultiplayerPanelProps {
  open: boolean;
  onClose: () => void;
  status: ConnectionStatus;
  error: string | null;
  pingMs: number | null;
  roomId: string;
  roomTitle: string;
  roomMapId: MapId;
  localRegion: RegionCode;
  playerName: string;
  selfId: string | null;
  players: NetPlayerInfo[];
  rooms: NetRoomSummary[];
  chat: NetChatEntry[];
  userProfile: UserProfile | null;
  authClient: {
    register: (u: string, p: string) => Promise<{ profile?: UserProfile; error?: string }>;
    login: (u: string, p: string) => Promise<{ profile?: UserProfile; error?: string }>;
    logout: () => void;
    addFriend: (n: string) => void;
    acceptFriend: (n: string) => void;
    removeFriend: (n: string) => void;
  };
  onNameChange: (name: string) => void;
  onRoomChange: (roomInput: string) => void;
  onConnect: () => void;
  onJoinRoom: (roomId: string, title: string, mapId: MapId) => void;
  onRefreshRooms: () => void;
  onDisconnect: () => void;
  onSendChat: (text: string) => void;
}

const MAP_LABELS: Record<MapId, string> = {
  proving: 'Полигон',
  mountain: 'Горный спуск',
  canyon: 'Каньон',
};

export default function MultiplayerPanel({
  open,
  onClose,
  status,
  error,
  pingMs,
  roomId,
  roomTitle,
  roomMapId,
  localRegion,
  playerName,
  selfId,
  players,
  rooms,
  chat,
  userProfile,
  authClient,
  onNameChange,
  onRoomChange,
  onConnect,
  onJoinRoom,
  onRefreshRooms,
  onDisconnect,
  onSendChat,
}: MultiplayerPanelProps) {
  const [activeTab, setActiveTab] = useState<'rooms' | 'friends'>('rooms');
  const [chatInput, setChatInput] = useState('');
  const [roomSearch, setRoomSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Auth form state
  const [isRegistering, setIsRegistering] = useState(false);
  const [authUsername, setAuthUsername] = useState(playerName);
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Friend add state
  const [friendInput, setFriendInput] = useState('');
  const [friendNotice, setFriendNotice] = useState<string | null>(null);

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        r.hostName.toLowerCase().includes(q) ||
        MAP_LABELS[r.mapId]?.toLowerCase().includes(q) ||
        r.regions.some((reg) => (REGION_LABELS[reg] ?? '').toLowerCase().includes(q)),
    );
  }, [rooms, roomSearch]);

  const totalGlobalPlayers = useMemo(() => rooms.reduce((acc, r) => acc + r.count, 0), [rooms]);

  if (!open) return null;

  const isConnected = status === 'connected';
  const isBusy = status === 'connecting' || status === 'reconnecting';

  const handleCopyInvite = () => {
    const cleanRoom = slugifyRoomId(roomId);
    const url = new URL(window.location.href);
    url.searchParams.set('room', cleanRoom);
    navigator.clipboard?.writeText(url.toString()).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleCreateQuickRoom = () => {
    const code = `arena-${Math.floor(100 + Math.random() * 899)}`;
    onRoomChange(code);
    onJoinRoom(code, code, roomMapId);
  };

  const handleRefresh = () => {
    setRefreshing(true);
    onRefreshRooms();
    window.setTimeout(() => setRefreshing(false), 500);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    const u = authUsername.trim();
    const p = authPassword;
    if (u.length < 2 || p.length < 4) {
      setAuthError('Имя от 2 симв., пароль от 4 симв.');
      return;
    }
    if (p.length > 128) {
      setAuthError('Пароль не длиннее 128 символов.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = isRegistering
        ? await authClient.register(u, p)
        : await authClient.login(u, p);
      if (res.error) {
        setAuthError(res.error);
      } else {
        const finalName = res.profile?.username || u;
        onNameChange(finalName);
        setAuthUsername(finalName);
        setAuthPassword('');
        setAuthError(null);
        setIsRegistering(false);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    authClient.logout();
    setIsRegistering(false);
    setAuthPassword('');
    setAuthError(null);
  };

  const handleAddFriendSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = friendInput.trim();
    if (!name) return;
    authClient.addFriend(name);
    setFriendInput('');
    setFriendNotice(`Запрос отправлен ${name}`);
    window.setTimeout(() => setFriendNotice(null), 3000);
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    onSendChat(text);
    setChatInput('');
  };

  return (
    <aside
      className="fixed top-16 right-4 bottom-24 z-30 w-[336px] max-w-[calc(100vw-2rem)] flex flex-col rounded-xl bg-[#0e1116]/94 border border-white/12 shadow-2xl overflow-hidden"
      aria-label="Мультиплеер"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-sm font-semibold text-white truncate">Мультиплеер</span>
          {isConnected && (
            <span className="font-mono-num text-[11px] text-emerald-400 shrink-0">
              · {players.length}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer shrink-0"
          aria-label="Закрыть"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs: Комнаты / Друзья */}
      <div className="flex items-center border-b border-white/10 bg-white/[0.02]">
        <button
          type="button"
          onClick={() => setActiveTab('rooms')}
          className={`flex-1 py-2 text-xs font-medium text-center transition-colors cursor-pointer ${
            activeTab === 'rooms'
              ? 'text-amber-400 border-b-2 border-amber-400 bg-white/5'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Комнаты ({rooms.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('friends')}
          className={`flex-1 py-2 text-xs font-medium text-center transition-colors cursor-pointer relative ${
            activeTab === 'friends'
              ? 'text-amber-400 border-b-2 border-amber-400 bg-white/5'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>Друзья</span>
          {userProfile && userProfile.incomingRequests.length > 0 && (
            <span className="absolute top-1.5 right-6 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
              {userProfile.incomingRequests.length}
            </span>
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-3">
        {/* Account / Auth section at top */}
        <div className="rounded-lg bg-white/[0.04] border border-white/10 p-2.5 flex flex-col gap-2">
          {userProfile ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] text-slate-400">Аккаунт</span>
                <span className="text-xs font-semibold text-emerald-400 truncate">
                  {userProfile.username}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-red-500/20 text-slate-200 hover:text-red-200 text-[11px] font-medium transition-colors cursor-pointer shrink-0"
              >
                Выйти
              </button>
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300 font-medium">
                  {isRegistering ? 'Регистрация аккаунта' : 'Вход в аккаунт'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering((prev) => !prev);
                    setAuthError(null);
                  }}
                  className="text-amber-400 hover:text-amber-300 text-[10px] cursor-pointer"
                >
                  {isRegistering ? 'Уже есть аккаунт?' : 'Создать новый'}
                </button>
              </div>
              <input
                type="text"
                value={authUsername}
                maxLength={20}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setAuthUsername(e.target.value)}
                placeholder="Имя пользователя"
                className="px-2.5 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
              />
              <input
                type="password"
                value={authPassword}
                maxLength={128}
                autoComplete={isRegistering ? 'new-password' : 'current-password'}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Пароль (от 4 симв.)"
                className="px-2.5 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
              />
              {authError && <span className="text-[10px] text-red-400 leading-snug">{authError}</span>}
              <button
                type="submit"
                disabled={authBusy}
                className="py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
              >
                {authBusy ? 'Подождите...' : isRegistering ? 'Зарегистрироваться и войти' : 'Войти'}
              </button>
            </form>
          )}
        </div>

        {/* Tab 1: Rooms */}
        {activeTab === 'rooms' && (
          <>
            {/* Global Room Browser (visible when not inside a room) */}
            {!isConnected && !isBusy && (
              <>
                <div className="border-t border-white/10 pt-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span className="text-[11px] font-semibold text-slate-200 truncate">
                        Все комнаты · Весь мир
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {totalGlobalPlayers > 0 && (
                        <span className="font-mono-num text-[10px] text-slate-400">
                          {totalGlobalPlayers} в сети
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={handleRefresh}
                        title="Обновить список комнат"
                        className="p-1 rounded-md bg-white/6 hover:bg-white/14 text-slate-300 hover:text-white transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {rooms.length > 3 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={roomSearch}
                        onChange={(e) => setRoomSearch(e.target.value)}
                        placeholder="Поиск комнаты, карты или региона…"
                        className="w-full pl-7 pr-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
                      />
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {filteredRooms.length === 0 ? (
                      <div className="rounded-lg bg-white/[0.03] border border-white/8 p-3 text-center flex flex-col items-center gap-2">
                        <span className="text-[11px] text-slate-400 leading-snug">
                          {rooms.length === 0
                            ? 'Активных комнат пока нет. Создайте комнату — её сразу увидят игроки на любом континенте.'
                            : 'По вашему запросу комнаты не найдены.'}
                        </span>
                        {rooms.length === 0 && (
                          <button
                            type="button"
                            onClick={handleCreateQuickRoom}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-[11px] font-medium transition-colors cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            Быстрая комната
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredRooms.map((r) => {
                        const isFull = r.count >= r.max;
                        const regionText = r.regions
                          .map((reg) => REGION_LABELS[reg] ?? 'Весь мир')
                          .join(' · ');
                        const pilotNames = r.players.map((p) => p.name).slice(0, 3).join(', ');
                        const moreCount = Math.max(0, r.players.length - 3);
                        return (
                          <div
                            key={r.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/[0.045] hover:bg-white/[0.08] border border-white/10 transition-colors"
                          >
                            <div className="flex flex-col min-w-0 gap-0.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-semibold text-white truncate">
                                  {r.title}
                                </span>
                                {r.title !== r.id && (
                                  <span className="font-mono-num text-[10px] text-slate-500 truncate">
                                    #{r.id}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-400 truncate">
                                <span className="text-amber-300/90">{MAP_LABELS[r.mapId] ?? r.mapId}</span>
                                <span aria-hidden="true">·</span>
                                <span className="text-sky-300/90 truncate">{regionText}</span>
                              </div>
                              <span className="text-[10px] text-slate-500 truncate">
                                {pilotNames}
                                {moreCount > 0 ? ` +${moreCount}` : ''}
                              </span>
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className="font-mono-num text-[11px] text-slate-300">
                                {r.count}/{r.max}
                              </span>
                              <button
                                type="button"
                                disabled={isFull}
                                onClick={() => onJoinRoom(r.id, r.title, r.mapId)}
                                className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 disabled:bg-white/10 disabled:text-slate-500 text-slate-950 text-[11px] font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                              >
                                {isFull ? 'Полная' : 'Войти'}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Create or join specific room */}
                <div className="border-t border-white/10 pt-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Создать или войти по названию</span>
                    <button
                      type="button"
                      onClick={handleCreateQuickRoom}
                      className="text-amber-400 hover:text-amber-300 text-[11px] font-medium cursor-pointer"
                    >
                      Случайная
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={roomId}
                      maxLength={28}
                      onChange={(e) => onRoomChange(e.target.value)}
                      placeholder="main или Дрифт-арена"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
                    />
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      title="Скопировать ссылку-приглашение"
                      className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors cursor-pointer shrink-0"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={onConnect}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Создать / Войти в комнату</span>
                  </button>
                </div>
              </>
            )}

            {/* Active connection info & disconnect */}
            {(isConnected || isBusy) && (
              <div className="flex flex-col gap-2 border-t border-white/10 pt-2.5">
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/[0.045] border border-white/10">
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-semibold text-white truncate">{roomTitle || roomId}</span>
                    <span className="text-[10px] text-slate-400 truncate">
                      #{roomId} · {MAP_LABELS[roomMapId]}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    title="Скопировать ссылку-приглашение"
                    className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors cursor-pointer shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onDisconnect}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-red-500/25 border border-white/10 hover:border-red-500/40 text-slate-100 hover:text-red-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{isBusy ? 'Отмена' : 'Выйти из комнаты'}</span>
                </button>
              </div>
            )}
          </>
        )}

        {/* Tab 2: Friends */}
        {activeTab === 'friends' && (
          <div className="flex flex-col gap-3">
            {userProfile ? (
              <>
                <form onSubmit={handleAddFriendSubmit} className="flex flex-col gap-1.5">
                  <span className="text-[11px] text-slate-400">Добавить друга по нику</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={friendInput}
                      maxLength={20}
                      onChange={(e) => setFriendInput(e.target.value)}
                      placeholder="Имя пилота…"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
                    />
                    <button
                      type="submit"
                      className="p-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer shrink-0"
                      title="Добавить в друзья"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {friendNotice && <span className="text-[10px] text-emerald-400">{friendNotice}</span>}
                </form>

                {/* Incoming Requests */}
                {userProfile.incomingRequests.length > 0 && (
                  <div className="flex flex-col gap-1.5 border-t border-white/10 pt-2.5">
                    <span className="text-[11px] font-semibold text-amber-400">Входящие заявки</span>
                    <div className="flex flex-col gap-1">
                      {userProfile.incomingRequests.map((reqName) => (
                        <div
                          key={reqName}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs"
                        >
                          <span className="text-white font-medium truncate">{reqName}</span>
                          <button
                            type="button"
                            onClick={() => authClient.acceptFriend(reqName)}
                            className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                          >
                            Принять
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Friends List */}
                <div className="flex flex-col gap-1.5 border-t border-white/10 pt-2.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Список друзей</span>
                    <span className="font-mono-num">{userProfile.friends.length}</span>
                  </div>
                  <div className="flex flex-col gap-1 max-h-56 overflow-y-auto">
                    {userProfile.friends.length === 0 ? (
                      <span className="text-[11px] text-slate-500 text-center py-4">
                        У вас пока нет друзей в списке
                      </span>
                    ) : (
                      userProfile.friends.map((f: FriendEntry) => (
                        <div
                          key={f.username}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/5 border border-white/8 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                f.isOnline ? 'bg-emerald-400' : 'bg-slate-600'
                              }`}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="text-slate-100 font-medium truncate">{f.username}</span>
                              <span className="text-[10px] text-slate-400 truncate">
                                {f.isOnline
                                  ? f.currentRoomId
                                    ? `В комнате: ${f.currentRoomTitle || f.currentRoomId}`
                                    : 'В сети'
                                  : 'Не в сети'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {f.isOnline && f.currentRoomId && (
                              <button
                                type="button"
                                onClick={() => onJoinRoom(f.currentRoomId!, f.currentRoomTitle || f.currentRoomId!, 'proving')}
                                className="px-2 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[10px] font-medium transition-colors cursor-pointer"
                              >
                                К другу
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => authClient.removeFriend(f.username)}
                              className="p-1 text-slate-500 hover:text-red-400 transition-colors cursor-pointer"
                              title="Удалить из друзей"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-lg bg-white/[0.03] border border-white/8 p-4 text-center flex flex-col items-center gap-2">
                <span className="text-xs text-slate-300 font-medium">Требуется авторизация</span>
                <span className="text-[11px] text-slate-400 leading-snug">
                  Войдите или зарегистрируйтесь в аккаунте сверху, чтобы добавлять друзей и видеть их статус.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Status line */}
        <div className="flex items-center justify-between text-[11px] px-1 border-t border-white/10 pt-2.5">
          <span className="flex items-center gap-1.5 text-slate-400">
            {isConnected ? (
              <>
                <Wifi className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-300">В сети · глобальный сервер</span>
              </>
            ) : isBusy ? (
              <>
                <Wifi className="w-3 h-3 text-amber-400 animate-pulse" />
                <span className="text-amber-300">
                  {status === 'reconnecting' ? 'Переподключение…' : 'Подключение…'}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="w-3 h-3 text-slate-500" />
                <span>Не в комнате</span>
              </>
            )}
          </span>
          {isConnected && pingMs !== null && (
            <span
              className={`font-mono-num ${
                pingMs < 90 ? 'text-emerald-400' : pingMs < 190 ? 'text-amber-300' : 'text-orange-300'
              }`}
            >
              {pingMs} мс
            </span>
          )}
        </div>

        {error && (
          <p className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/25 rounded-lg px-2.5 py-1.5">
            {error}
          </p>
        )}

        {/* Connected players list */}
        {isConnected && (
          <>
            <div className="border-t border-white/10 pt-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                <span>Игроки в комнате</span>
                <span className="font-mono-num">{players.length}/10</span>
              </div>
              <div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
                {players.map((p) => {
                  const isSelf = p.id === selfId;
                  const paint = PAINT_FINISHES.find((pf) => pf.id === p.paintId) ?? PAINT_FINISHES[0];
                  const carName = VEHICLE_SPECS[p.vehicleId]?.name ?? p.vehicleId;
                  const regLabel = REGION_LABELS[p.region ?? 'GL'];
                  const dmgPct = p.state ? Math.round(p.state.damage * 100) : 0;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs ${
                        isSelf ? 'bg-amber-500/12 border border-amber-500/30' : 'bg-white/5 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: paint.css }}
                        />
                        <div className="flex flex-col min-w-0">
                          <span className="text-slate-100 font-medium truncate">
                            {p.name} {isSelf && <span className="text-amber-400 text-[10px]">(вы)</span>}
                          </span>
                          <span className="text-[10px] text-slate-400 truncate">
                            {carName} · {regLabel}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isSelf && userProfile && !userProfile.friends.some((f) => f.username.toLowerCase() === p.name.toLowerCase()) && (
                          <button
                            type="button"
                            onClick={() => authClient.addFriend(p.name)}
                            className="p-1 rounded bg-white/10 hover:bg-amber-500 hover:text-slate-950 text-slate-300 transition-colors cursor-pointer"
                            title="Добавить в друзья"
                          >
                            <UserPlus className="w-3 h-3" />
                          </button>
                        )}
                        {dmgPct > 0 && (
                          <span className="font-mono-num text-[10px] text-slate-300">{dmgPct}%</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Room chat */}
            <div className="border-t border-white/10 pt-2.5 flex flex-col gap-2 flex-1 min-h-[120px]">
              <span className="text-[11px] text-slate-400 px-0.5">Чат</span>
              <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 bg-white/[0.03] rounded-lg p-2 max-h-40 min-h-[76px]">
                {chat.length === 0 ? (
                  <span className="text-[11px] text-slate-500 m-auto text-center">
                    Сообщений пока нет
                  </span>
                ) : (
                  chat.map((m) => (
                    <div key={m.id} className="text-[11px] leading-snug break-words">
                      <span className={m.playerId === selfId ? 'text-amber-400 font-semibold' : 'text-sky-300 font-semibold'}>
                        {m.name}:{' '}
                      </span>
                      <span className="text-slate-200">{m.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleChatSubmit} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={chatInput}
                  maxLength={160}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Написать…"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white/6 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
                />
                <button
                  type="submit"
                  className="p-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer shrink-0"
                  aria-label="Отправить"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
