import type { CodeChange, Effect, EntryPoint, Example, ModuleGraph, Operation, Scope, ShapeChange, Step } from '../../../schema/modulegraph.ts';

export type NodeKind = 'module' | 'request' | 'effect' | 'entry' | 'exit' | 'resource' | 'entrygroup' | 'code' | 'decision' | 'stop' | 'txgroup' | 'trygroup';
export type EdgeKind = 'data' | 'control' | 'call' | 'read' | 'write' | 'branch' | 'removed';

export interface VNode {
  id: string;
  type: NodeKind;
  width: number;
  height: number;
  data: Record<string, unknown>;
  /** A box this node is drawn inside (a transaction); the layout sizes the box around its members. */
  parent?: string;
}

export interface VEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label?: string;
  highlight?: boolean;
}

export interface Model {
  nodes: VNode[];
  edges: VEdge[];
}

export interface Chip {
  kind: Effect['kind'];
  target: string;
  direct: boolean;
  /** + added, − removed. */
  delta?: '+' | '-';
  /** Runs only under these conditions (from the roll-up). */
  when?: string;
}

/** Text lines a note takes on a 270px box. */
const noteLines = (t: string, max = Infinity) => Math.min(max, Math.ceil((t.length + 2) / 36));

export const effectKey = (e: Effect) => `${e.kind} ${e.target}`;

export function opTitle(g: ModuleGraph, opId: string): string {
  if (opId.startsWith(MODULE_TARGET)) {
    const id = opId.slice(MODULE_TARGET.length);
    return `${g.modules[id]?.name ?? id} (all operations)`;
  }
  const op = g.operations[opId];
  return op ? `${g.modules[op.moduleId]?.name ?? op.moduleId}.${op.name}` : opId;
}

/** Impact views can start at a whole module ("module:<id>"): the references to any of its operations. */
export const MODULE_TARGET = 'module:';

/** The operations an impact view starts at: the one operation, or every operation of the module. */
export function targetOps(g: ModuleGraph, target: string): string[] {
  if (!target.startsWith(MODULE_TARGET)) return [target];
  const id = target.slice(MODULE_TARGET.length);
  return Object.values(g.operations).filter((o) => o.moduleId === id && o.change !== 'removed').map((o) => o.id);
}

/** Effect chips for an operation: transitive effects, direct ones solid, plus +/− contract delta. */
export function chipsFor(op: Operation): Chip[] {
  const added = new Set(op.delta?.effectsAdded.map(effectKey));
  const direct = new Set(op.directEffects.map(effectKey));
  const chips: Chip[] = op.effects.map((e) => ({ kind: e.kind, target: e.target, direct: direct.has(effectKey(e)), delta: added.has(effectKey(e)) ? '+' : undefined, when: e.when }));
  for (const e of op.delta?.effectsRemoved ?? []) chips.push({ kind: e.kind, target: e.target, direct: false, delta: '-' });
  const order = (c: Chip) => (c.delta ? 0 : c.direct ? 1 : 2);
  return chips.sort((a, b) => order(a) - order(b));
}

/** An operation's side effects as they were on the base revision (for the "before" view). */
export function chipsBefore(op: Operation): Chip[] {
  const direct = new Set(op.directEffects.map(effectKey));
  if (op.change === 'removed') return op.effects.map((e) => ({ kind: e.kind, target: e.target, direct: direct.has(effectKey(e)) }));
  const added = new Set(op.delta?.effectsAdded.map(effectKey));
  const effects = [...op.effects.filter((e) => !added.has(effectKey(e))), ...(op.delta?.effectsRemoved ?? [])];
  return [...new Map(effects.map((e) => [effectKey(e), { kind: e.kind, target: e.target, direct: direct.has(effectKey(e)) }])).values()]
    .sort((a, b) => Number(b.direct) - Number(a.direct));
}

/** The scope's flow on the base revision: what the "before" view draws. Unchanged flows are their own before. */
function scopeBefore(raw: Scope): Scope & { addedCount: number } {
  const now = new Map(raw.steps.map((s) => [s.id, s]));
  const steps = (raw.before?.steps ?? raw.steps).map((s) => {
    const head = now.get(s.id);
    // Mark what this change does to the step: removes it, or guards it differently.
    const mark = s.delta === 'removed' ? { beforeMark: 'removed' } : head?.conditionBefore !== undefined ? { beforeMark: 'guard', conditionNow: head.condition ?? '' } : {};
    return { ...s, delta: undefined, conditionBefore: undefined, ...mark } as Step;
  });
  return {
    ...raw,
    steps,
    exits: raw.before ? raw.before.exits : raw.exits,
    removedSteps: undefined,
    addedCount: raw.steps.filter((s) => s.delta === 'added').length + (raw.exits ?? []).filter((x) => x.delta).length,
  };
}

/** A function that was read, with a call below it (at any depth) that nobody has read. */
export function unreadBelow(g: ModuleGraph, opId: string, seen = new Set<string>()): boolean {
  if (notOpened(g, opId)) return false;
  seen.add(opId);
  return (g.operations[opId]?.calls ?? []).some((c) => !seen.has(c) && (notOpened(g, c) || unreadBelow(g, c, seen)));
}

function moduleNode(g: ModuleGraph, id: string, opId: string, extra: Record<string, unknown> = {}): VNode {
  const op = g.operations[opId];
  // Lazy graphs can reference operations that are not analyzed yet: name them from their class.
  const mod = op ? g.modules[op.moduleId] : Object.values(g.modules).find((m) => m.className === opId.split('.')[0]);
  const all = (extra.chipsOverride as Chip[] | undefined) ?? (op ? chipsFor(op) : []);
  // Compact (zoom-out) nodes only show what the change did to their effects; the full list is in the inspector.
  const chips = extra.compact && !extra.focus ? all.filter((c) => c.delta) : all;
  const shown = Math.min(chips.length, 6);
  // One effect per row with its full table / topic / event name; long names wrap onto a second line.
  const chipLines = chips.slice(0, 6).reduce((n, c) => n + Math.ceil((c.target.length + 10) / 34), 0);
  const opsLines = Array.isArray(extra.ops) ? Math.ceil((extra.ops as string[]).length / 2) : 0;
  const deltaLine = extra.delta || extra.beforeMark === 'removed' ? 18 : 0;
  const uses = extra.compact ? [] : usesOf(g, opId, !!extra.beforeView);
  // The author's ✎ words at this step.
  const said = extra.note as string | undefined;
  // What the function does, on the box itself (three lines at most; all of it on hover and in the detail panel).
  // In the before view, only where the change touches nothing: the description is of the code after the change.
  const summary = extra.compact || (extra.beforeView && !untouched(op)) ? undefined : op?.summary;
  const height = (summary ? noteLines(summary, 3) * 14 + 6 : 0) + (said ? noteLines(said) * 15 + 6 : 0) + (extra.compact ? 60 : 70) + (shown ? chipLines * 22 + shown * 5 + 2 : 18) + (chips.length > 6 ? 22 : 0) + (extra.condition ? 20 : 0) + (extra.through ? 16 : 0) + (uses.length ? 18 : 0) + opsLines * 16 + deltaLine;
  return {
    id,
    type: 'module',
    width: 270,
    height,
    data: {
      opId,
      title: mod?.name ?? opId.split('.')[0],
      operation: op?.name ?? opId.split('.')[1],
      change: op?.change ?? 'unchanged',
      moduleChange: mod?.change,
      containsChanges: op?.containsChanges ?? false,
      chips,
      uses,
      totalEffects: all.length,
      hasInternals: (g.scopes[opId]?.steps.length ?? 0) > 0,
      hasDiff: !!op?.changes?.length,
      stub: !op,
      partial: !!g.lazy && !!op && (!op.lazy?.calleesLoaded || unreadBelow(g, opId)),
      // Read itself, but it calls something nobody has read: its list of side effects is what is known so far.
      unreadBelow: unreadBelow(g, opId),
      // Named on the path, but nobody has read it yet: no steps, no side effects, nothing claimed about it.
      notOpened: notOpened(g, opId),
      summary,
      ...extra,
      chipsOverride: undefined,
    },
  };
}

/** An operation drawn as a box only: it is named, and nothing in it has been read yet. */
export function notOpened(g: ModuleGraph, opId: string): boolean {
  const op = g.operations[opId];
  return !!op && op.lazy?.calleesLoaded === false && !(g.scopes[opId]?.steps.length) && !op.source;
}

/** A full commit hash is shown by its first 8 characters; a branch or tag name is shown as it is. */
export function shortRef(ref: string | undefined): string {
  return ref && /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 8) : ref ?? '';
}

