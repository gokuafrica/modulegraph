import { Handle, Position, type NodeProps } from '@xyflow/react';
import { createContext, useContext, type ReactNode } from 'react';
import type { CodeChange, Effect, Example, Exit, KindInfo, ModuleGraph } from '../../../schema/modulegraph.ts';
import { SHAPE_MAX, type Chip, type ShapeLine } from '../graph/model.ts';
import { FunctionDiff } from './DiffView.tsx';
import { exampleLabels, ObjectTree } from './ObjectTree.tsx';

export interface Actions {
  /** The flow inside an operation. `stepId`: the step of the flow on screen it is opened from. */
  drill: (opId: string, stepId?: string) => void;
  zoomOut: (opId: string) => void;
  /** Impact view of an operation, or of a whole module ("module:<id>"): who calls it, up to the entry points. */
  references: (target: string) => void;
  openEntry: (entryId: string) => void;
  expandGroup: (groupId: string) => void;
  /** Open the code-changes drawer for an operation or entry point. */
  showDiff: (id: string) => void;
}
export const ActionsContext = createContext<Actions>(null!);

/**
 * The example every node shows: one made-up request, followed through every function it reaches, so the ids and
 * data you see stay the same from the entry point down to the deepest function.
 */
export const ExampleContext = createContext<{ caseId?: string; setCase: (id: string) => void; cases: Record<string, string> }>({ setCase: () => {}, cases: {} });

/** The requests an example happened in. Graphs recorded before cases existed: one per example position. */
/** A long name (`ShipmentPlanningCoordinator`, `.planNextShipment()`) may wrap between its words, never inside one. */
export function breakable(name: string): ReactNode[] {
  return name.split(/(?=[A-Z][a-z])/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));
}

export function casesOf(e: Example, i: number): string[] {
  return e.cases ?? [`#${i}`];
}

/** The call this operation got in the given request, if the request reached it. */
export function exampleFor(examples: Example[] | undefined, caseId: string | undefined): Example | undefined {
  if (!examples?.length || !caseId) return undefined;
  return examples.find((e, i) => casesOf(e, i).includes(caseId));
}

/** The request's name, e.g. "POST /orders", for the case being shown. */
function caseName(cases: Record<string, string>, caseId: string | undefined): string | undefined {
  return caseId && !caseId.startsWith('#') ? cases[caseId] : undefined;
}

export function compact(value: unknown, max = 60): string {
  const text = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value) ?? String(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One line per top-level key of an example value, with fields added by this change highlighted. */
export function ExampleLines({ value, added }: { value: unknown; added?: Set<string> }) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <>
        {Object.entries(value as Record<string, unknown>).slice(0, 9).map(([k, v]) => (
          <div key={k} className={`example-line ${added?.has(k) ? 'added' : ''}`} title={JSON.stringify(v, null, 2)}>
            {added?.has(k) ? '+' : ''}<span className="k">{k}:</span> <span className="v">{compact(v)}</span>
          </div>
        ))}
      </>
    );
  }
  return <div className="example-line" title={JSON.stringify(value, null, 2)}><span className="v">{compact(value)}</span></div>;
}

/** Request picker on the input end of a flow. Picking one switches every node in every view to that request. */
export function ExampleTabs({ examples }: { examples: Example[] }) {
  const { caseId, setCase, cases } = useContext(ExampleContext);
  if (examples.length < 2) return null;
  // An example the agent wrote has its own name, shown under the tabs; a value picked from its input adds nothing.
  const labels = review.illustrative ? [] : exampleLabels(examples.map((e) => e.input));
  return (
    <span className="example-tabs nodrag">
      {examples.map((ex, i) => {
        const ids = casesOf(ex, i);
        const names = ids.map((id) => cases[id]).filter(Boolean);
        return (
          <button key={i} className={caseId && ids.includes(caseId) ? 'on' : ''}
            title={names.length ? `${labels[i] ? `${labels[i]}: ` : ''}${names.slice(0, 6).join('\n')}${names.length > 6 ? `\n…and ${names.length - 6} more requests` : ''}` : `call ${i + 1}`}
            onClick={(e) => { e.stopPropagation(); setCase(ids[0]); }}>
            {i + 1}{labels[i] && <span className="tab-label"> {labels[i]}</span>}
          </button>
        );
      })}
    </span>
  );
}

const UNWRITTEN = 'The example calls this function more than once, and nobody wrote down what this call gets and returns';

