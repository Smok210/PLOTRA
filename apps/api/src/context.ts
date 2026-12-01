import type { Server as IoServer } from 'socket.io';
import type { AppConfig } from './config.js';
import type { DB } from './db.js';

/** Thin wrapper around socket.io so routes can emit without caring whether a socket server is attached (tests). */
export class Realtime {
  io: IoServer | null = null;
  readonly log: { room: string; event: string; payload: unknown }[] = [];
  private emit(room: string, event: string, payload: unknown) {
    this.log.push({ room, event, payload });
    if (this.log.length > 200) this.log.shift();
    this.io?.to(room).emit(event, payload);
  }
  toUser(userId: string, event: string, payload: unknown) {
    this.emit(`user:${userId}`, event, payload);
  }
  toProject(projectId: string, event: string, payload: unknown) {
    this.emit(`project:${projectId}`, event, payload);
  }
  toAll(event: string, payload: unknown) {
    this.log.push({ room: '*', event, payload });
    this.io?.emit(event, payload);
  }
}

export interface Ctx {
  db: DB;
  cfg: AppConfig;
  rt: Realtime;
  timers: Set<NodeJS.Timeout>;
  /** Grundriss-Dienst (Warteschlange vor dem Rechen-Pool), siehe lib/floorplans.ts */
  floorplans?: import('./lib/floorplans.js').FloorplanService;
  /** Test-Hook: Mailversand abfangen (lib/mail.ts) */
  mailer?: import('./lib/mail.js').Mailer;
  /** test hook: scripted model instead of the Claude API (see lib/agent/llm.ts) */
  llm?: import('./lib/agent/llm.js').AgentLLM;
  /** Eignung für die Projektübersicht im Hintergrund (lib/suitabilityBackground.ts); null = aus, fehlt = noch nicht angelegt */
  suitabilityQueue?: import('./lib/suitabilityBackground.js').SuitabilityQueue | null;
}

/** setTimeout that is tracked so tests / shutdown can cancel pending background work. */
export function later(ctx: Ctx, ms: number, fn: () => void) {
  const t = setTimeout(() => {
    ctx.timers.delete(t);
    try {
      fn();
    } catch (err) {
      console.error('[api] background task failed', err);
    }
  }, ms);
  ctx.timers.add(t);
}