/** Other modules an operation calls directly (its sub-modules), in call order. */
export function usesOf(g: ModuleGraph, opId: string, before = false): { opId: string; module: string; changed: boolean }[] {
  const op = g.operations[opId];
  const out = new Map<string, { opId: string; module: string; changed: boolean }>();
  // On the before tab: the calls the function made then, with nothing said about what the change did to them.
  const scope = g.scopes[opId];
  for (const step of (before ? scope?.before?.steps : undefined) ?? scope?.steps ?? []) {
    if (step.kind !== 'call' || !step.target) continue;
    const callee = g.operations[step.target];
    const moduleId = callee?.moduleId ?? step.target.split('.')[0];
    if (op && moduleId === op.moduleId) continue;
    const name = g.modules[moduleId]?.name ?? moduleId;
    const changed = !before && (!!callee && (callee.change !== 'unchanged' || callee.containsChanges) || step.delta === 'added');
    const prev = out.get(name);
    out.set(name, { opId: prev?.opId ?? step.target, module: name, changed: (prev?.changed ?? false) || changed });
  }
  return [...out.values()];
}

/**
 * A call to an operation that only forwards to another operation of the same module (`cancel(id)` → `this.cancelWith(id, …)`)
 * shows the operation doing the work, with the wrapper named. Wrappers across modules stay: they are module boundaries.
 * So does a wrapper the change added or modified: it is part of what is being reviewed.
 */
function skipWrappers(g: ModuleGraph, target: string): { target: string; through: string[]; last?: string } {
  const through: string[] = [];
  let last: string | undefined;
  let cur = target;
  for (;;) {
    const steps = g.scopes[cur]?.steps ?? [];
    // Only forwards: one call, always made, and no early return or throw of its own.
    const next = steps.length === 1 && steps[0].kind === 'call' && !steps[0].condition && !g.scopes[cur]?.exits?.length ? steps[0].target : undefined;
    if (!next || through.includes(next) || next === target || !g.scopes[next]?.steps.length) break;
    if (g.operations[next]?.moduleId !== g.operations[cur]?.moduleId) break;
    if ((g.operations[cur]?.change ?? 'unchanged') !== 'unchanged') break;
    through.push(opTitle(g, cur));
    last = cur;
    cur = next;
  }
  return { target: cur, through, last };
}

function entryNode(entry: EntryPoint, id = `entry:${entry.id}`, extra: Record<string, unknown> = {}): VNode {
  return {
    id,
    type: 'entry',
    width: 250,
    height: 70 + (!extra.compact && entry.summary ? noteLines(entry.summary, 3) * 14 + 6 : 0) + (entry.effectsAdded?.length ? 22 : 0) + (extra.via ? 18 : 0) + (extra.compact && entry.analysis === 'reached' ? 16 : 0),
    data: { summary: extra.compact ? undefined : entry.summary, entryId: entry.id, kind: entry.kind, label: entry.label, change: entry.change, containsChanges: entry.containsChanges, readOnly: entry.readOnly, effectsAdded: entry.effectsAdded ?? [], analysis: entry.analysis, ...extra },
  };
}

const exitLabel: Record<EntryPoint['kind'], string> = { api: 'HTTP response', grpc: 'gRPC reply', consumer: 'commit offset', cron: 'job finished', queue: 'job done', event: 'listener done', job: 'job finished' };

export interface FlowOptions {
  collapsePassthrough: boolean;
  showResources: boolean;
  focusOp?: string;
  focusPath?: Set<string>;
  /** Draw the flow as it was on the base revision. */
  before?: boolean;
  /** Where the trail being shown starts (an entry point, usually): decides how a throw is worded. */
  root?: string;
  /** The scopes from where the reviewer started down to the one being shown. */
  trail?: string[];
  /** Per scope of the trail: the step of the scope before it that it was opened from, when that matters (`calledAgain`). */
  via?: string[];
}

/** A step of a scope that calls a function (as the code does: before wrappers are skipped). */
type CallStep = Step & { through?: string; called?: string; lastWrapper?: string };

/** The step runs in this example. An entry that does not say which steps run: all of them. */
function runsIn(entries: Example[] | undefined, caseId: string, stepId: string): boolean {
  const reached = entries?.find((e) => e.cases?.includes(caseId))?.reached;
  return !reached || reached.includes(stepId);
}

/** The scope calls this step's function at other steps too, so an example can call it more than once. */
export function calledAgain(g: ModuleGraph, scopeId: string, stepId: string): boolean {
  const steps = g.scopes[scopeId]?.steps ?? [];
  const target = steps.find((s) => s.id === stepId && s.kind === 'call')?.target;
  return !!target && steps.filter((s) => s.kind === 'call' && s.target === target).length > 1;
}

/** In this example, the scope has called the step's function before it gets to the step. */
function isLaterCall(steps: Step[], entries: Example[] | undefined, caseId: string, stepId: string, target: string | undefined): boolean {
  const first = steps.find((s) => s.kind === 'call' && s.target === target && runsIn(entries, caseId, s.id));
  return !!first && first.id !== stepId;
}

/**
 * The examples in which the scope at the end of the trail is not the first call of its function (`here`), and those
 * in which that already holds for a scope above it (`above`). What a function gets is written per call, but only
 * one level down: below a later call, the values in the file are those of the first one.
 */
function laterCalls(g: ModuleGraph, trail: string[], via: string[] = []): { above: Set<string>; here: Set<string> } {
  const cases = (g.source.examples?.cases ?? []).map((c) => c.id);
  let above = new Set<string>();
  let here = new Set<string>();
  for (let i = 1; i < trail.length; i++) {
    above = new Set([...above, ...here]);
    here = new Set();
    if (!via[i]) continue;
    const from = trail[i - 1];
    const steps = g.scopes[from]?.steps ?? [];
    const target = steps.find((s) => s.id === via[i])?.target;
    const entries = g.entryPoints[from]?.examples ?? forCaller(g.operations[from]?.examples, trail[i - 2], via[i - 1]);
    for (const c of cases) if (isLaterCall(steps, entries, c, via[i], target)) here.add(c);
  }
  return { above, here };
}

/**
 * One entry per example. An example that calls a function from several places has an entry per calling scope
 * (`calledBy`), and one per step (`atStep`) when that scope calls it more than once: the one for this very call
 * wins, then one for a call from `caller`, then one that names no caller.
 */
function forCaller(list: Example[] | undefined, caller: string | undefined, step?: string): Example[] | undefined {
  if (!list?.some((e) => e.calledBy)) return list;
  const rank = (e: Example) => (e.calledBy === caller ? (!step || !e.atStep ? 1 : e.atStep === step ? 0 : 4) : e.calledBy ? 3 : 2);
  const out: Example[] = [];
  const at = new Map<string, number>();
  for (const e of list) {
    const key = (e.cases ?? []).join('|');
    const i = at.get(key);
    if (i === undefined) { at.set(key, out.length); out.push(e); } else if (rank(e) < rank(out[i])) out[i] = e;
  }
  return out;
}

/**
 * Entry → modules → exit for one scope (entry point or operation). The scope itself is never replaced by what it
 * calls: opening an endpoint shows the controller handing the request to its module(s), and drilling into a module
 * shows its sub-modules and its own side effects. That keeps every level module-sized, however complex the API.
 */
/** A changed rule or column as one drawn line. The before view shows only what was there before, unmarked. */
export interface ShapeLine { mark: '+' | '−' | '±' | ''; text: string; was?: string }
export function shapeLines(list: ShapeChange[] | undefined, before: boolean): ShapeLine[] {
  if (!list) return [];
  if (before) return list.filter((x) => x.change !== 'added').map((x) => ({ mark: '' as const, text: x.change === 'changed' ? x.before ?? x.text : x.text }));
  return list.map((x) => ({ mark: x.change === 'added' ? '+' as const : x.change === 'removed' ? '−' as const : '±' as const, text: x.text, was: x.before }));
}
/** How many lines of a shape list a box shows before it says "and N more". */
export const SHAPE_MAX = 12;
/** Characters of a column line that fit across a side-effect box. */
const COLS_WIDTH = 46;
const shapeHeight = (lines: ShapeLine[], width: number) => lines.slice(0, SHAPE_MAX).reduce((h, l) => h + textLines(`${l.mark} ${l.text}${l.was ? ` (was: ${l.was})` : ''}`, width) * 14 + 2, 0) + (lines.length > SHAPE_MAX ? 16 : 0);

