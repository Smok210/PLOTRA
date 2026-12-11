// socket.io unter Pfad /api-event (Default-Namespace), Auth per Access-Token.
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, onTokenChange } from './api/http';
import { queryClient, qk } from './query';

let socket: Socket | null = null;
type Handler = (payload: any) => void;
const handlers = new Map<string, Set<Handler>>();

const FORWARDED = [
  'projectMembersUpdated',
  'progress',
  'evaluationCreated',
  'evaluationUpdated',
  'projectUpdated',
  'projectLayersUpdated',
  'userInvitedToProject',
  'onCreditsChanged',
  'onUserPlanTypeChanged',
  'notificationsUpdated',
  'contextReady',
  'contextFailed',
  'floorPlanProgress',
  'floorPlanReady',
  'siteMapUpdated',
  'siteMapEditsUpdated',
  'projectFiguresUpdated',
  // Bestand vom Assistenten abgerissen oder wieder eingeblendet: Kontextgebäude neu laden
  'contextBuildingsUpdated',
  // Mitteilungen der Verwaltung geändert: Banner neu laden
  'onNotificationsChanged',
  // Dok. 117: Stapel (Tag bis Nacht, Bauablauf) fertig
  'onRenderBatchDone'
];

export function connectSocket() {
  if (socket || typeof window === 'undefined') return;
  const token = getAccessToken();
  if (!token) return;
  socket = io(window.location.origin, {
    path: '/api-event',
    auth: (cb) => cb({ token: getAccessToken() }),
    transports: ['websocket'],
    upgrade: false,
    reconnectionAttempts: 10
  });
  for (const ev of FORWARDED) socket.on(ev, (p: unknown) => emit(ev, p));

  // Standard-Reaktionen
  on('onCreditsChanged', async (p) => {
    const { credits } = await import('./stores/session');
    if (p && typeof p === 'object') credits.set(p.credits ?? p);
  });
  on('onUserPlanTypeChanged', async (p) => {
    const { user } = await import('./stores/session');
    user.update((u) => (u ? { ...u, planType: p?.planType ?? p } : u));
  });
  on('onNotificationsChanged', async () => {
    const { loadBanners } = await import('./stores/session');
    void loadBanners().catch(() => {});
  });
  on('userInvitedToProject', () => queryClient.invalidateQueries({ queryKey: qk.invitations }));
  on('projectUpdated', () => queryClient.invalidateQueries({ queryKey: qk.projects }));
  // Kennwerte der Projektübersicht (Eignung im Hintergrund fertig, Dok. 61 Stufe 2)
  on('projectFiguresUpdated', () => queryClient.invalidateQueries({ queryKey: qk.projects }));
  on('contextReady', () => queryClient.invalidateQueries({ queryKey: qk.projects }));
  on('contextFailed', () => queryClient.invalidateQueries({ queryKey: qk.projects }));
}

onTokenChange((t) => {
  if (!t) disconnectSocket();
});

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

function emit(ev: string, p: unknown) {
  handlers.get(ev)?.forEach((h) => h(p));
}

export function on(ev: string, h: Handler): () => void {
  if (!handlers.has(ev)) handlers.set(ev, new Set());
  handlers.get(ev)!.add(h);
  return () => handlers.get(ev)?.delete(h);
}

export function joinProjectRoom(projectId: string) {
  socket?.emit('joinRoom', { type: 'project', id: projectId });
}
export function leaveProjectRoom(projectId: string) {
  socket?.emit('leaveRoom', { type: 'project', id: projectId });
}