/** One line of what this module got and returned in the request being followed. */
function ExampleLine({ examples, skippedIn, unwrittenIn }: { examples?: Example[]; skippedIn?: string[]; unwrittenIn?: string[] }) {
  const { caseId, cases } = useContext(ExampleContext);
  // The example being followed takes another path through this function: nothing to show for this step.
  if (caseId && skippedIn?.includes(caseId)) return <div className="node-example none" title={`${caseName(cases, caseId) ?? 'The example'} does not run this step`}>not reached in this example</div>;
  if (caseId && unwrittenIn?.includes(caseId)) {
    return <div className="node-example none" title={UNWRITTEN}>values of this repeated call are not written</div>;
  }
  if (!examples?.length || !caseId) return null;
  const ex = exampleFor(examples, caseId);
  const name = caseName(cases, caseId) ?? 'this request';
  if (!ex) return <div className="node-example none" title={`Not called in ${name}`}>{review.illustrative ? 'not called in this example' : 'not called in this request'}</div>;
  const args = Object.values(ex.input);
  const input = args.length === 1 ? compact(args[0], 40) : compact(ex.input, 40);
  return (
    <div className="node-example" title={`${name}\n\nin: ${JSON.stringify(ex.input, null, 2)}\n\n${ex.error ? `throws: ${ex.error}` : `out: ${JSON.stringify(ex.output, null, 2)}`}`}>
      <div><span className="ex-tag">in</span>{input}</div>
      <div className={ex.error ? 'rejected' : ''}><span className="ex-tag">{ex.error ? (ex.status ? String(ex.status) : 'throws') : 'out'}</span>{ex.error ? compact(ex.error.replace(/^\w*Error: /, ''), 40) : ex.output === undefined ? 'nothing' : compact(ex.output, 40)}</div>
    </div>
  );
}

/** On the step where the example being followed leaves a try by a failure: it goes on at that try's catch. */
function LeavesTry({ failsIn, failsHereIn }: { failsIn?: string[]; failsHereIn?: string[] }) {
  const { caseId } = useContext(ExampleContext);
  if (!caseId || !failsIn?.includes(caseId)) return null;
  return <div className="stop-here">{failsHereIn?.includes(caseId) ? 'this step fails in this example: it goes on at the catch' : 'in this example the try fails at this step or right after it: it goes on at the catch'}</div>;
}

/** A step of a `finally` block. */
function FinallyTag({ of }: { of?: string }) {
  return of ? <span className="loop" title={`In the finally of the try "${of}": it runs whether that try fails or not, also after a throw or a return above`}>finally: always runs</span> : null;
}

/** "rejected · HTTP 422 · UnprocessableEntityException: …": what the caller got back. */
export function rejection(e: Example): string {
  return `${e.status ? `rejected · HTTP ${e.status} · ` : 'throws '}${e.error!.replace(/^Error: /, '')}`;
}

export const EFFECT_META: Record<Effect['kind'], { icon: string; label: string; cls: string }> = {
  'db.read': { icon: '⛁', label: 'DB read', cls: 'fx-read' },
  'db.write': { icon: '⛁', label: 'DB write', cls: 'fx-write' },
  outbox: { icon: '✉', label: 'outbox', cls: 'fx-outbox' },
  kafka: { icon: '⇶', label: 'Kafka', cls: 'fx-kafka' },
  http: { icon: '⇄', label: 'HTTP', cls: 'fx-http' },
  queue: { icon: '☰', label: 'queue', cls: 'fx-queue' },
  event: { icon: '⚡', label: 'in-process event', cls: 'fx-event' },
  metric: { icon: '◔', label: 'metric', cls: 'fx-metric' },
  log: { icon: '≡', label: 'log', cls: 'fx-log' },
  cache: { icon: '◫', label: 'in-memory cache', cls: 'fx-cache' },
};

/**
 * What the review being shown adds to the built-in drawing: kinds the user approved or an agent proposes, and whether
 * its examples were written by an agent. Set once per graph (`showing`), read by the boxes.
 */
const review: { kinds: Record<string, KindInfo>; illustrative: boolean; tables: NonNullable<ModuleGraph['tables']> } = { kinds: {}, illustrative: false, tables: {} };
export function showing(g: ModuleGraph): void {
  review.kinds = g.kinds ?? {};
  review.tables = g.tables ?? {};
  review.illustrative = g.source.examples?.kind === 'agent';
}

/** A kind beyond the built-in ones is drawn plainly, with its own label; a proposed one says so. */
export const fxMeta = (kind: string): { icon: string; label: string; cls: string; proposed?: boolean; means?: string } => {
  const own = EFFECT_META[kind as Effect['kind']];
  if (own) return own;
  const k = review.kinds[kind];
  return { icon: k?.icon ?? '◆', label: k?.label ?? (kind || 'other'), cls: 'fx-other', proposed: k?.proposed, means: k?.means };
};

const KIND_META: Record<string, { icon: string; label: string; cls: string }> = {
  api: { icon: '⟶', label: 'REST', cls: 'k-api' },
  grpc: { icon: '⟶', label: 'gRPC', cls: 'k-grpc' },
  consumer: { icon: '⇶', label: 'Kafka consumer', cls: 'k-consumer' },
  cron: { icon: '⏱', label: 'cron', cls: 'k-cron' },
  queue: { icon: '☰', label: 'queue worker', cls: 'k-queue' },
  event: { icon: '⚡', label: 'event listener', cls: 'k-event' },
  job: { icon: '▶', label: 'job', cls: 'k-cron' },
  input: { icon: '→', label: 'input', cls: 'k-input' },
};