export function flowModel(g: ModuleGraph, scopeId: string, opts: FlowOptions): Model & { chain: string[]; addedCount?: number } {
  const chain = [scopeId];
  const current = g.scopes[scopeId];
  const was = opts.before && current ? scopeBefore(current) : undefined;
  const before = !!was;
  const raw = was ?? current;
  const scope = raw && opts.collapsePassthrough
    ? {
        ...raw,
        steps: raw.steps.map((s) => {
          if (s.kind !== 'call' || !s.target) return s;
          const { target, through, last } = skipWrappers(g, s.target);
          return through.length ? { ...s, target, through: through.join(' › '), called: s.target, lastWrapper: last } : s;
        }),
      }
    : raw;
  const nodes: VNode[] = [];
  const edges: VEdge[] = [];
  if (!scope) return { nodes, edges, chain };
  const via = chain.slice(1).map((id) => opTitle(g, id));
  const rootEntry = g.entryPoints[scopeId];
  // A throw rejects the request only where there is a request: under a consumer, a cron or a job it stops with an error.
  const startEntry = g.entryPoints[opts.root ?? scopeId];
  const innerOp = g.operations[chain.at(-1)!];
  // An entry point that hands the request to one module answers with that module's result: its recorded calls and
  // output delta belong on the input and the response.
  const handedTo = rootEntry && scope.steps.length === 1 && scope.steps[0].kind === 'call' ? g.operations[scope.steps[0].target!] : undefined;
  const contractOp = innerOp ?? handedTo;

  // Recorded examples are from the head revision: the "before" view shows them only where nothing changed.
  // On an entry point's flow, only the examples that enter by it (when they say which entry point they use).
  const enters = new Map((g.source.examples?.cases ?? []).filter((c) => c.entryPoint).map((c) => [c.id, c.entryPoint!]));
  const here = (list: Operation['examples']) => (startEntry && enters.size ? list?.filter((e) => (e.cases ?? []).some((c) => !enters.has(c) || enters.get(c) === startEntry.id)) : list);
  // Examples describe the code after the change. In the before view they are shown only in a flow the change
  // doesn't touch at all: where it does, who is called and with what can differ, even for an unchanged callee.
  const owner = innerOp ?? rootEntry;
  const noExamples = before && !(owner && owner.change === 'unchanged' && !owner.containsChanges);
  // An entry point shows what its own handler gets and returns, when the review says; else the one function it hands to.
  const own = rootEntry?.examples?.length ? rootEntry.examples : undefined;
  // Opened from a step that is not the first call of this function in an example: only the entry written for that
  // very call says what it got. Without one, the example is left out here, never shown with the first call's values.
  const trail = opts.trail ?? [scopeId];
  const at = opts.via?.[trail.length - 1] || undefined;
  const later = laterCalls(g, trail, opts.via);
  const isWritten = (e: Example) => (e.cases ?? []).every((c) => !later.above.has(c) && (!later.here.has(c) || (e.calledBy === trail.at(-2) && e.atStep === at)));
  const examples = noExamples ? undefined : own ?? forCaller(here(contractOp?.examples), trail.at(-2), at)?.filter(isWritten);
  const unwritten = noExamples || own ? [] : [...new Set([...later.above, ...later.here])].filter((c) => contractOp?.examples?.some((e) => e.cases?.includes(c)) && !examples?.some((e) => e.cases?.includes(c)));
  const exampleParams = !examples?.length ? [] : own ? Object.keys(own[0].input) : contractOp ? contractOp.params.map((p) => p.name) : [];
  // The description is of the new code: the before view of a changed function doesn't repeat it.
  const inputSummary = before && !untouched(innerOp) ? undefined : innerOp?.summary;
  if (rootEntry) {
    const node = entryNode(rootEntry, '__entry', { via: via.join(' › ') || undefined, examples, exampleParams });
    node.height += exampleParams.length ? 38 + exampleParams.length * 16 : 0;
    nodes.push(node);
  } else {
    nodes.push({
      id: '__entry',
      type: 'entry',
      width: 260,
      height: 50 + (inputSummary ? noteLines(inputSummary, 3) * 14 + 6 : 0) + (unwritten.length ? 34 : 0) + (exampleParams.length ? 38 + exampleParams.length * 16 : 0),
      data: { summary: inputSummary, kind: 'input', label: `${opTitle(g, chain.at(-1)!)}(…)`, change: 'unchanged', examples, exampleParams, unwrittenIn: unwritten },
    });
  }

  // Steps run one after another, so they are drawn as one chain in the order they run, each with its number. A
  // condition stays on the step it guards: a guarded step is still a step of the chain, never a separate route. An
  // early `throw` / `return` is a step of the chain where it sits in the code. A step the base had and the head
  // dropped is a ghost in the place it ran.
  type Item = { id: string; kind: 'step' | 'ghost' | 'stop' };
  const items: Item[] = scope.steps.map((s) => ({ id: s.id, kind: 'step' as const }));
  const headIds = new Set(scope.steps.map((s) => s.id));
  const wasSteps = before ? [] : current?.before?.steps ?? [];
  const ghosts = before ? [] : scope.removedSteps ?? wasSteps.filter((s) => !headIds.has(s.id)).map((s) => ({ ...s, delta: 'removed' as const }));
  for (const ghost of ghosts) {
    // After the last step that ran before it on the base and is still there.
    const at = wasSteps.findIndex((s) => s.id === ghost.id);
    const prev = at < 0 ? undefined : wasSteps.slice(0, at).reverse().find((s) => headIds.has(s.id) || items.some((i) => i.id === s.id));
    let i = at < 0 ? items.length : prev ? items.findIndex((x) => x.id === prev.id) + 1 : 0;
    while (prev === undefined && at >= 0 && i < items.length && items[i].kind === 'ghost') i++;
    items.splice(i, 0, { id: ghost.id, kind: 'ghost' });
  }
  const stops = (scope.exits ?? []).map((exit, i) => ({ id: `__stop${i}`, exit }));
  for (const { id, exit } of stops) {
    let i: number;
    if (exit.at !== undefined) {
      // `at` steps run before it.
      let seen = 0;
      i = items.findIndex((x) => x.kind === 'step' && seen++ === exit.at);
      if (i < 0) i = items.length;
    } else {
      const sameFile = scope.steps.filter((s) => s.file === exit.file);
      const next = sameFile.find((s) => s.line > exit.line);
      i = next ? items.findIndex((x) => x.id === next.id) : sameFile.length ? items.length : 0;
    }
    items.splice(i, 0, { id, kind: 'stop' });
  }
  // A removed step ran after the throws and returns that came before it in the old code. Between two steps that
  // are still there, the stops come last: a removed step moves down past the ones it ran after. It never moves
  // up, never past a step, and removed steps keep their order. It only moves past a stop that sat in every
  // try, catch and finally block it sat in itself: past the end of a block it was not part of, never out of its
  // own block and never into another one.
  const oldPlace = new Map(wasSteps.map((s, n) => [s.id, n]));
  const headTries = new Set([...scope.steps.flatMap((x) => x.try ?? []), ...stops.flatMap((x) => x.exit.try ?? [])]);
  const blocksIn = (x: { try?: string[]; catch?: string[]; finally?: string[] }) => (['try', 'catch', 'finally'] as const).flatMap((part) => (x[part] ?? []).filter((t) => headTries.has(t)).map((t) => `${part} ${t}`));
  /** The removed steps that were moved down past a stop. */
  const movedDown = new Set<string>();
  for (let from = 0; from < items.length; ) {
    let to = from;
    while (to < items.length && items[to].kind !== 'step') to++;
    const run = items.slice(from, to);
    const runStops = run.filter((x) => x.kind === 'stop');
    const runGhosts = run.filter((x) => x.kind === 'ghost');
    if (runStops.length && runGhosts.length) {
      // For each removed step, how many of the run's stops are drawn before it.
      let slot = 0;
      const slots = runGhosts.map((ghost) => {
        const ran = oldPlace.get(ghost.id);
        const blocks = blocksIn(ghosts.find((x) => x.id === ghost.id)!);
        const stood = run.slice(0, run.indexOf(ghost)).filter((x) => x.kind === 'stop').length;
        slot = Math.max(slot, stood);
        runStops.forEach((stop, k) => {
          const { exit } = stops.find((x) => x.id === stop.id)!;
          if (ran !== undefined && exit.atBefore !== undefined && exit.atBefore <= ran && blocks.every((b) => blocksIn(exit).includes(b))) slot = Math.max(slot, k + 1);
        });
        if (slot > stood) movedDown.add(ghost.id);
        return slot;
      });
      const placed: Item[] = [];
      for (let k = 0; k <= runStops.length; k++) {
        runGhosts.forEach((ghost, j) => { if (slots[j] === k) placed.push(ghost); });
        if (k < runStops.length) placed.push(runStops[k]);
      }
      items.splice(from, run.length, ...placed);
    }
    from = to + 1;
  }
  const numberOf = new Map<string, number>();
  for (const it of items) if (it.kind !== 'ghost') numberOf.set(it.id, numberOf.size + 1);

  // A condition is drawn as a check in the chain, like a flowchart: "yes" leads to the steps it guards, "no" goes
  // past them, or to the steps written as "otherwise". Both sides meet again at the next step. A stop ends its side.
  const stepById = new Map(scope.steps.map((s) => [s.id, s as Step & { beforeMark?: string; conditionNow?: string }]));
  const stopById = new Map(stops.map((x) => [x.id, x.exit]));
  const condOf = (it: Item) => (it.kind === 'step' ? stepById.get(it.id)?.condition : it.kind === 'stop' ? stopById.get(it.id)!.when : undefined);
  const ghostIds = new Set(ghosts.map((x) => x.id));
  const underCheck = new Set<string>();
  /** Each check and the steps and stops on its two sides. */
  const checkOver = new Map<string, string[]>();
  /** Each check's condition, in the words the steps carry. */
  const checkWords = new Map<string, string>();
  type Tail = { id: string; label?: string };
  const arrow = (t: Tail, to: string) => edges.push({ id: `e:then:${t.id}-${to}`, source: t.id, target: to, kind: t.label ? 'branch' : ghostIds.has(t.id) || ghostIds.has(to) ? 'removed' : 'call', label: t.label });
  let tails: Tail[] = [{ id: '__entry' }];
  // Rules on the request that this change touched: checked before the handler runs, so drawn before its first step.
  const rules = rootEntry?.request ? shapeLines(rootEntry.request.rules, before) : [];
  if (rootEntry?.request && rules.length) {
    const req = rootEntry.request;
    nodes.push({ id: '__request', type: 'request', width: 420, height: 46 + shapeHeight(rules, 64) + (req.onFail ? 18 : 0), data: { label: req.label ?? 'check the request', onFail: req.onFail, file: req.file, line: req.line, lines: rules, before } });
    arrow(tails[0], '__request');
    tails = [{ id: '__request' }];
  }
  // A check can sit inside another one, to any depth (an `if` in an `if`): the step then names the checks around
  // it in `within`, outermost first. The outer checks are drawn first, and each side is walked again for the ones
  // inside it.
  const withinOf = (it: Item) => (it.kind === 'step' ? stepById.get(it.id)?.within : it.kind === 'stop' ? stopById.get(it.id)!.within : undefined);
  const listOf = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  const chainOf = (x: { within?: string | string[]; condition?: string }) => [...listOf(x.within), ...(x.condition ? [x.condition] : [])];
  const ownChecks = (it: Item): string[] => {
    const own = condOf(it);
    return [...listOf(withinOf(it)), ...(own ? [own] : [])];
  };
  // A removed step stays inside the checks it ran in, as far as the step before or after it is still in them: it
  // does not cut their check in two. A check of its own that is gone stays as words on the step.
  const ghostById = new Map(ghosts.map((x) => [x.id, x]));
  const ghostChecks = new Map<string, string[]>();
  items.forEach((it, pos) => {
    if (it.kind !== 'ghost') return;
    const chain = chainOf(ghostById.get(it.id)!);
    const near = [items.slice(0, pos).reverse().find((x) => x.kind !== 'ghost'), items.slice(pos + 1).find((x) => x.kind !== 'ghost')];
    const shared = near.map((x) => {
      const c = x ? ownChecks(x) : [];
      let k = 0;
      while (k < chain.length && c[k] === chain[k]) k++;
      return k;
    });
    ghostChecks.set(it.id, chain.slice(0, Math.max(...shared)));
  });
  /** The checks an item sits in, outermost first: the ones around it, then its own. */
  const checksOf = (it: Item): string[] => (it.kind === 'ghost' ? ghostChecks.get(it.id) ?? [] : ownChecks(it));
  // What each step that was there before the change sat in then: its checks and its tries.
  const wasById = new Map((before ? [] : current?.before?.steps ?? []).map((x) => [x.id, x]));
  const checksBefore = (id: string): string[] | undefined => (wasById.has(id) ? chainOf(wasById.get(id)!) : undefined);
  const wasTries = new Set([...(current?.before?.steps ?? []).flatMap((x) => x.try ?? []), ...(current?.before?.exits ?? []).flatMap((x) => x.try ?? [])]);

  // A `try`: its steps carry its name. They are drawn in one box. A failure inside the box goes on at the steps of
  // its catch (the box's "fails" arrow); with no catch and no finally the code ignores the failure and goes on.
  // The steps of a finally come after both. A try can sit inside a block of another one, or inside a check.
  type Part = 'try' | 'catch' | 'finally';
  const PARTS: Part[] = ['try', 'catch', 'finally'];
  // A removed step is drawn in the try it ran in, when that try is still there.
  const blocksOf = (it: Item, part: Part): string[] => (it.kind === 'stop' ? stopById.get(it.id)![part] : it.kind === 'ghost' ? ghostById.get(it.id)?.[part]?.filter((t) => headTries.has(t)) : stepById.get(it.id)?.[part]) ?? [];
  interface TryBox { id: string; name: string; members: Set<string>; body: string[]; handler: Set<string>; hasCatch: boolean; hasFinally: boolean }
  const tryBoxes: TryBox[] = [];
  const openBoxes: TryBox[] = [];
  /** The first box drawn for a finally, with the try it belongs to and everything in that try and its catch. */
  const finallys: { box: TryBox; first?: string; region: Set<string> }[] = [];
  let firstOf: { first?: string } | undefined;
  const place = (id: string) => {
    openBoxes.forEach((b) => b.members.add(id));
    if (firstOf && !firstOf.first) firstOf.first = id;
  };
  let checks = 0;
  /** `depth`: how many checks this run of items already sits in. `reached`: drawn even with nothing leading to it. */
  const walk = (from: Tail[], list: Item[], depth: number, open: Set<string>, reached = false): Tail[] => {
    const key = (it: Item) => checksOf(it)[depth];
    // Each try that starts in this run and is not open yet: where it starts, and where its last step is.
    const spans = new Map<string, { start: number; end: number }>();
    list.forEach((it, pos) => {
      // A removed step does not make a try longer than it is now.
      if (it.kind === 'ghost') return;
      for (const part of PARTS) for (const t of blocksOf(it, part)) {
        if (open.has(t)) continue;
        const sp = spans.get(t);
        if (sp) sp.end = pos + 1;
        else if (part === 'try') spans.set(t, { start: pos, end: pos + 1 });
      }
    });
    // Except one that was moved down past a stop of its own block which was the last thing in it: it stays there.
    for (const [t, sp] of spans) {
      while (sp.end < list.length && movedDown.has(list[sp.end].id) && PARTS.some((part) => blocksOf(list[sp.end], part).includes(t))) sp.end++;
    }
    let at = from;
    for (let i = 0; i < list.length;) {
      // Inside a check in a check, what follows a stop is not reached.
      if (!at.length && depth >= 2 && !(reached && i === 0)) break;
      const it = list[i];
      const cond = key(it);
      let group = i;
      if (cond && cond !== 'otherwise') {
        while (group < list.length && key(list[group]) === cond) group++;
        while (group < list.length && key(list[group]) === 'otherwise') group++;
        // A check does not take half of a try: it ends where a try starts that goes on past it.
        for (const sp of spans.values()) if (sp.start >= i && sp.start < group && sp.end > group) group = sp.start;
      }
      if (cond && group > i) {
        const yes: Item[] = [];
        let j = i;
        while (j < group && key(list[j]) === cond) yes.push(list[j++]);
        const no = list.slice(j, group);
        i = group;
        const id = `__dec${checks++}`;
        // What the change did to the check itself: it is new, or it tested something else before. A step under it
        // that was there before says which checks it sat in then; a check it already sat in is not new, whatever
        // its depth was.
        const own = yes.find((x) => condOf(x) === cond);
        const exit = own && stopById.get(own.id);
        const isNew = (x: Item) => stepById.get(x.id)?.delta === 'added' || stopById.get(x.id)?.delta === 'added';
        const there = yes.filter((x) => x.kind === 'step' && checksBefore(x.id));
        let added = false;
        let was: string | undefined;
        if (before) { /* the before view is the flow as it was */ } else if (there.length) {
          if (!there.some((x) => checksBefore(x.id)!.includes(cond))) {
            const then = checksBefore(there[0].id)![depth];
            if (then && then !== 'otherwise' && !checksOf(there[0]).includes(then)) was = then;
            else added = true;
          }
        } else if (exit) {
          // A stop: new, or there before under another condition (unless that one is now a check around it).
          if (exit.delta === 'added' || exit.whenBefore === '') added = true;
          else if (exit.whenBefore && checksOf(own!).includes(exit.whenBefore)) added = true;
          else was = exit.whenBefore;
        } else added = yes.every(isNew);
        const note = was ? `changed; before: ${asQuestion(was)}` : undefined;
        const label = asQuestion(cond);
        nodes.push({ id, type: 'decision', width: Math.min(330, Math.max(170, label.length * 6.8 + 56)), height: 30 + textLines(label, 42) * 16 + (added ? 18 : 0) + (note ? 18 + textLines(note, 46) * 14 + 4 : 0), data: { label, added, was: note ? asQuestion(was!) : undefined } });
        for (const t of at) arrow(t, id);
        place(id);
        for (const x of [...yes, ...no]) underCheck.add(x.id);
        checkOver.set(id, [...yes, ...no].map((x) => x.id));
        checkWords.set(id, cond);
        const side = (label: string, run: Item[]) => walk([{ id, label }], run, depth + 1, open);
        at = [...side('yes', yes), ...(no.length ? side('no', no) : [{ id, label: 'no' }])];
        continue;
      }
      const start = [...spans].filter(([, sp]) => sp.start === i).sort((a, b) => b[1].end - a[1].end)[0];
      if (!start) {
        for (const t of at) arrow(t, it.id);
        place(it.id);
        at = it.kind === 'stop' ? [] : [{ id: it.id }];
        i++;
        continue;
      }
      const [name, sp] = start;
      const lastOf = (part: Part, fromPos: number) => {
        let last = fromPos - 1;
        for (let p = fromPos; p < sp.end; p++) if (blocksOf(list[p], part).includes(name)) last = p;
        return last + 1;
      };
      let tryEnd = lastOf('try', i);
      // A removed step that ran right after the try's steps is drawn at the end of the box, not as part of the catch.
      while (tryEnd < sp.end && list[tryEnd].kind === 'ghost' && !blocksOf(list[tryEnd], 'catch').includes(name) && !blocksOf(list[tryEnd], 'finally').includes(name)) tryEnd++;
      const catchEnd = lastOf('catch', tryEnd);
      const box: TryBox = { id: `__try${tryBoxes.length}`, name, members: new Set(), body: list.slice(i, tryEnd).map((x) => x.id), handler: new Set(list.slice(tryEnd, catchEnd).map((x) => x.id)), hasCatch: catchEnd > tryEnd, hasFinally: sp.end > catchEnd };
      tryBoxes.push(box);
      const inside = new Set([...open, name]);
      openBoxes.push(box);
      const done = walk(at, list.slice(i, tryEnd), depth, inside);
      openBoxes.pop();
      const handled = box.hasCatch ? walk([{ id: box.id, label: 'fails' }], list.slice(tryEnd, catchEnd), depth, inside)
        : box.hasFinally ? [] : [{ id: box.id, label: 'fails: ignored' }];
      // The finally runs after both, and also after a throw or a return in the try or the catch (arrows for those
      // are added below). With no way on from the try and the catch, the function ends after the finally.
      const normal = [...done, ...handled];
      const fin = list.slice(catchEnd, sp.end);
      if (fin.length) {
        const mark = { box, first: undefined as string | undefined, region: new Set(list.slice(i, catchEnd).map((x) => x.id)) };
        const outer = firstOf;
        firstOf = mark;
        const after = walk(normal, fin, depth, inside, true);
        firstOf = outer;
        finallys.push(mark);
        at = normal.length ? after : [];
      } else at = normal;
      i = sp.end;
    }
    return at;
  };
  /** What the first step follows: the entry box or the request check. */
  const startId = tails[0].id;
  tails = walk(tails, items, 0, new Set());
  if (items.length || tails[0]?.id === '__request') for (const t of tails) arrow(t, '__exit');
  else if (!innerOp) edges.push({ id: 'e:in-out', source: '__entry', target: '__exit', kind: 'control' });
  // A throw the function catches itself does not end it. Inside a try box, the box's "fails" arrow says where it
  // goes on: the innermost try around the throw that has a catch, or that ignores a failure.
  const placeOf = new Map(items.map((x, i) => [x.id, i]));
  const caughtAt = new Map<string, string>();
  const bySize = [...tryBoxes].sort((a, b) => a.members.size - b.members.size);
  for (const { id, exit } of stops) {
    if (exit.kind !== 'throw') continue;
    const by = bySize.filter((b) => b.members.has(id)).find((b) => b.hasCatch || !b.hasFinally);
    if (by) caughtAt.set(id, by.id);
  }
  // A finally also runs after a throw or a return inside its try or its catch that nothing in there catches, and
  // after a failure when the try has no catch.
  for (const f of finallys) {
    if (!f.first) continue;
    const inside = (boxId: string) => f.region.has(tryBoxes.find((b) => b.id === boxId)?.body[0] ?? '');
    for (const { id } of stops) {
      if (!f.region.has(id) || (caughtAt.has(id) && inside(caughtAt.get(id)!))) continue;
      edges.push({ id: `e:finally:${id}-${f.first}`, source: id, target: f.first, kind: 'control', label: 'finally first' });
    }
    if (!f.box.hasCatch) edges.push({ id: `e:finally:${f.box.id}-${f.first}`, source: f.box.id, target: f.first, kind: 'control', label: 'fails: finally first' });
  }
  // In a review written before a try was marked on its steps, the throw names the check of its catch (the first
  // check further down with those words) and has an arrow to it.
  const arrowTo = new Set<string>();
  for (const { id, exit } of stops) {
    if (!exit.caughtBy || caughtAt.has(id)) continue;
    const check = [...checkOver].find(([dec, under]) => checkWords.get(dec) === exit.caughtBy && under.some((u) => placeOf.get(u)! > placeOf.get(id)!))?.[0];
    if (!check) continue;
    caughtAt.set(id, check);
    arrowTo.add(id);
    edges.push({ id: `e:caught:${id}-${check}`, source: id, target: check, kind: 'branch', label: 'caught' });
  }

  for (const { id, exit } of stops) {
    // The HTTP status the recorded requests got from this exception, when one of them was rejected by it.
    const status = exit.kind === 'throw' && exit.what ? contractOp?.examples?.find((e) => e.status && e.error?.includes(exit.what!))?.status : undefined;
    const lines = 1 + (exit.message ? Math.ceil((exit.message.length + 2) / 34) : 0);
    // Under a check, the check says when it stops.
    const when = underCheck.has(id) ? undefined : exit.when;
    nodes.push({
      id, type: 'stop', width: 270, height: 44 + lines * 16 + (exit.delta ? 18 : 0) + (when ? textLines(when, 40) * 14 + 6 : 0),
      data: { exit, status, examples: examples, n: numberOf.get(id), when, api: !startEntry || startEntry.kind === 'api' || startEntry.kind === 'grpc', caught: caughtAt.has(id), caughtBelow: arrowTo.has(id), ignored: tryBoxes.some((b) => b.id === caughtAt.get(id) && !b.hasCatch) },
    });
  }
  const listedAt = new Map<string, number | undefined>();
  for (const raw of scope.steps) {
    // Under a check, the check carries the condition and what the change did to it.
    const marks = raw as Step & { beforeMark?: string };
    const step = underCheck.has(raw.id) ? ({ ...raw, condition: undefined, conditionBefore: undefined, beforeMark: marks.beforeMark === 'guard' ? undefined : marks.beforeMark } as Step) : raw;
    const node = numbered(stepNode(g, step, opts.focusOp, opts.focusPath, false, before, noExamples), numberOf.get(step.id));
    // What the checks and the try boxes around the step do not say: a check it sat in before and no longer does,
    // a try it left, a try that was already there and that it moved into.
    const then = wasById.get(raw.id);
    if (then) {
      const [now, was] = [chainOf(raw), chainOf(then)];
      const gone = underCheck.has(raw.id) ? was.filter((w, k) => w !== 'otherwise' && !now.includes(w) && !(now[k] && now[k] !== 'otherwise' && !was.includes(now[k]))) : [];
      const left = (then.try ?? []).filter((t) => !(raw.try ?? []).includes(t));
      const joined = (raw.try ?? []).filter((t) => !(then.try ?? []).includes(t) && wasTries.has(t));
      const notes = [
        node.data.condNote as string | undefined,
        gone.length ? `before: only inside the check ${gone.map((w) => `"${asQuestion(w)}"`).join(' and ')}` : undefined,
        left.length ? `before: inside the try "${left.join('", "')}"` : undefined,
        joined.length ? `before: not inside the try "${joined.join('", "')}"` : undefined,
      ].filter(Boolean).join('; ');
      if (notes && notes !== node.data.condNote) {
        const lines = (t: string | undefined) => (t ? textLines(t, 42) * 14 + 4 : 0);
        node.height += lines(notes) - lines(node.data.condNote as string | undefined);
        node.data = { ...node.data, condNote: notes };
      }
    }
    // A table's changed columns are listed once, on the first step that touches it; later steps point there.
    const cols = node.data.columns as ShapeLine[] | undefined;
    if (node.type === 'effect' && cols?.length) {
      const table = step.effect!.target;
      if (listedAt.has(table)) {
        node.height -= shapeHeight(cols, COLS_WIDTH);
        node.data = { ...node.data, columns: [], columnsAt: listedAt.get(table) };
      } else listedAt.set(table, numberOf.get(step.id));
    }
    nodes.push(node);
  }
  // A removed step under a check that is still drawn: the check says when it ran.
  for (const step of ghosts) nodes.push(stepNode(g, ghostChecks.get(step.id)?.length === chainOf(step).length ? ({ ...step, condition: undefined } as Step) : step, undefined, undefined, true));
  // The room the code box needs: the rows the compact diff shows (unchanged lines away from a change are folded
  // into one row, and it stops after DIFF_COMPACT_ROWS), with long lines wrapped.
  const diffRows = (c: CodeChange) => {
    const near = (i: number) => c.diff.slice(Math.max(0, i - DIFF_CONTEXT), i + DIFF_CONTEXT + 1).some((l) => l.t !== ' ');
    let [rows, shown] = [0, 0];
    for (let i = 0; i < c.diff.length; ) {
      let j = i + 1;
      if (!near(i)) while (j < c.diff.length && !near(j)) j++;
      if (shown++ < DIFF_COMPACT_ROWS) rows += j - i > 1 ? 1 : Math.max(1, Math.ceil(c.diff[i].text.length / 62));
      i = j;
    }
    return rows + (shown > DIFF_COMPACT_ROWS ? 1 : 0) + 2;
  };
  const diffHeight = (changes: CodeChange[]) => Math.min(56 + changes.reduce((n, c) => n + diffRows(c), 0) * 16, 460);
  if (scope.steps.length === 0 && innerOp) {
    // Before: the base revision's code, read back from the line diff.
    const source = before && innerOp.diff?.length ? innerOp.diff.filter((l) => l.t !== '+').map((l) => l.text).join('\n') : innerOp.source;
    const lines = source.split('\n').length;
    const changes = before ? [] : innerOp.changes ?? [];
    const height = changes.length ? diffHeight(changes) : Math.min(60 + lines * 15, 340);
    const unread = notOpened(g, innerOp.id);
    nodes.push({ id: '__code', type: 'code', width: changes.length ? 560 : 440, height: unread ? 74 : height, data: { opId: innerOp.id, source, changes, before, notOpened: unread } });
    edges.push({ id: 'e:in-code', source: '__entry', target: '__code', kind: 'control' }, { id: 'e:code-out', source: '__code', target: '__exit', kind: 'control' });
  }
  // A changed function whose steps, checks and stops are all drawn as they were (a write that now goes through
  // the caller's transaction): the picture alone would not say what the change did. Its code change is drawn
  // before its first step, as it is for a changed function that has no steps.
  const changedCode = !before && owner?.change === 'modified' ? owner.changes ?? [] : [];
  const marked = (n: VNode) => {
    const d = n.data as { ghost?: boolean; delta?: string; condNote?: string; added?: boolean; was?: string; exit?: { delta?: string } };
    return !!(d.ghost || d.delta || d.condNote || d.added || d.was || d.exit?.delta);
  };
  const newTry = tryBoxes.some((b) => !!current?.before && !wasTries.has(b.name));
  if (scope.steps.length > 0 && changedCode.length && !newTry && !nodes.some(marked)) {
    for (const e of edges) if (e.source === startId) Object.assign(e, { id: `e:then:__code-${e.target}`, source: '__code' });
    nodes.push({ id: '__code', type: 'code', width: 560, height: diffHeight(changedCode), data: { opId: owner!.id, source: '', changes: changedCode, before: false, notOpened: false } });
    edges.push({ id: 'e:in-code', source: startId, target: '__code', kind: 'control' });
  }

  const exampleKeys = Math.max(0, ...(examples ?? []).map((e) => exampleKeyCount(e.output ?? e.error)));
  nodes.push({
    id: '__exit',
    type: 'exit',
    width: examples?.length ? 300 : 230,
    height: 36 + (examples?.length ? 24 + Math.min(exampleKeys, 9) * 16 : 0),
    data: {
      examples,
      unwrittenIn: unwritten,
      label: rootEntry ? exitLabel[rootEntry.kind] : 'returns',
    },
  });

  // A function the example calls from several places: each step shows the entry for the call made from here. For a
  // call whose values nobody wrote, the box says that (`unwrittenIn`).
  const calls = new Map((scope.steps as CallStep[]).filter((s) => s.kind === 'call').map((s) => [s.id, s]));
  for (const n of nodes) {
    if (n.type !== 'module' || !Array.isArray(n.data.examples)) continue;
    const step = calls.get(n.id);
    const called = step?.called ?? step?.target;
    const all = n.data.examples as Example[];
    const first = forCaller(all, step?.lastWrapper ?? scopeId, step?.lastWrapper ? undefined : n.id) ?? [];
    // Behind a skipped wrapper, the entry for this call is the wrapper's own: it passes on what it gets.
    const exact = (step?.lastWrapper ? g.operations[called!]?.examples ?? [] : all).filter((e) => e.calledBy === scopeId && e.atStep === n.id);
    const unwrittenIn: string[] = [];
    const shown = new Set<Example>();
    for (const c of (g.source.examples?.cases ?? []).map((x) => x.id)) {
      const has = (e: Example) => !!e.cases?.includes(c);
      const beyond = later.above.has(c) || later.here.has(c);
      const again = !!step && isLaterCall(raw!.steps, examples, c, n.id, called);
      const entry = beyond ? undefined : again ? exact.find(has) : first.find(has);
      if (entry) shown.add(entry);
      else if ((beyond || again) && all.some(has)) unwrittenIn.push(c);
    }
    n.data = { ...n.data, examples: [...shown], unwrittenIn };
  }
  // Which steps each example runs, when the examples of the function being shown say so. A step the example does
  // not reach shows no input or output for it; the stop it ends at says so; the end of the function shows its
  // output only when the example gets there.
  if (examples?.some((e) => e.reached)) {
    const caseIds = (g.source.examples?.cases ?? []).map((c) => c.id);
    // undefined: the function being shown is not called in that example at all.
    const reachedIn = new Map(caseIds.map((c) => [c, examples.find((e) => e.cases?.includes(c))?.reached]));
    const stepIds = new Set(scope.steps.map((s) => s.id));
    for (const n of nodes) {
      if (stepIds.has(n.id)) n.data = { ...n.data, skippedIn: caseIds.filter((c) => !unwritten.includes(c) && !reachedIn.get(c)?.includes(n.id)) };
      else if (n.type === 'stop') {
        const hitIn = caseIds.filter((c) => reachedIn.get(c)?.includes(`exit:${n.id.slice('__stop'.length)}`));
        n.data = { ...n.data, hitIn };
        // Room for "this example ends here" and what it returned or threw.
        if (hitIn.length) n.height += 40;
      } else if (n.id === '__exit') n.data = { ...n.data, endsEarlyIn: caseIds.filter((c) => reachedIn.get(c)?.some((x) => x.startsWith('exit:') && !caughtAt.has(`__stop${x.slice('exit:'.length)}`))) };
    }
    // An example that runs steps of a catch left the try by a failure: at the last step of the try it runs (a call
    // that throws still ran), or in plain code right after it. Said on that step; a throw says so itself.
    const ran = (c: string, id: string) => !!reachedIn.get(c)?.includes(id.startsWith('__stop') ? `exit:${id.slice('__stop'.length)}` : id);
    for (const box of tryBoxes) {
      if (!box.hasCatch) continue;
      for (const c of caseIds) {
        if (![...box.handler].some((id) => ran(c, id))) continue;
        const last = [...box.body].reverse().find((id) => ran(c, id));
        const node = last && stepIds.has(last) ? nodes.find((n) => n.id === last) : undefined;
        if (!node) continue;
        // The called function's own entry for this call says whether it is the one that threw.
        const threw = !!(node.data.examples as Example[] | undefined)?.some((e) => e.cases?.includes(c) && e.error);
        const d = node.data as { failsIn?: string[]; failsHereIn?: string[] };
        if (!d.failsIn?.length) node.height += 32;
        node.data = { ...node.data, failsIn: [...(d.failsIn ?? []), c], failsHereIn: threw ? [...(d.failsHereIn ?? []), c] : d.failsHereIn };
      }
    }
  }
  // A step of a finally says so: it runs whether the try fails or not.
  for (const n of nodes) {
    const marks = stepById.get(n.id)?.finally ?? (n.type === 'stop' ? stopById.get(n.id)?.finally : undefined);
    if (marks?.length) n.data = { ...n.data, finallyOf: marks.at(-1) };
  }

  // Steps that commit or roll back together are drawn inside one box per transaction.
  // A stop inside the transaction is in the box too, and so is a check whose two sides are both in it. A step the
  // change removed is drawn in the box it ran in, when that transaction is still there.
  const txs = new Map<string, Set<string>>();
  const txOf = new Map<string, string>();
  for (const step of scope.steps) if (step.transaction) txOf.set(step.id, step.transaction);
  for (const { id, exit } of stops) if (exit.transaction) txOf.set(id, exit.transaction);
  const open = new Set(txOf.values());
  for (const step of ghosts) if (step.transaction && open.has(step.transaction)) txOf.set(step.id, step.transaction);
  for (const [id, over] of checkOver) {
    const tx = txOf.get(over[0]);
    if (tx && over.every((x) => txOf.get(x) === tx)) txOf.set(id, tx);
  }
  for (const [id, tx] of txOf) txs.set(tx, new Set([...(txs.get(tx) ?? []), id]));
  // The boxes: one per try and one per transaction. A box sits inside another one when everything in it is in the
  // other too (a transaction inside a try, a try inside a transaction, a try inside a try). A transaction that a
  // try cuts in two is drawn as two boxes with the same name, one inside the try and one outside.
  const boxes: { id: string; type: 'txgroup' | 'trygroup'; leaves: Set<string>; data: Record<string, unknown> }[] = tryBoxes.map((b) => ({
    id: b.id, type: 'trygroup' as const, leaves: b.members,
    data: { label: b.name, hasCatch: b.hasCatch, hasFinally: b.hasFinally, added: !before && !!current?.before && !wasTries.has(b.name) },
  }));
  // Where a box's members are in the order of the steps (a check: where the first step under it is).
  const posOf = (id: string): number => placeOf.get(id) ?? Math.min(...(checkOver.get(id) ?? []).map((x) => placeOf.get(x) ?? Infinity));
  let txCount = 0;
  for (const [tx, ids] of txs) {
    let parts = [ids];
    for (const b of tryBoxes) {
      parts = parts.flatMap((part) => {
        const inside = new Set([...part].filter((x) => b.members.has(x)));
        if (inside.size === 0 || inside.size === part.size || inside.size === b.members.size) return [part];
        // The try cuts this transaction: its steps before the try, the ones inside it and the ones after it are
        // three boxes, so that each box holds steps that run one after the other.
        const [from, to] = [Math.min(...[...b.members].map(posOf)), Math.max(...[...b.members].map(posOf))];
        const outside = [...part].filter((x) => !b.members.has(x));
        return [new Set(outside.filter((x) => posOf(x) < from)), inside, new Set(outside.filter((x) => posOf(x) >= from && posOf(x) > to)), new Set(outside.filter((x) => posOf(x) >= from && posOf(x) <= to))].filter((x) => x.size);
      });
    }
    parts.forEach((part, k) => boxes.push({ id: `__tx${txCount++}`, type: 'txgroup', leaves: part, data: { label: tx, count: ids.size, ...(parts.length > 1 ? { part: k + 1, parts: parts.length } : {}) } }));
  }
  // Smallest first; of two boxes around the same steps, the transaction is the inner one.
  boxes.sort((a, b) => a.leaves.size - b.leaves.size || (a.type === 'txgroup' ? 0 : 1) - (b.type === 'txgroup' ? 0 : 1));
  for (const n of nodes) n.parent = boxes.find((b) => b.leaves.has(n.id))?.id ?? n.parent;
  boxes.forEach((b, i) => {
    const around = boxes.slice(i + 1).find((o) => [...b.leaves].every((x) => o.leaves.has(x)));
    nodes.unshift({ id: b.id, type: b.type, width: 0, height: 0, parent: around?.id, data: b.data });
  });

  if (opts.showResources) {
    const seen = new Set<string>();
    for (const step of scope.steps) {
      const effects = step.effect ? [step.effect] : step.target ? g.operations[step.target]?.effects ?? [] : [];
      for (const effect of effects) {
        const resId = resourceId(effect);
        if (!seen.has(resId)) {
          seen.add(resId);
          nodes.push({ id: resId, type: 'resource', width: 200, height: 44, data: { kind: resourceKind(effect), target: effect.target } });
        }
        edges.push({ id: `r:${step.id}-${effectKey(effect)}`, source: step.id, target: resId, kind: effect.kind === 'db.read' ? 'read' : 'write', label: verb(effect) });
      }
    }
  }
  return { nodes, edges: [...new Map(edges.map((e) => [e.id, e])).values()], chain, addedCount: was?.addedCount };
}

