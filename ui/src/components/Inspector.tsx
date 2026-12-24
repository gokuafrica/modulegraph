import { useContext, useState } from 'react';
import type { Effect, Example, ModuleGraph, Operation } from '../../../schema/modulegraph.ts';
import { chipsFor, effectKey, notOpened, opTitle, shortRef, unreadBelow } from '../graph/model.ts';
import { ActionsContext, casesOf, EffectChip, EFFECT_META, fxMeta, ExampleContext } from './Nodes.tsx';
import { exampleLabels, ObjectTree } from './ObjectTree.tsx';

export type Selection =
  | { type: 'op'; id: string }
  | { type: 'entry'; id: string }
  | { type: 'resource'; id: string }
  | undefined;

/** Contract card for the clicked node: what goes in, what comes out, what it touches, and the code if you want it. */
export function Inspector({ g, selection, onClose }: { g: ModuleGraph; selection: NonNullable<Selection>; onClose: () => void }) {
  let body: React.ReactNode = null;
  if (selection.type === 'op' && g.operations[selection.id]) body = <OpCard g={g} op={g.operations[selection.id]} />;
  else if (selection.type === 'entry' && g.entryPoints[selection.id]) body = <EntryCard g={g} id={selection.id} />;
  else if (selection.type === 'resource') body = <ResourceCard g={g} id={selection.id} />;
  return (
    <aside className="inspector">
      <button className="link close" onClick={onClose} title="Close">✕</button>
      {body}
    </aside>
  );
}

function OpCard({ g, op }: { g: ModuleGraph; op: Operation }) {
  const mod = g.modules[op.moduleId];
  const [showCode, setShowCode] = useState(false);
  const actions = useContext(ActionsContext);
  const chips = chipsFor(op);
  const unread = notOpened(g, op.id);
  const below = unreadBelow(g, op.id);
  return (
    <div key={op.id}>
      <div className="insp-head">
        <div className="insp-title">{mod.name}<wbr /><span className="muted">.{op.name}()</span></div>
        <div className="insp-sub">
          {op.change !== 'unchanged' && <span className={`badge b-${op.change}`}>{op.change}</span>}
        </div>
        {op.summary && <p className="summary">{op.summary} <SummarySource source={op.summary && op.summarySource} /></p>}
        {!op.summary && <MissingDescription />}
        <div className="file" title="The diagram shows this revision of the code">{op.file}:{op.line} <span className="muted">· {revisionNote(g)}</span></div>
        <div className="insp-actions">
          <button onClick={() => actions.references(op.id)} title="Impact view: everything that calls this operation, up to the entry points (Shift+F12)">Show references ⤴</button>
          {mod.operations.length > 1 && <button onClick={() => actions.references(`module:${mod.id}`)} title="Impact view: everything that calls any operation of this module">all of {mod.name} ⤴</button>}
        </div>
      </div>

      <ExampleCalls g={g} examples={op.examples} />

      <section>
        <h4>Side effects</h4>
        {/* Never "none" for a function whose side effects nobody has read to the end: the box on the diagram says the same. */}
        {unread
          ? <div className="muted">Not opened: nobody has read this function yet.</div>
          : below
            ? <div className="muted">{chips.length ? 'Others are not known yet' : 'Not known yet'}: it calls functions nobody has read yet. Open those to see what they do.</div>
            : chips.length === 0 && <div className="muted">None: pure logic.</div>}
        {chips.map((c) => (
          <div key={`${c.kind}${c.target}${c.delta}`} className="effect-row">
            <EffectChip chip={c} />
            <span className="muted small">
              {!c.direct ? 'via submodule' : 'this module'}
            </span>
          </div>
        ))}
      </section>

      {op.changes?.length ? (
        <section>
          <h4>Code changes <span className="muted small">{op.changes.length} function{op.changes.length > 1 ? 's' : ''} · <span className="plus">+{op.changes.reduce((n, c) => n + c.added, 0)}</span> <span className="minus">−{op.changes.reduce((n, c) => n + c.removed, 0)}</span></span></h4>
          {op.changes.map((c) => (
            <button key={c.name} className="linkrow fn-row" onClick={() => actions.showDiff(op.id)} title={`${c.name}\n${c.file}:${c.line}`}>
              <span className={`st st-${c.status}`}>{c.status[0].toUpperCase()}</span>
              {/* A helper of the operation's own class needs no class name: the name stays short enough to read. */}
              <b className="fn-name">{c.name.startsWith(`${mod.className}.`) ? c.name.slice(mod.className.length + 1) : c.name}</b>
              <span className="muted small fn-file">{c.file.split('/').pop()}</span>
              <span className="counts small"><span className="plus">+{c.added}</span> <span className="minus">−{c.removed}</span></span>
            </button>
          ))}
          <div className="insp-actions"><button onClick={() => actions.showDiff(op.id)}>Open diff ▸</button></div>
        </section>
      ) : null}

      <section>
        <h4 className="clickable" onClick={() => setShowCode(!showCode)}>{showCode ? '▾' : '▸'} Code <span className="muted small">{g.source.head ? `as of ${shortRef(g.source.head)}` : ''}</span></h4>
        {showCode && (
          <pre className="code-block">
            {op.source.split('\n').map((l, i) => <div key={i} className="dl dl-ctx">{l}</div>)}
          </pre>
        )}
      </section>
    </div>
  );
}

