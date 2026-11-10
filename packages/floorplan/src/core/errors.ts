import type { ParamKey } from '@/model';

/** A required profile parameter is missing (ProfileView.get). */
export class ProfileMissingError extends Error {
  readonly key: ParamKey;
  constructor(key: ParamKey) {
    super(`Profilwert fehlt: ${key}`);
    this.name = 'ProfileMissingError';
    this.key = key;
  }
}

/** rules.json / state-profiles.json do not match the schema (rules/loader). */
export class RulesSchemaError extends Error {
  readonly path: string;
  constructor(path: string, msg: string) {
    super(`${path}: ${msg}`);
    this.name = 'RulesSchemaError';
    this.path = path;
  }
}

/** Violated internal invariant (programming error: GED≠0, overlap, …). Never used for expected infeasibility. */
export class InvariantError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'InvariantError';
  }
}

/** Throws InvariantError when `cond` is false. */
export function invariant(cond: unknown, msg: string | (() => string)): asserts cond {
  if (!cond) throw new InvariantError(typeof msg === 'function' ? msg() : msg);
}