/**
 * The changes to start a review from: those that no other change reaches. Each comes with the other changes
 * that following its flow down leads to (through the calls that are drawn, now or before the change), in the
 * order of the list of changes. A change that is reached only through a function nobody has read, or only from
 * an entry point that is not traced, is reached by nothing here and so is one to start from itself. Of changes
 * that call each other, the first in the list is the one to start from.
 */
export function changesInside(g: ModuleGraph): Map<string, string[]> {
  const roots = g.review.changes.map((c) => c.root);
  const place = new Map(roots.map((r, i) => [r, i]));
  const callsOf = (id: string): string[] => {
    const sc = g.scopes[id];
    if (!sc || (g.entryPoints[id] && g.entryPoints[id].analysis !== 'full')) return [];
    return [...sc.steps, ...(sc.before?.steps ?? [])].flatMap((s) => (s.kind === 'call' && s.target ? [s.target] : []));
  };
  const reached = new Map(roots.map((root) => {
    const seen = new Set<string>();
    const todo = callsOf(root);
    while (todo.length) {
      const id = todo.pop()!;
      if (id === root || seen.has(id)) continue;
      seen.add(id);
      todo.push(...callsOf(id));
    }
    return [root, seen] as const;
  }));
  const under = (c: string, d: string) => reached.get(d)!.has(c) && !(reached.get(c)!.has(d) && place.get(c)! < place.get(d)!);
  const top = roots.filter((c) => !roots.some((d) => d !== c && under(c, d)));
  return new Map(top.map((t) => [t, roots.filter((c) => c !== t && reached.get(t)!.has(c))]));
}