const Handles = () => (
  <>
    <Handle type="target" position={Position.Left} />
    <Handle type="source" position={Position.Right} />
  </>
);

/** "+9 columns": what this change did to the table's columns, for a chip of a table that has such changes. */
function columnsTag(target: string): string | undefined {
  const cols = review.tables[target]?.columns;
  if (!cols?.length) return undefined;
  const count = (c: string) => cols.filter((x) => x.change === c).length;
  const parts = [count('added') ? `+${count('added')}` : '', count('removed') ? `−${count('removed')}` : '', count('changed') ? `±${count('changed')}` : ''].filter(Boolean);
  return `${parts.join(' ')} column${cols.length > 1 ? 's' : ''}`;
}

/** Changed rules or columns, one per line; the full list is on hover when the box cuts it short. */
export function ShapeList({ lines }: { lines: ShapeLine[] }) {
  const all = lines.map((l) => `${l.mark} ${l.text}${l.was ? ` (was: ${l.was})` : ''}`.trim()).join('\n');
  return (
    <div className="shape-list" title={all}>
      {lines.slice(0, SHAPE_MAX).map((l, i) => (
        <div key={i} className={`shape-line ${l.mark === '+' ? 'add' : l.mark === '−' ? 'del' : l.mark === '±' ? 'mod' : ''}`}>
          {l.mark && <b>{l.mark}</b>} {l.text}{l.was && <span className="shape-was"> (was: {l.was})</span>}
        </div>
      ))}
      {lines.length > SHAPE_MAX && <div className="shape-more">and {lines.length - SHAPE_MAX} more (hover to read all)</div>}
    </div>
  );
}

export function EffectChip({ chip, shapes }: { chip: Chip; shapes?: boolean }) {
  const meta = fxMeta(chip.kind);
  const cols = shapes && chip.delta !== '-' && chip.kind.startsWith('db.') ? columnsTag(chip.target) : undefined;
  return (
    <span
      className={`chip ${meta.cls} ${chip.direct ? 'direct' : 'inherited'} ${chip.delta === '+' ? 'added' : chip.delta === '-' ? 'removed' : ''}`}
      title={`${meta.means ? `${meta.label}: ${meta.means}${meta.proposed ? ' (proposed by the agent, not approved yet)' : ''}\n` : ''}${chip.kind} ${chip.target}${chip.when ? ` — only when ${chip.when}` : ''}${chip.direct ? ' (this module)' : ' (via submodules)'}${chip.delta === '+' ? ': added by this change' : chip.delta === '-' ? ': removed by this change' : ''}`}
    >
      {chip.delta && <b>{chip.delta}</b>}
      <i>{meta.icon}</i>
      <span className="chip-kind">{meta.label}</span>
      {meta.proposed && <span className="chip-proposed">proposed</span>}
      <span className="chip-target">{chip.target}</span>
      {chip.when && <span className="chip-when" title={`only when ${chip.when}`}>?</span>}
      {cols && <span className="chip-cols" title="Columns of this table changed in this change. Open the function to see which.">{cols}</span>}
    </span>
  );
}

/**
 * What the change did to this step of the flow: a new call, or a removed one (a ghost now; "removes it" in the
 * before view). A changed condition isn't repeated here: the check node and its yes/no branches already show it.
 */
function StepDelta({ delta, ghost, beforeMark, condNote }: { delta?: string; ghost?: boolean; beforeMark?: string; condNote?: string }) {
  if (beforeMark === 'removed') return <div className="step-delta del">− this change removes it</div>;
  if (ghost) return <div className="step-delta del">− removed by this change</div>;
  if (delta === 'added') return <div className="step-delta add">+ new step in this change</div>;
  if (condNote) return <div className="step-delta cond-change">± {condNote}</div>;
  return null;
}

/** A step's place in the order they run and what it does: "② write orders". */
function StepName({ n, label }: { n?: number; label?: string }) {
  if (!label) return null;
  return <div className="step-name">{n !== undefined && <span className="step-n">{n}</span>}<span>{label}</span></div>;
}

/** The condition a step runs under, on the step itself. Code-shaped guards are shown as written. */
function Cond({ text }: { text?: string }) {
  if (!text) return null;
  return <div className="cond" title={text}>{text}</div>;
}

/** "changes inside" only means something in a flow: it tells you which box to drill into. In the zoom-out
 *  view every node is there because it reaches the change, so the badge is suppressed. */
function ChangeBadge({ change, containsChanges }: { change: string; containsChanges?: boolean }) {
  if (change !== 'unchanged') return <span className={`badge b-${change}`}>{change}</span>;
  if (containsChanges) return <span className="badge b-inside" title="Something this module calls changed. Drill in.">changes inside</span>;
  return null;
}

