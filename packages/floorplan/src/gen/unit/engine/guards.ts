import type { BoxSide, GuardSrc, LabelKind, Meter, ParamKey, SlotContext } from '@/model';
import { InvariantError } from '@/core';
import { frameOf } from './frame';

/**
 * Safe guard language (no eval). Grammar:
 *   expr  := or ; or := and ('||' and)* ; and := not ('&&' not)* ; not := '!' not | cmp
 *   cmp   := sum (('<'|'<='|'>'|'>='|'=='|'!=') sum)? ; sum := prod (('+'|'-') prod)* ; prod := un (('*'|'/') un)*
 *   un    := '-' un | prim ; prim := number | 'string' | true | false | '(' expr ')' | path | call
 *   path  := ctx.<field> | box.w | box.h ; call := box.touches('S') | box.touchesLabel('FACADE') | P.m('law.window.ratio')
 * ctx fields: raw SlotContext scalars (rooms, persons, targetArea, kind, typology, mode, unitType) and derived values
 * of the pattern frame (S = day side): width, depth (m), area (m²), facades (number of facade sides), dual
 * (facade on S and N), entrySide, hasShaft, gallery, voids (count), nightFacade (facade on N).
 */
export type CompiledGuard = (env: GuardEnv) => boolean;
export interface GuardEnv {
  ctx: SlotContext;
  box: { w: Meter; h: Meter; touches(side: BoxSide): boolean; touchesLabel(k: LabelKind): boolean };
  P: { m(key: ParamKey): number };
}

type Val = number | string | boolean;
type Node = (env: GuardEnv) => Val;