/** Which checkout the shown code is from: reviewers comparing against files need the head, not main. */
function revisionNote(g: ModuleGraph): string {
  return `on ${shortRef(g.source.head)} (not ${shortRef(g.source.base)})`;
}

/**
 * The example calls of a function or an entry point. Clicking one follows that request through every box. Examples
 * written by an agent say so, and say which code they describe.
 */
function ExampleCalls({ g, examples }: { g: ModuleGraph; examples?: Example[] }) {
  const { caseId, setCase, cases } = useContext(ExampleContext);
  if (!examples?.length) return null;
  const labels = exampleLabels(examples.map((e) => e.input));
  return (
    <section>
      <h4>Example calls <span className="muted small">written by the review agent to illustrate the path, not recorded from a run. They describe the code after the change. Click one to follow it everywhere</span></h4>
      {examples.map((e, i) => {
        const ids = casesOf(e, i);
        const names = ids.map((id) => cases[id]).filter(Boolean);
        const on = !!caseId && ids.includes(caseId);
        return (
          <div key={i} className={`example-block blackbox ${on ? 'on' : ''}`} onClick={() => setCase(on ? caseId! : ids[0])} title={names.join('\n')}>
            <div className="bb-head">
              call {i + 1}{labels[i] && <span className="muted"> · {labels[i]}</span>}{e.calledBy && <span className="muted"> · called from {g.operations[e.calledBy] ? `${g.modules[g.operations[e.calledBy].moduleId]?.name ?? ''}.${g.operations[e.calledBy].name}` : g.entryPoints[e.calledBy]?.label ?? e.calledBy}{e.atStep ? `, at “${g.scopes[e.calledBy]?.steps.find((s) => s.id === e.atStep)?.label ?? e.atStep}”` : ''}</span>}
              {names.length > 0 && <div className="bb-requests">{on && caseId ? cases[caseId] : names[0]}{names.length > 1 ? <span className="muted"> and {names.length - 1} more request{names.length > 2 ? 's' : ''}</span> : null}</div>}
            </div>
            <div className="bb-side"><span className="bb-tag">in</span><ObjectTree value={e.input} flat /></div>
            <div className="bb-side"><span className={`bb-tag ${e.error ? 'rejected' : ''}`} title={e.error ? 'This request was answered with an error: what the code does on purpose when the check fails' : undefined}>{e.error ? (e.status ? `HTTP ${e.status}` : 'throws') : 'out'}</span>
              {e.error ? <span className="rejected">{e.status ? 'rejected: ' : ''}{e.error}</span> : e.output === undefined ? <span className="muted">nothing</span> : <ObjectTree value={e.output} flat />}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** An entry point's examples: its handler's own, else those of the one function it hands the request to. */
function entryExamples(g: ModuleGraph, id: string): Example[] | undefined {
  const entry = g.entryPoints[id];
  if (entry.examples?.length) return entry.examples;
  const steps = g.scopes[id]?.steps ?? [];
  const handedTo = steps.length === 1 && steps[0].kind === 'call' ? g.operations[steps[0].target!] : undefined;
  const enters = new Map((g.source.examples?.cases ?? []).filter((c) => c.entryPoint).map((c) => [c.id, c.entryPoint!]));
  return handedTo?.examples?.filter((e) => (e.cases ?? []).some((c) => !enters.has(c) || enters.get(c) === id));
}

function EntryCard({ g, id }: { g: ModuleGraph; id: string }) {
  const actions = useContext(ActionsContext);
  const entry = g.entryPoints[id];
  const added = new Set((entry.effectsAdded ?? []).map(effectKey));
  const effects: (Effect & { delta?: '+' | '-' })[] = [
    ...entry.effects.map((e) => ({ ...e, delta: added.has(effectKey(e)) ? ('+' as const) : undefined })),
    ...(entry.effectsRemoved ?? []).map((e) => ({ ...e, delta: '-' as const })),
  ];
  return (
    <div key={id}>
      <div className="insp-head">
        <div className="insp-title">{entry.label}</div>
        <div className="insp-sub">
          <span className="badge">{entry.kind}</span>
          {entry.readOnly && <span className="badge">read-only</span>}
          {entry.change !== 'unchanged' && <span className={`badge b-${entry.change}`}>{entry.change}</span>}
        </div>
        {entry.summary && <p className="summary">{entry.summary} <SummarySource source={entry.summarySource} /></p>}
        <div className="file">{entry.file}:{entry.line}</div>
        <div className="insp-actions"><button onClick={() => actions.openEntry(id)}>Open flow ▸</button></div>
      </div>
      <ExampleCalls g={g} examples={entryExamples(g, id)} />
      <section>
        <h4>Everything this flow touches ({entry.effects.length})</h4>
        {effects.map((e) => (
          <div key={`${effectKey(e)}${e.delta}`} className="effect-row">
            <EffectChip chip={{ kind: e.kind, target: e.target, direct: true, delta: e.delta }} />
          </div>
        ))}
      </section>
    </div>
  );
}

function ResourceCard({ g, id }: { g: ModuleGraph; id: string }) {
  const [, kind, ...rest] = id.split(':');
  const target = rest.join(':');
  const touching = Object.values(g.operations).filter((op) => op.change !== 'removed' && op.directEffects.some((e) => e.target === target));
  return (
    <div>
      <div className="insp-head">
        <div className="insp-title">{target}</div>
        <div className="insp-sub"><span className="badge">{kind}</span></div>
      </div>
      <section>
        <h4>Touched directly by</h4>
        {touching.map((op) => (
          <div key={op.id} className="linkrow">
            {op.directEffects.filter((e) => e.target === target).map((e) => <span key={e.kind} className={`chip ${fxMeta(e.kind).cls} direct`}>{fxMeta(e.kind).label}</span>)}{' '}
            {opTitle(g, op.id)}
          </div>
        ))}
      </section>
    </div>
  );
}

/** Where a description comes from: the review agent. */
function SummarySource({ source }: { source?: string }) {
  if (source === 'agent') return <span className="summary-src agent" title="Not in the code: written by the review agent after reading the code">written by the review agent</span>;
  return null;
}

/** A function with no description: no agent has read it yet. */
function MissingDescription() {
  return <div className="summary muted missing-doc"><p>Not opened: no agent has read this function yet, so nothing is said about it. Click “open” on its box to have one read it.</p></div>;
}