export function ModuleNode({ data, selected }: NodeProps) {
  const d = data as {
    opId: string; title: string; operation: string; change: string; containsChanges: boolean; chips: Chip[];
    condition?: string; loop?: boolean; through?: string; uses?: { opId: string; module: string; changed: boolean }[]; focus?: boolean; onPath?: boolean; hasInternals: boolean; reach?: number;
    compact?: boolean; inImpact?: boolean; totalEffects: number; ops?: string[]; opIds?: string[]; beforeView?: boolean;
    delta?: string; conditionBefore?: string; ghost?: boolean; hasDiff?: boolean; stub?: boolean; partial?: boolean; unreadBelow?: boolean; skippedIn?: string[]; failsIn?: string[]; failsHereIn?: string[]; finallyOf?: string;
    examples?: Example[]; unwrittenIn?: string[]; stepId?: string;
    /** Impact view of a whole module: references go one level further up for the module, not one operation. */
    zoomTarget?: string;
    beforeMark?: string; conditionNow?: string;
    note?: string;
    n?: number; label?: string; condNote?: string; notOpened?: boolean; summary?: string; callers?: number;
  };
  const inside = d.containsChanges && !d.compact && !d.inImpact;
  const actions = useContext(ActionsContext);
  const extra = d.chips.length - 6;
  return (
    <div className={`node module ${d.compact ? 'compact' : ''} c-${d.change} ${inside ? 'has-changes' : ''} ${d.focus ? 'focus' : ''} ${d.onPath ? 'on-path' : ''} ${d.ghost ? 'ghost' : ''} ${d.delta === 'added' ? 'step-added' : ''} ${d.beforeMark === 'removed' ? 'step-removed' : ''} ${selected ? 'selected' : ''}`}>
      <Handles />
      <Cond text={d.condition} />
      <StepDelta delta={d.delta} ghost={d.ghost} beforeMark={d.beforeMark} condNote={d.condNote} />
      <StepName n={d.n} label={d.label} />
      <div className="module-head">
        <div>
          <div className="module-title">{!d.label && d.n !== undefined && <span className="step-n">{d.n}</span>}{breakable(d.title)}{d.loop && <span className="loop" title="Runs once per item">⟳ each</span>}<FinallyTag of={d.finallyOf} /></div>
          {d.ops ? (
            <div className="module-op">
              {d.ops.map((name, i) => (
                <button key={name} className="link op-link nodrag" title="drill in" onClick={(e) => { e.stopPropagation(); actions.drill(d.opIds![i]); }}>{breakable(`.${name}()`)}</button>
              ))}
            </div>
          ) : (
            <div className="module-op">{breakable(`.${d.operation}()`)}</div>
          )}
        </div>
        <ChangeBadge change={d.change} containsChanges={inside} />
      </div>
      {d.summary && <div className="box-summary" title={d.summary}>{d.summary}</div>}
      {d.through && <div className="via" title="Same-module wrapper, skipped (untick “skip pass-through wrappers” to see it)">through {d.through}()</div>}
      {d.note && <Said text={d.note} />}
      {!!d.uses?.length && (
        <div className="uses" title="Modules this one calls. Drill in to see how.">
          uses{' '}
          {d.uses.map((u, i) => (
            <span key={u.module}>
              {i > 0 && ' · '}
              <span className={u.changed ? 'use changed' : 'use'}>{u.module}</span>
            </span>
          ))}
        </div>
      )}
      <div className="chips">
        {d.chips.slice(0, 6).map((c) => <EffectChip key={`${c.kind}${c.target}${c.delta}`} chip={c} shapes={!d.beforeView} />)}
        {extra > 0 && <span className="chip more">+{extra} more</span>}
        {(d.stub || d.notOpened) && <span className="pure not-opened">not opened: nobody has read this yet</span>}
        {!d.stub && !d.notOpened && d.chips.length === 0 && (!d.partial || (d.compact && d.unreadBelow)) && (
          <span className="pure" title={d.compact && d.totalEffects ? 'Only what this change does to its side effects is shown here; select it to see them all.' : undefined}>
            {d.compact ? `${d.totalEffects} side effect${d.totalEffects === 1 ? '' : 's'}, none changed` : 'no side effects'}
          </span>
        )}
        {d.partial && !d.notOpened && !d.compact && <span className="chip more" title={d.unreadBelow ? 'It calls functions nobody has read yet, so its side effects are only known as far as shown here. Open those functions to see what they do.' : 'Some modules below this one are not analyzed yet. Drill in to analyze them.'}>{d.unreadBelow ? (d.chips.length ? '+ others not known yet' : 'side effects not known yet') : '+ ? below, not analyzed'}</span>}
      </div>
      {!d.compact && !d.ghost && <ExampleLine examples={d.examples} skippedIn={d.skippedIn} unwrittenIn={d.unwrittenIn} />}
      {!d.compact && !d.ghost && <LeavesTry failsIn={d.failsIn} failsHereIn={d.failsHereIn} />}
      <div className="node-actions">
        {d.hasInternals || d.change !== 'unchanged' || d.stub || d.partial || d.notOpened ? (
          <button className="link nodrag" onClick={(e) => { e.stopPropagation(); actions.drill(d.opId, d.stepId); }}>{d.stub || d.notOpened ? 'open ⤵' : 'drill in ⤵'}</button>
        ) : <span />}
        {d.hasDiff && !d.ghost && (
          <button className="link nodrag diff-link" onClick={(e) => { e.stopPropagation(); actions.showDiff(d.opId); }} title="Code changes, function by function">diff ±</button>
        )}
        <button className="link nodrag" onClick={(e) => { e.stopPropagation(); actions.zoomOut(d.zoomTarget ?? d.opId); }}
          title={`Show references: what calls this directly${d.callers !== undefined ? ` (${d.callers})` : ''}, and from there up to the ${d.reach ?? ''} entry point${d.reach === 1 ? '' : 's'} that reach it (impact view). Right-click for more.`}>
          references ⤴{d.callers !== undefined ? ` (${d.callers})` : d.reach !== undefined ? ` (${d.reach})` : ''}
        </button>
      </div>
    </div>
  );
}