/** How the code diff folds: unchanged lines this far from a change are shown; the box in a flow stops after this many rows. */
export const DIFF_CONTEXT = 3;
export const DIFF_COMPACT_ROWS = 30;

/** Text lines a string takes at `per` characters a line. */
const textLines = (t: string, per: number) => Math.max(1, Math.ceil(t.length / per));

/** A condition as the question a check asks: "only when the product is not a gift card" → "the product is not a gift card?". */
export function asQuestion(cond: string): string {
  const code = /^(if|unless) \((.+)\)$/.exec(cond);
  if (code) return `${code[1] === 'unless' ? 'not ' : ''}${code[2]}?`;
  return `${cond.replace(/^(only\s+)?(when|if)\s+/i, '').replace(/[.?]$/, '')}?`;
}

/** What an effect step does, in two or three words: "write orders", "call fraud-service". */
const EFFECT_VERB: Record<Effect['kind'], string> = {
  'db.read': 'read', 'db.write': 'write', outbox: 'write outbox event', kafka: 'publish to', http: 'call', queue: 'enqueue to', event: 'emit', metric: 'record metric', log: 'log to', cache: 'use cache',
};
export const stepLabel = (step: Step): string | undefined => step.label ?? (step.effect ? `${EFFECT_VERB[step.effect.kind] ?? 'touch'} ${step.effect.target}` : undefined);