interface Tok {
  t: 'num' | 'str' | 'id' | 'op' | 'eof';
  v: string;
  pos: number;
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j] as string)) j++;
      out.push({ t: 'num', v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      const j = src.indexOf(c, i + 1);
      if (j < 0) throw new InvariantError(`Guard: offener String bei ${i}: ${src}`);
      out.push({ t: 'str', v: src.slice(i + 1, j), pos: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_.]/.test(src[j] as string)) j++;
      out.push({ t: 'id', v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['&&', '||', '<=', '>=', '==', '!='].includes(two)) {
      out.push({ t: 'op', v: two, pos: i });
      i += 2;
      continue;
    }
    if ('<>!()+-*/,'.includes(c)) {
      out.push({ t: 'op', v: c, pos: i });
      i++;
      continue;
    }
    throw new InvariantError(`Guard: unerwartetes Zeichen '${c}' bei ${i}: ${src}`);
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

const num = (v: Val): number => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : Number.NaN);
const truthy = (v: Val): boolean => (typeof v === 'string' ? v.length > 0 : typeof v === 'number' ? v !== 0 : v);

function ctxField(name: string): Node {
  switch (name) {
    case 'rooms':
    case 'persons':
    case 'targetArea':
      return (env) => env.ctx[name];
    case 'kind':
    case 'typology':
    case 'mode':
    case 'unitType':
      return (env) => env.ctx[name];
    case 'width':
      return (env) => frameOf(env.ctx, 'pattern').W / 1000;
    case 'depth':
      return (env) => frameOf(env.ctx, 'pattern').D / 1000;
    case 'area':
      return (env) => {
        const f = frameOf(env.ctx, 'pattern');
        let a = f.W * f.D;
        for (const v of f.voids) a -= (v.x1 - v.x0) * (v.y1 - v.y0);
        return a / 1e6;
      };
    case 'facades':
      return (env) => new Set(frameOf(env.ctx, 'pattern').facades.map((l) => l.side)).size;
    case 'dual':
      return (env) => {
        const s = new Set(frameOf(env.ctx, 'pattern').facades.map((l) => l.side));
        return s.has('S') && s.has('N');
      };
    case 'nightFacade':
      return (env) => frameOf(env.ctx, 'pattern').facades.some((l) => l.side === 'N' && !l.gallery);
    case 'entrySide':
      return (env) => frameOf(env.ctx, 'pattern').entry?.side ?? '';
    case 'hasShaft':
      return (env) => frameOf(env.ctx, 'pattern').shafts.length > 0;
    case 'gallery':
      return (env) => frameOf(env.ctx, 'pattern').facades.some((l) => l.gallery);
    case 'voids':
      return (env) => frameOf(env.ctx, 'pattern').voids.length;
    default:
      throw new InvariantError(`Guard: unbekanntes Feld ctx.${name}`);
  }
}

class Parser {
  private i = 0;
  constructor(
    private readonly toks: Tok[],
    private readonly src: string,
  ) {}
  private peek(): Tok {
    return this.toks[this.i] as Tok;
  }
  private next(): Tok {
    return this.toks[this.i++] as Tok;
  }
  private eat(v: string): void {
    const t = this.next();
    if (t.v !== v) throw new InvariantError(`Guard: '${v}' erwartet bei ${t.pos}: ${this.src}`);
  }
  parse(): Node {
    const n = this.or();
    if (this.peek().t !== 'eof') throw new InvariantError(`Guard: Rest ab ${this.peek().pos}: ${this.src}`);
    return n;
  }
  private or(): Node {
    let a = this.and();
    while (this.peek().v === '||') {
      this.next();
      const l = a;
      const r = this.and();
      a = (e) => truthy(l(e)) || truthy(r(e));
    }
    return a;
  }
  private and(): Node {
    let a = this.not();
    while (this.peek().v === '&&') {
      this.next();
      const l = a;
      const r = this.not();
      a = (e) => truthy(l(e)) && truthy(r(e));
    }
    return a;
  }
  private not(): Node {
    if (this.peek().v === '!') {
      this.next();
      const x = this.not();
      return (e) => !truthy(x(e));
    }
    return this.cmp();
  }
  private cmp(): Node {
    const a = this.sum();
    const op = this.peek().v;
    if (!['<', '<=', '>', '>=', '==', '!='].includes(op)) return a;
    this.next();
    const b = this.sum();
    switch (op) {
      case '<':
        return (e) => num(a(e)) < num(b(e));
      case '<=':
        return (e) => num(a(e)) <= num(b(e));
      case '>':
        return (e) => num(a(e)) > num(b(e));
      case '>=':
        return (e) => num(a(e)) >= num(b(e));
      case '==':
        return (e) => a(e) === b(e);
      default:
        return (e) => a(e) !== b(e);
    }
  }
  private sum(): Node {
    let a = this.prod();
    for (;;) {
      const op = this.peek().v;
      if (op !== '+' && op !== '-') return a;
      this.next();
      const l = a;
      const r = this.prod();
      a = op === '+' ? (e) => num(l(e)) + num(r(e)) : (e) => num(l(e)) - num(r(e));
    }
  }
  private prod(): Node {
    let a = this.un();
    for (;;) {
      const op = this.peek().v;
      if (op !== '*' && op !== '/') return a;
      this.next();
      const l = a;
      const r = this.un();
      a = op === '*' ? (e) => num(l(e)) * num(r(e)) : (e) => num(l(e)) / num(r(e));
    }
  }
  private un(): Node {
    if (this.peek().v === '-') {
      this.next();
      const x = this.un();
      return (e) => -num(x(e));
    }
    return this.prim();
  }
  private strArg(): string {
    this.eat('(');
    const t = this.next();
    if (t.t !== 'str') throw new InvariantError(`Guard: String-Argument erwartet bei ${t.pos}: ${this.src}`);
    this.eat(')');
    return t.v;
  }
  private prim(): Node {
    const t = this.next();
    if (t.t === 'num') {
      const v = Number(t.v);
      if (!Number.isFinite(v)) throw new InvariantError(`Guard: ungültige Zahl '${t.v}': ${this.src}`);
      return () => v;
    }
    if (t.t === 'str') return () => t.v;
    if (t.v === '(') {
      const x = this.or();
      this.eat(')');
      return x;
    }
    if (t.t !== 'id') throw new InvariantError(`Guard: unerwartetes Token '${t.v}' bei ${t.pos}: ${this.src}`);
    if (t.v === 'true') return () => true;
    if (t.v === 'false') return () => false;
    if (t.v.startsWith('ctx.')) return ctxField(t.v.slice(4));
    if (t.v === 'box.w') return (e) => e.box.w;
    if (t.v === 'box.h') return (e) => e.box.h;
    if (t.v === 'box.touches') {
      const s = this.strArg();
      if (!['S', 'N', 'W', 'E'].includes(s)) throw new InvariantError(`Guard: ungültige Seite '${s}': ${this.src}`);
      return (e) => e.box.touches(s as BoxSide);
    }
    if (t.v === 'box.touchesLabel') {
      const k = this.strArg() as LabelKind;
      return (e) => e.box.touchesLabel(k);
    }
    if (t.v === 'P.m') {
      const k = this.strArg() as ParamKey;
      return (e) => e.P.m(k);
    }
    throw new InvariantError(`Guard: unbekannter Bezeichner '${t.v}': ${this.src}`);
  }
}

const COMPILED = new Map<string, CompiledGuard>();

/** Compiles a guard expression; empty source = always true. Throws InvariantError on syntax errors (authoring). */
export function compileGuard(src: GuardSrc): CompiledGuard {
  const hit = COMPILED.get(src);
  if (hit) return hit;
  let g: CompiledGuard;
  if (src.trim() === '') g = () => true;
  else {
    const node = new Parser(tokenize(src), src).parse();
    g = (env) => truthy(node(env));
  }
  COMPILED.set(src, g);
  return g;
}