export function EffectNode({ data, selected }: NodeProps) {
  const d = data as { effect: Effect; condition?: string; loop?: boolean; delta?: string; ghost?: boolean; beforeMark?: string; note?: string; n?: number; label?: string; condNote?: string; columns?: ShapeLine[]; columnsAt?: number; before?: boolean; failsIn?: string[]; failsHereIn?: string[]; finallyOf?: string };
  const meta = fxMeta(d.effect.kind);
  const where = `${FX_VERB[d.effect.kind] ?? 'touches'} ${d.effect.target} directly, not through a module (${d.effect.file ?? ''}:${d.effect.line ?? ''})`;
  return (
    <div className={`node effect ${meta.cls} ${d.ghost ? 'ghost' : ''} ${d.delta === 'added' ? 'step-added' : ''} ${d.beforeMark === 'removed' ? 'step-removed' : ''} ${selected ? 'selected' : ''}`} title={where}>
      <Handles />
      <Cond text={d.condition} />
      <StepDelta delta={d.delta} ghost={d.ghost} beforeMark={d.beforeMark} condNote={d.condNote} />
      <StepName n={d.n} label={d.label} />
      <div className="effect-row-chip"><EffectChip chip={{ kind: d.effect.kind, target: d.effect.target, direct: true }} />{d.loop && <span className="loop">⟳ each</span>}<FinallyTag of={d.finallyOf} /></div>
      {!d.ghost && <LeavesTry failsIn={d.failsIn} failsHereIn={d.failsHereIn} />}
      {d.note && <Said text={d.note} />}
      {d.columns?.length ? (
        <>
          <div className="shape-head">{d.before ? 'columns this change removes or changes' : 'columns changed in this change'}</div>
          <ShapeList lines={d.columns} />
        </>
      ) : d.columnsAt !== undefined ? (
        <div className="shape-head">{d.before ? 'changed columns' : columnsTag(d.effect.target)}: listed at step {d.columnsAt}</div>
      ) : null}
    </div>
  );
}

/** Rules on the request that this change touched. The framework checks them before the handler runs. */
export function RequestNode({ data }: NodeProps) {
  const d = data as { label: string; onFail?: string; file?: string; line?: number; lines: ShapeLine[]; before?: boolean };
  return (
    <div className={`node request ${d.before ? '' : 'changed'}`} title={`${d.file ?? ''}:${d.line ?? ''}\nChecked on the request before the handler runs. Only the rules this change touched are listed.`}>
      <Handles />
      {!d.before && <div className="step-delta mod">± request rules changed in this change</div>}
      <div className="entry-kind">☑ {d.label}</div>
      <ShapeList lines={d.lines} />
      {d.onFail && <div className="request-fail">a request that breaks a rule: {d.onFail}</div>}
    </div>
  );
}

/** The author's own words at a step, where no field of the format fit: marked so it reads as prose, not a fact the
 *  check confirmed. */
function Said({ text }: { text: string }) {
  return <div className="said-note" title="In the author's words: no field fit, so it is said here">✎ {text}</div>;
}

/** What this module's own code does, for an effect step: "publishes" an event, "writes" a table. */
const FX_VERB: Record<Effect['kind'], string> = {
  'db.read': 'reads', 'db.write': 'writes', outbox: 'writes to the outbox', kafka: 'publishes', http: 'calls', queue: 'enqueues', metric: 'records', log: 'logs to', cache: 'uses the cache', event: 'emits',
};