/** What the change did to a step's condition, as one line on the step. */
function conditionNote(step: Step, before: boolean): string | undefined {
  // The before view is the flow as it was: it says nothing about what the change does to a condition.
  if (before) return undefined;
  if (step.conditionBefore === undefined || step.delta) return undefined;
  if (step.conditionBefore === '') return 'condition added by this change';
  return step.condition ? `condition changed; before: ${step.conditionBefore}` : `this change removed the condition: ${step.conditionBefore}`;
}

/** A step's place in the order they run. */
function numbered(node: VNode, n: number | undefined): VNode {
  return { ...node, data: { ...node.data, n } };
}

function stepNode(g: ModuleGraph, step: Step, focusOp?: string, focusPath?: Set<string>, ghost = false, before = false, noExamples = false): VNode {
  const focus = !!focusOp && !!step.target && (step.target === focusOp || (focusOp.startsWith(MODULE_TARGET) && g.operations[step.target]?.moduleId === focusOp.slice(MODULE_TARGET.length)));
  const onPath = !focus && !!step.target && !!focusPath?.has(step.target);
  const through = (step as Step & { through?: string }).through;
  const marks = step as Step & { beforeMark?: string; conditionNow?: string };
  const label = stepLabel(step);
  const movedFrom = !ghost && !before && step.targetBefore ? `now calls another function; before: ${g.operations[step.targetBefore]?.moduleId ?? ''}.${g.operations[step.targetBefore]?.name ?? step.targetBefore}()` : undefined;
  const condNote = ghost ? undefined : conditionNote(marks, before) ?? movedFrom;
  const extra = { label, condNote, condition: step.condition, loop: step.loop, note: step.note, through, line: step.line, file: step.file, focus, onPath, delta: step.delta, conditionBefore: step.conditionBefore, ghost, beforeMark: marks.beforeMark, conditionNow: marks.conditionNow };
  // Lines the box needs above its body: the condition, what the change did to it, and what the step does.
  const head = (step.condition ? textLines(step.condition, 40) * 14 + 6 : 0) + (condNote ? textLines(condNote, 42) * 14 + 4 : 0) + (label ? textLines(label, 30) * 18 + 4 : 0);
  if (step.kind === 'call') {
    // What the module got and returned in the request being followed: one extra line pair on the node.
    const op = g.operations[step.target!];
    const examples = ghost || noExamples || (before && !untouched(op)) ? undefined : op?.examples;
    const node = moduleNode(g, step.id, step.target!, { ...extra, condition: undefined, examples, ...(before && op ? { chipsOverride: chipsBefore(op), change: 'unchanged', containsChanges: false, hasDiff: false, beforeView: true } : {}) });
    node.data.condition = step.condition;
    node.data.stepId = step.id;
    node.height += head + (examples?.length ? 40 : 0);
    return node;
  }
  const deltaLine = step.delta || marks.beforeMark === 'removed' ? 18 : 0;
  const nameLines = Math.max(1, Math.ceil((step.effect?.target.length ?? 0) / 28));
  const saidLines = step.note ? Math.ceil((step.note.length + 2) / 32) * 15 + 6 : 0;
  // Columns this change adds to, removes from or changes in the table the step reads or writes.
  const columns = !ghost && step.effect && step.effect.kind.startsWith('db.') ? shapeLines(g.tables?.[step.effect.target]?.columns, before) : [];
  return { id: step.id, type: 'effect', width: 270, height: 40 + head + (nameLines - 1) * 17 + deltaLine + saidLines + (columns.length ? 20 + shapeHeight(columns, COLS_WIDTH) : 0), data: { ...extra, effect: step.effect, columns, before } };
}

