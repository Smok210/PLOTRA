/**
 * Test kit for src/rules tests (not imported by production code): a RuleInput built from A1's Z2 fixtures and a
 * real ProfileView resolved from the bundled JSON for SN or BY.
 */
import type { DetailedUnit, Finding, GenInput, ProfileView, RuleInput, RuleReport, StateId } from '@/model';
import { makeDetailedFloorZ2, makeGenInput, makePlate25x13, makeVariantZ2 } from '../../test/fixtures/builders';
import { loadBundledData } from './loader';
import { profileView, resolveProfileForInput } from './profile';
import { RULES } from './registry';
import { makeFinding } from './report';

export const DATA = loadBundledData();

export function makeRuleInput(state: StateId = 'SN', patch: (g: GenInput) => void = () => {}): RuleInput {
  const input = makeGenInput('G1-Z2-25x13', state);
  patch(input);
  const plate = makePlate25x13();
  plate.input = input;
  const floor = makeDetailedFloorZ2();
  const v = makeVariantZ2();
  return {
    input,
    plate,
    floor,
    precheck: { ok: true, fatal: [], warnings: [], info: [], suggestedTypologies: [], estimates: [], gk: 'GK4', liftRequired: false },
    unitGraphs: Object.fromEntries(v.floor.units.map((u) => [u.id, u.graphs])),
    floorGraph: v.floor.floorGraph,
    escape: floor.units.map((u) => ({ unitId: u.id, roomId: (u.rooms[0] as { id: string }).id, distance: 21500, path: [] })),
  };
}

export function profileFor(ri: RuleInput): ProfileView {
  return profileView(resolveProfileForInput(DATA, ri.input));
}

/** Runs ONE rule and returns its findings (severity/provenance attached). */
export function run(ruleId: string, ri: RuleInput, P: ProfileView = profileFor(ri)): Finding[] {
  const rule = RULES.find((r) => r.id === ruleId);
  if (!rule) throw new Error(`rule ${ruleId} missing`);
  return rule.check(ri, P).map((o) => makeFinding(rule, P, o));
}

export const fails = (fs: Finding[]): Finding[] => fs.filter((f) => f.status === 'fail');
export const allPass = (fs: Finding[]): boolean => fs.length > 0 && fs.every((f) => f.status === 'pass');

export function unit0(ri: RuleInput): DetailedUnit {
  return ri.floor.units[0] as DetailedUnit;
}

export function room(ri: RuleInput, tag: string, unitIndex = 0) {
  const u = ri.floor.units[unitIndex] as DetailedUnit;
  const r = u.rooms.find((x) => x.tag === tag);
  if (!r) throw new Error(`room ${tag} missing`);
  return r;
}

export function allFindings(rep: RuleReport): Finding[] {
  return [...rep.hard, ...rep.warnings, ...rep.info, ...rep.passed, ...rep.notCheckable];
}