export function EntryNode({ data, selected }: NodeProps) {
  const d = data as {
    kind: string; label: string; change: string; containsChanges?: boolean; readOnly?: boolean; effectsAdded?: Effect[];
    via?: string; entryId?: string; compact?: boolean; summary?: string;
    examples?: Example[]; unwrittenIn?: string[]; exampleParams?: string[]; analysis?: string;
  };
  const { caseId, cases } = useContext(ExampleContext);
  const example = exampleFor(d.examples, caseId) ?? (caseId && d.unwrittenIn?.includes(caseId) ? undefined : d.examples?.[0]);
  const request = caseName(cases, caseId);
  const own = review.kinds[d.kind];
  const meta = KIND_META[d.kind] ?? (own ? { icon: own.icon ?? '◆', label: `${own.label}${own.proposed ? ' (proposed)' : ''}`, cls: 'k-input' } : KIND_META.input);
  const writes = (d.effectsAdded ?? []).filter((e) => !['db.read', 'http', 'metric', 'log', 'cache'].includes(e.kind));
  return (
    <div className={`node entry ${meta.cls} c-${d.change} ${selected ? 'selected' : ''}`}>
      <Handle type="source" position={Position.Right} />
      <Handle type="target" position={Position.Left} />
      <div className="entry-kind">
        <span>{meta.icon} {meta.label}{d.readOnly ? ' · read-only' : ''}</span>
        <ChangeBadge change={d.change} containsChanges={d.containsChanges && !d.compact} />
      </div>
      <div className="entry-label">{d.label}</div>
      {d.summary && <div className="box-summary" title={d.summary}>{d.summary}</div>}
      {d.via && <div className="via">via {d.via}</div>}
      {d.compact && d.analysis === 'reached' && <div className="via" title="Known to reach the change; its flow is analyzed when you open it">flow not analyzed yet · double-click to open</div>}
      {!example && caseId && d.unwrittenIn?.includes(caseId) && <div className="node-example none" title={UNWRITTEN}>values of this repeated call are not written</div>}
      {example && (
        <div className="example">
          <div className="example-head"><span>example · input{review.illustrative ? ' (written by the agent)' : ''}</span><ExampleTabs examples={d.examples!} /></div>
          {request && <div className="example-request" title={`Every module in every view shows what it got in this request`}>{request}</div>}
          <ObjectTree value={Object.fromEntries(d.exampleParams!.map((p) => [p, example.input[p]]))} flat />
        </div>
      )}
      {(d.effectsAdded?.length ?? 0) > 0 && (
        <div className={`entry-delta ${d.readOnly && writes.length ? 'warn' : ''}`} title={d.effectsAdded!.map((e) => `+${e.kind} ${e.target}`).join('\n')}>
          {d.change === 'added'
            ? `new entry point · ${d.effectsAdded!.length} side effects`
            : `+${d.effectsAdded!.slice(0, 3).map((e) => `${e.kind} ${e.target}`).join(', +')}${d.effectsAdded!.length > 3 ? ` +${d.effectsAdded!.length - 3} more` : ''}`}
        </div>
      )}
    </div>
  );
}

export function ExitNode({ data }: NodeProps) {
  const d = data as { label: string; examples?: Example[]; unwrittenIn?: string[]; endsEarlyIn?: string[] };
  const { caseId } = useContext(ExampleContext);
  const example = exampleFor(d.examples, caseId) ?? (caseId && d.unwrittenIn?.includes(caseId) ? undefined : d.examples?.[0]);
  return (
    <div className="node exit">
      <Handle type="target" position={Position.Left} />
      <div className="entry-kind">⇥ {d.label}</div>
      {example && (
        <div className="example">
          <div className="example-head"><span>example · output</span></div>
          {caseId && d.endsEarlyIn?.includes(caseId)
            ? <div className="example-line example-note"><span className="v">this example ends earlier, at the step marked “this example ends here”</span></div>
            : example.error
            ? <div className="example-line rejected">{rejection(example)}</div>
            : example.output === undefined ? <div className="example-line"><span className="v">nothing</span></div>
            : <ObjectTree value={example.output} flat />}
        </div>
      )}
      {/* 2px of room below the content: the box's height is measured with it. */}
      <div className="exit-end" />
    </div>
  );
}

export function ResourceNode({ data }: NodeProps) {
  const d = data as { kind: 'table' | 'outbox' | 'topic' | 'service' | 'queue' | 'event'; target: string };
  const icon = { table: '⛁', outbox: '✉', topic: '⇶', service: '☁', queue: '☰', event: '⚡' }[d.kind];
  return (
    <div className={`node resource r-${d.kind}`}>
      <Handle type="target" position={Position.Left} />
      <span className="effect-icon">{icon}</span>
      <div>
        <div className="effect-kind">{d.kind}</div>
        <div className="effect-target">{d.target}</div>
      </div>
    </div>
  );
}