/** Same code and nothing below it changed: what was recorded on the new code holds for the old one too. */
function untouched(op: Operation | undefined): boolean {
  return !!op && op.change === 'unchanged' && !op.containsChanges;
}

export function resourceId(e: Effect): string {
  return `res:${resourceKind(e)}:${e.target}`;
}

export function resourceKind(e: Effect): 'table' | 'outbox' | 'topic' | 'service' | 'queue' | 'event' {
  if (e.kind.startsWith('db.')) return 'table';
  return ({ outbox: 'outbox', kafka: 'topic', queue: 'queue', event: 'event' } as const)[e.kind as 'outbox'] ?? 'service';
}

function verb(e: Effect): string {
  return { 'db.read': 'reads', 'db.write': 'writes', outbox: 'emits', kafka: 'produces', http: 'calls', queue: 'enqueues', event: 'emits', metric: 'records', log: 'logs to', cache: 'uses' }[e.kind];
}

// ---------------- zoom-out (impact) ----------------

export interface CallerIndex {
  /** op id -> scope ids (ops or entries) that call it directly */
  callers: Map<string, Set<string>>;
  /** op id -> entry ids that reach it */
  reach: Map<string, Set<string>>;
}

export function buildIndex(g: ModuleGraph): CallerIndex {
  const callers = new Map<string, Set<string>>();
  for (const [scopeId, scope] of Object.entries(g.scopes)) {
    const owner = g.operations[scopeId] ?? g.entryPoints[scopeId];
    if (!owner || owner.change === 'removed') continue;
    for (const step of scope.steps) {
      if (!step.target) continue;
      if (!callers.has(step.target)) callers.set(step.target, new Set());
      callers.get(step.target)!.add(scopeId);
    }
  }
  const reach = new Map<string, Set<string>>();
  const reachOf = (opId: string, stack: Set<string>): Set<string> => {
    if (reach.has(opId)) return reach.get(opId)!;
    const out = new Set<string>();
    if (stack.has(opId)) return out;
    stack.add(opId);
    for (const c of callers.get(opId) ?? []) {
      if (g.entryPoints[c]) out.add(c);
      else reachOf(c, stack).forEach((e) => out.add(e));
    }
    stack.delete(opId);
    reach.set(opId, out);
    return out;
  };
  for (const opId of Object.keys(g.operations)) reachOf(opId, new Set());
  return { callers, reach };
}

