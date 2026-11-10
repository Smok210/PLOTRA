import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { Ctx } from './context.js';
import { authenticateToken } from './lib/auth.js';
import { getCredits } from './lib/credits.js';
import { accessFor, getProject } from './lib/permissions.js';

/**
 * socket.io on path /api-event (default namespace), handshake `auth: {token}`.
 * Rooms: `user:<id>` (automatic) and `project:<id>` (joinRoom/leaveRoom {type:"project", id}).
 */
export function attachSocket(server: HttpServer, ctx: Ctx): Server {
  const io = new Server(server, {
    path: '/api-event',
    cors: { origin: ctx.cfg.corsOrigins, credentials: true },
    serveClient: false,
  });

  io.use((socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: string } | undefined)?.token;
      const auth = authenticateToken(ctx, token);
      socket.data.userId = auth.user.id;
      next();
    } catch (err) {
      next(new Error(err instanceof Error ? err.message : 'Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    void socket.join(`user:${userId}`);
    try {
      socket.emit('onCreditsChanged', getCredits(ctx, userId));
    } catch {
      /* user vanished */
    }

    socket.on('joinRoom', (payload: { type?: string; id?: string }, ack?: (r: unknown) => void) => {
      if (payload?.type !== 'project' || typeof payload.id !== 'string') {
        ack?.({ ok: false, message: 'Unsupported room' });
        return;
      }
      const project = getProject(ctx, payload.id);
      if (!project || !accessFor(ctx, userId, project).permissions.includes('READ:PROJECT')) {
        ack?.({ ok: false, message: 'Project not found' });
        return;
      }
      void socket.join(`project:${payload.id}`);
      ack?.({ ok: true });
    });

    socket.on('leaveRoom', (payload: { type?: string; id?: string }, ack?: (r: unknown) => void) => {
      if (payload?.type === 'project' && typeof payload.id === 'string') void socket.leave(`project:${payload.id}`);
      ack?.({ ok: true });
    });
  });

  ctx.rt.io = io;
  return io;
}