export function GroupNode({ data }: NodeProps) {
  const d = data as { groupId: string; label: string; kind: string; count: number; warn: number; changed: number };
  const actions = useContext(ActionsContext);
  const meta = KIND_META[d.kind];
  return (
    <div className={`node group ${meta.cls}`}>
      <Handle type="source" position={Position.Right} />
      <div className="entry-kind"><span>{meta.icon} {d.count} {meta.label} entry points</span></div>
      <div className="entry-label">{d.label}</div>
      <div className="group-foot">
        {d.warn > 0 && <span className="warn-text">⚠ {d.warn} read-only now write</span>}
        <button className="link nodrag" onClick={() => actions.expandGroup(d.groupId)}>expand ▸</button>
      </div>
    </div>
  );
}

export function DecisionNode({ data }: NodeProps) {
  const d = data as { label: string; added?: boolean; was?: string };
  return (
    <div className={`node decision ${d.added ? 'added' : ''} ${d.was ? 'changed' : ''}`} title="A check in the code: “yes” leads to the steps it guards, “no” goes past them">
      <Handles />
      {d.added && <div className="step-delta add">+ new check in this change</div>}
      {d.was && <div className="step-delta mod">± check changed in this change</div>}
      <div className="decision-row">
        <span className="decision-icon">◇</span>
        <span className="decision-label">{d.label}</span>
      </div>
      {d.was && <div className="decision-was">before: {d.was}</div>}
    </div>
  );
}