export interface ImpactOptions {
  depth: number;
  groupThreshold: number;
  expandedGroups: Set<string>;
}

export interface ImpactModel extends Model {
  maxDepth: number;
  entriesShown: number;
  entriesTotal: number;
}

/**
 * Start at an operation (or every operation of a module) and walk callers outwards, `depth` levels, until entry
 * points: "show references", like an IDE's, but up to the APIs and consumers that end up here.
 */
export function impactModel(g: ModuleGraph, index: CallerIndex, opId: string, opts: ImpactOptions): ImpactModel {
  const starts = targetOps(g, opId);
  const startSet = new Set(starts);
  const level = new Map<string, number>(starts.map((s) => [s, 0]));
  const edges: VEdge[] = [];
  let frontier = [...starts];
  let maxDepth = 0;
  for (let d = 1; frontier.length; d++) {
    const next: string[] = [];
    for (const callee of frontier) {
      for (const caller of index.callers.get(callee) ?? []) {
        if (startSet.has(caller)) continue; // the module calling itself
        if (d <= opts.depth) edges.push({ id: `c:${caller}->${callee}`, source: caller, target: callee, kind: 'call', highlight: true });
        if (level.has(caller)) continue;
        level.set(caller, d);
        if (!g.entryPoints[caller]) next.push(caller);
      }
    }
    frontier = next;
  }
  maxDepth = level.size ? Math.max(...level.values()) : 0;
  const visible = [...level.entries()].filter(([, l]) => l <= opts.depth).map(([id]) => id);
  const visibleSet = new Set(visible);
  const nodes: VNode[] = [];
  const entries = visible.filter((id) => g.entryPoints[id]);

  // Group entry points when there are too many to read (e.g. 50 APIs through one module).
  const groupOf = (entryId: string) => {
    const e = g.entryPoints[entryId];
    if (e.kind === 'api') {
      const path = e.label.split(' ')[1] ?? '';
      return `group:api ${path.split('/').slice(0, 3).join('/')}/*`;
    }
    return `group:${e.kind}`;
  };
  const grouped = new Map<string, string[]>();
  if (entries.length > opts.groupThreshold) {
    for (const id of entries) {
      const gid = groupOf(id);
      if (opts.expandedGroups.has(gid)) continue;
      grouped.set(gid, [...(grouped.get(gid) ?? []), id]);
    }
  }
  const groupFor = new Map<string, string>();
  for (const [gid, ids] of grouped) {
    if (ids.length < 2) continue;
    ids.forEach((id) => groupFor.set(id, gid));
    const items = ids.map((id) => g.entryPoints[id]);
    nodes.push({
      id: gid,
      type: 'entrygroup',
      width: 250,
      height: 74,
      data: {
        groupId: gid,
        label: gid.replace(/^group:/, '').replace(/^api /, ''),
        kind: items[0].kind,
        count: ids.length,
        warn: items.filter((e) => e.readOnly && e.effectsAdded?.some((x) => !['db.read', 'http', 'metric', 'log', 'cache'].includes(x.kind))).length,
        changed: items.filter((e) => e.containsChanges).length,
      },
    });
  }

  // Callers are shown per module (reviewers think in modules); the focus operation stays on its own.
  const nodeOf = (id: string) =>
    g.entryPoints[id] ? groupFor.get(id) ?? id : startSet.has(id) ? opId : `mod:${g.operations[id]?.moduleId ?? id}`;
  const reachOf = (ids: string[]) => new Set(ids.flatMap((o) => [...(index.reach.get(o) ?? [])]));
  const opsByModule = new Map<string, string[]>();
  for (const id of visible) {
    if (g.entryPoints[id]) {
      if (!groupFor.has(id)) nodes.push(entryNode(g.entryPoints[id], id, { compact: true }));
    } else if (id === opId) {
      nodes.push(moduleNode(g, id, id, { focus: true, inImpact: true, reach: index.reach.get(id)?.size ?? 0 }));
    } else if (startSet.has(id)) {
      if (id !== starts[0]) continue;
      // The whole module: one node listing its operations, with what the change did to any of them.
      const chips = new Map<string, Chip>();
      for (const o of starts) for (const c of chipsFor(g.operations[o])) chips.set(`${c.kind}${c.target}${c.delta ?? ''}`, c);
      const changed = starts.find((o) => g.operations[o].change !== 'unchanged');
      nodes.push(moduleNode(g, opId, changed ?? starts[0], {
        focus: true, inImpact: true, ops: starts.map((o) => g.operations[o].name), opIds: starts,
        chipsOverride: [...chips.values()], reach: reachOf(starts).size, zoomTarget: opId,
      }));
    } else {
      opsByModule.set(nodeOf(id), [...(opsByModule.get(nodeOf(id)) ?? []), id]);
    }
  }
  for (const [nid, ops] of opsByModule) {
    const chips = new Map<string, Chip>();
    for (const o of ops) for (const c of chipsFor(g.operations[o])) if (c.delta) chips.set(`${c.kind}${c.target}${c.delta}`, c);
    const reach = reachOf(ops);
    const changed = ops.find((o) => g.operations[o].change !== 'unchanged');
    nodes.push(
      moduleNode(g, nid, changed ?? ops[0], {
        compact: true,
        ops: ops.map((o) => g.operations[o].name),
        opIds: ops,
        // Only what the change did to the effects is drawn; the count is of all of them, direct or via submodules.
        chipsOverride: [...chips.values()],
        totalEffects: effectCount(g, ops),
        reach: reach.size,
      }),
    );
  }
  const finalEdges = new Map<string, VEdge>();
  for (const e of edges) {
    if (!visibleSet.has(e.source) || !visibleSet.has(e.target)) continue;
    const source = nodeOf(e.source);
    const target = nodeOf(e.target);
    if (source === target) continue;
    const key = `${source}->${target}`;
    finalEdges.set(key, { ...e, id: `c:${key}`, source, target });
  }
  return {
    nodes,
    edges: [...finalEdges.values()],
    maxDepth,
    entriesShown: entries.length,
    entriesTotal: reachOf(starts).size,
  };
}

/** Side effects of these operations now (direct and via submodules), each table / topic / service once. */
export function effectCount(g: ModuleGraph, opIds: string[]): number {
  return new Set(opIds.flatMap((o) => (g.operations[o]?.effects ?? []).map(effectKey))).size;
}

/** Lines an example value takes in a node: one per top-level key (objects) or one line. */
export function exampleKeyCount(value: unknown): number {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).length : 1;
}
