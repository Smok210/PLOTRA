import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export const STATUS_NAMES: Record<number, string> = {
  400: 'BadRequest',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'NotFound',
  409: 'Conflict',
  412: 'PreconditionFailed',
  413: 'PayloadTooLarge',
  422: 'UnprocessableEntity',
  424: 'FailedDependency',
  429: 'TooManyRequests',
  460: 'AgreementMissing',
  461: 'RequiresPlanUpgrade',
  462: 'EmailNotConfirmed',
  463: 'RequestAborted',
  464: 'UpgradeEvaluationFailed',
  465: 'OnboardingRequired',
  500: 'InternalServerError',
  501: 'NotImplemented',
  503: 'ServiceUnavailable',
};

export class HttpError extends Error {
  status: number;
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.name = STATUS_NAMES[status] ?? 'Error';
    this.extra = extra;
  }
  toJSON() {
    return { name: this.name, status: this.status, message: this.message, ...(this.extra ?? {}) };
  }
}

export const badRequest = (m: string, extra?: Record<string, unknown>) => new HttpError(400, m, extra);
export const unauthorized = (m = 'Unauthorized') => new HttpError(401, m);
export const forbidden = (m = 'You do not have permission to perform this action.', extra?: Record<string, unknown>) =>
  new HttpError(403, m, extra);
export const notFound = (m = 'Not found') => new HttpError(404, m);
export const conflict = (m: string, extra?: Record<string, unknown>) => new HttpError(409, m, extra);
export const planUpgrade = (m: string, extra?: Record<string, unknown>) => new HttpError(461, m, extra);
export const notImplemented = (m: string) => new HttpError(501, m);

export function zodMessage(err: ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Invalid request body';
  const p = issue.path.join('.');
  return p ? `${p}: ${issue.message}` : issue.message;
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ name: 'NotFound', status: 404, message: `Cannot ${req.method} ${req.originalUrl.split('?')[0]}` });
}

/** Verwaltung · Serverfehler: createApp hinterlegt die Ablage (lib/serverErrors.ts); Fehler dort dürfen die Antwort nicht stören */
function melden(err: unknown, req: Request) {
  try {
    (req.app?.locals?.errorSink as ((err: unknown, req: Request) => void) | undefined)?.(err, req);
  } catch {
    /* ignorieren */
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      /* ignore */
    }
    return;
  }
  if (err instanceof HttpError) {
    // bewusst geworfene 500 (z. B. beschädigte gespeicherte Daten) ebenfalls unter Verwaltung · Serverfehler ablegen
    if (err.status === 500) melden(err, req);
    res.status(err.status).json(err.toJSON());
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ name: 'BadRequest', status: 400, message: zodMessage(err) });
    return;
  }
  const e = err as { type?: string; status?: number; statusCode?: number; message?: string; code?: string; name?: string };
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ name: 'BadRequest', status: 400, message: 'Invalid JSON body' });
    return;
  }
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ name: 'PayloadTooLarge', status: 413, message: 'Request body too large' });
    return;
  }
  if (e?.name === 'MulterError') {
    res.status(400).json({ name: 'BadRequest', status: 400, message: e.message ?? 'Invalid upload' });
    return;
  }
  const status = e?.status ?? e?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ name: STATUS_NAMES[status] ?? 'Error', status, message: e.message ?? 'Request failed' });
    return;
  }
  console.error('[api] unhandled error', err);
  melden(err, req);
  res.status(500).json({ name: 'InternalServerError', status: 500, message: 'Internal server error' });
}