/** Where an early `throw` / `return` ends the flow: the other side of a check. */
export function StopNode({ data }: NodeProps) {
  const d = data as { exit: Exit; status?: number; examples?: Example[]; n?: number; when?: string; api?: boolean; hitIn?: string[]; caught?: boolean; caughtBelow?: boolean; ignored?: boolean };
  const { caseId } = useContext(ExampleContext);
  // Following a request that ended here: say so.
  const ex = exampleFor(d.examples, caseId);
  // The example says which steps it runs: it ends here when this stop is one of them. Else, a recorded error that names it.
  const ends = !!caseId && !!d.hitIn?.includes(caseId);
  const here = d.hitIn ? ends : !d.caught && !!ex?.error && (!d.exit.what || ex.error.includes(d.exit.what));
  const throws = d.exit.kind === 'throw';
  // A throw the function catches itself: the flow goes on at that catch, so nothing ends here.
  if (d.caught) {
    return (
      <div className={`node stop throws caught ${d.exit.delta ? 'step-added' : ''} ${here ? 'hit' : ''}`}
        title={`${d.exit.file}:${d.exit.line}\n${d.caughtBelow ? 'This function catches the error itself: follow the "caught" arrow.' : d.ignored ? 'This throw is inside a try that ignores a failure: the function goes on after the try box.' : 'This throw is inside a try: the function goes on at the "fails" arrow of the try box.'}`}>
        <Handle type="target" position={Position.Left} />
        <Cond text={d.when} />
        {d.exit.delta && <div className="step-delta add">+ new in this change</div>}
        <div className="entry-kind">{d.n !== undefined && <span className="step-n">{d.n}</span>}⛔ {d.caughtBelow ? 'throws; caught below' : d.ignored ? 'throws; ignored by its try' : 'throws; caught by its try'}</div>
        <div className="stop-what">throws {d.exit.what ?? 'an error'}</div>
        {d.exit.message && <div className="stop-msg">“{d.exit.message}”</div>}
        {here && <div className="stop-here">{d.ignored ? 'this example throws here; the failure is ignored and it goes on' : 'this example throws here and goes on at the catch'}</div>}
        <Handle type="source" position={Position.Right} />
      </div>
    );
  }
  return (
    <div className={`node stop ${throws ? 'throws' : 'returns'} ${d.exit.delta ? 'step-added' : ''} ${here ? 'hit' : ''}`}
      title={`${d.exit.file}:${d.exit.line}${here ? '\nThe request being followed ends here.' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <Cond text={d.when} />
      {d.exit.delta && <div className="step-delta add">+ new in this change</div>}
      <div className="entry-kind">{d.n !== undefined && <span className="step-n">{d.n}</span>}{throws ? (d.status || d.api ? '⛔ rejects the request' : '⛔ stops with an error') : '↩ returns early'}{d.status ? <span className="status">HTTP {d.status}</span> : null}</div>
      <div className="stop-what">{throws ? `throws ${d.exit.what ?? 'an error'}` : `returns ${d.exit.what ?? 'nothing'}`}</div>
      {d.exit.message && <div className="stop-msg">“{d.exit.message}”</div>}
      {here && <div className="stop-here">{d.hitIn ? 'this example ends here' : 'this request ends here'}</div>}
      {ends && ex && (
        <div className="node-example" title={ex.error ? `throws: ${ex.error}` : `out: ${JSON.stringify(ex.output, null, 2)}`}>
          <div className={ex.error ? 'rejected' : ''}><span className="ex-tag">{ex.error ? (ex.status ? String(ex.status) : 'throws') : 'out'}</span>{ex.error ? compact(ex.error.replace(/^\w*Error: /, ''), 40) : ex.output === undefined ? 'nothing' : compact(ex.output, 40)}</div>
        </div>
      )}
      {/* Where its try has a finally, an arrow leads there from here. */}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/** Leaf of the drill-in: no submodules or side effects left, only code. Changed code is summarised per function. */
export function CodeNode({ data }: NodeProps) {
  const d = data as { opId: string; source: string; changes: CodeChange[]; before?: boolean; notOpened?: boolean };
  const actions = useContext(ActionsContext);
  if (d.notOpened) {
    return (
      <div className="node code">
        <Handles />
        <div className="entry-kind">not opened</div>
        <div className="pure not-opened">Nobody has read this function yet, so nothing is claimed about it. Open it from the box that calls it.</div>
      </div>
    );
  }
  if (!d.changes.length) {
    return (
      <div className="node code nowheel">
        <Handles />
        <div className="entry-kind">{d.before ? 'internal logic before this change' : 'internal logic: no submodules or side effects'}</div>
        <pre>{d.source.split('\n').map((l, i) => <div key={i} className="dl dl-ctx">{l}</div>)}</pre>
      </div>
    );
  }
  const files = new Set(d.changes.map((c) => c.file)).size;
  const n = `${d.changes.length} function${d.changes.length > 1 ? 's' : ''}${files > 1 ? ` in ${files} files` : ''}`;
  const allNew = d.changes.every((c) => c.status === 'added');
  return (
    <div className="node code nowheel">
      <Handles />
      <div className="entry-kind code-head">
        <span title={allNew ? 'All of this code is new: every line is an added line' : undefined}>{allNew ? `new code: ${n}, every line new` : `internal logic changed: ${n}`}</span>
        <button className="link nodrag" onClick={(e) => { e.stopPropagation(); actions.showDiff(d.opId); }}>open diff ▸</button>
      </div>
      <div className="code-scroll">
        {d.changes.map((c) => <FunctionDiff key={`${c.file}:${c.name}`} change={c} compact />)}
      </div>
    </div>
  );
}

/**
 * A transaction the code opens: everything drawn inside commits together or not at all. Transactions open at the same
 * time on different handles are one box, labelled as what they are: separate commits, not one atomic unit.
 */
export function TxGroupNode({ data }: NodeProps) {
  const d = data as { label: string; count: number; part?: number; parts?: number };
  const several = /^\d+ transactions\b/.test(d.label);
  // A try cuts through the transaction: it is drawn as several boxes with the same name.
  const part = d.parts ? ` · part ${d.part} of ${d.parts}` : '';
  const title = `${several
    ? `The code opens ${d.label} here: each step inside goes through one of them, and each commits on its own. One can commit while another fails: this box is not atomic.`
    : `The code opens ${d.label} here: the ${d.count} steps inside commit together or roll back together`}${d.parts ? `\nA try cuts through this transaction, so it is drawn as ${d.parts} boxes with the same name: they are one transaction.` : ''}`;
  return (
    <div className="txgroup">
      <span className="box-label" title={title}>
        {several ? <span className="tx-label">⛓ {d.label}</span> : <><span className="tx-label">⛓ one transaction</span> <span className="tx-what">{d.label}</span></>}
        {part && <span className="tx-what">{part}</span>}
      </span>
    </div>
  );
}

/**
 * A `try` block: the steps drawn inside it. When one of them fails, the function goes on at the box's "fails" arrow
 * (the steps of the catch). The box is the source of that arrow.
 */
export function TryGroupNode({ data }: NodeProps) {
  const d = data as { label: string; hasCatch: boolean; hasFinally: boolean; added?: boolean };
  return (
    <div className={`trygroup ${d.added ? 'added' : ''}`}>
      <Handle type="source" position={Position.Right} />
      <span className="box-label" title={`try: ${d.label}${d.added ? ' (new in this change)' : ''}\n${d.hasCatch ? 'When a step in this box fails, the function goes on at the "fails" arrow: the steps of the catch.' : d.hasFinally ? 'This try has no catch: when a step in this box fails, the finally steps run and the error is passed on.' : 'When a step in this box fails, the failure is ignored and the function goes on after the box.'}`}>
        {d.added && <span className="try-added">+ new · </span>}
        <span className="try-label">try</span> <span className="tx-what">{d.label}</span>
        {!d.hasCatch && d.hasFinally && <span className="tx-what"> · no catch</span>}
      </span>
    </div>
  );
}

export const nodeTypes = {
  txgroup: TxGroupNode,
  trygroup: TryGroupNode,
  module: ModuleNode,
  effect: EffectNode,
  entry: EntryNode,
  exit: ExitNode,
  resource: ResourceNode,
  entrygroup: GroupNode,
  code: CodeNode,
  decision: DecisionNode,
  request: RequestNode,
  stop: StopNode,
};
