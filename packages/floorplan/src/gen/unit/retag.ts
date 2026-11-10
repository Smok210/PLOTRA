import type { CutVar, GTreeNode, GuillotineTree, Rect } from '@/model';

/**
 * RFC 014 (U3b): moves a rectangular piece of one room to another room in the guillotine tree of a derivation, so
 * that the rooms stay the union of the leaves per tag (module-contracts § 4.7.1) after STICH_KUERZEN and the Wohnflur
 * variant. Every leaf of `from` that meets the piece is either completely inside it (re-tagged) or split once by a
 * fixed cut along the piece boundary (the piece side of the split is re-tagged). Null when the piece is not exactly
 * covered by leaves of `from` that way (the caller then skips its transformation).
 */
export function retagPiece(
  tree: GuillotineTree,
  cuts: readonly CutVar[],
  piece: Rect,
  from: string,
  to: string,
  idSuffix: string,
): { tree: GuillotineTree; cuts: CutVar[] } | null {
  const nodes: Record<string, GTreeNode> = {};
  for (const [k, n] of Object.entries(tree.nodes)) nodes[k] = { ...n, rect: { ...n.rect } };
  const out = cuts.map((c) => ({ ...c }));
  const area = (r: Rect): number => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
  const inter = (a: Rect, b: Rect): Rect => ({
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  });
  const depthOf = new Map<string, number>();
  const walk = (id: string, d: number): void => {
    depthOf.set(id, d);
    const n = nodes[id];
    if (n?.kind === 'cut' && n.children) for (const c of n.children) walk(c, d + 1);
  };
  walk(tree.rootId, 0);
  let covered = 0;
  const leafIds = Object.keys(nodes)
    .filter((k) => nodes[k]?.kind === 'leaf' && nodes[k]?.tag === from)
    .sort();
  for (const id of leafIds) {
    const n = nodes[id] as GTreeNode;
    const i = inter(n.rect, piece);
    if (i.x1 <= i.x0 || i.y1 <= i.y0) continue;
    if (area(i) === area(n.rect)) {
      n.tag = to;
      covered += area(i);
      continue;
    }
    // split once: the intersection must span the leaf in one direction
    const fullX = i.x0 === n.rect.x0 && i.x1 === n.rect.x1;
    const fullY = i.y0 === n.rect.y0 && i.y1 === n.rect.y1;
    let axis: 'x' | 'y';
    let value: number;
    let pieceLow: boolean;
    if (fullY && (i.x0 === n.rect.x0 || i.x1 === n.rect.x1)) {
      axis = 'x';
      pieceLow = i.x0 === n.rect.x0;
      value = pieceLow ? i.x1 : i.x0;
    } else if (fullX && (i.y0 === n.rect.y0 || i.y1 === n.rect.y1)) {
      axis = 'y';
      pieceLow = i.y0 === n.rect.y0;
      value = pieceLow ? i.y1 : i.y0;
    } else return null;
    const cvId = `cut:${id}:${idSuffix}`;
    const lo: GTreeNode = {
      id: `${id}/${idSuffix}a`,
      kind: 'leaf',
      rect: axis === 'x' ? { ...n.rect, x1: value } : { ...n.rect, y1: value },
      tag: pieceLow ? to : from,
    };
    const hi: GTreeNode = {
      id: `${id}/${idSuffix}b`,
      kind: 'leaf',
      rect: axis === 'x' ? { ...n.rect, x0: value } : { ...n.rect, y0: value },
      tag: pieceLow ? from : to,
    };
    if (n.ruleId !== undefined) {
      lo.ruleId = n.ruleId;
      hi.ruleId = n.ruleId;
    }
    nodes[lo.id] = lo;
    nodes[hi.id] = hi;
    nodes[id] = {
      id,
      kind: 'cut',
      rect: n.rect,
      axis,
      cutVarId: cvId,
      children: [lo.id, hi.id],
      ...(n.ruleId !== undefined ? { ruleId: n.ruleId } : {}),
    };
    out.push({ id: cvId, axis, value, lo: value, hi: value, depth: (depthOf.get(id) ?? 0) + 1 });
    covered += area(i);
  }
  if (covered !== area(piece)) return null;
  return { tree: { rootId: tree.rootId, nodes }, cuts: out };
}
