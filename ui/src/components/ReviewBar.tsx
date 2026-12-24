import { useContext, useMemo, useState } from 'react';
import type { ModuleGraph, ReviewChange } from '../../../schema/modulegraph.ts';
import { changesInside, opTitle } from '../graph/model.ts';
import { ActionsContext } from './Nodes.tsx';

/**
 * The review's home base, always on screen: one chip per change (in the order the code reaches them), named after
 * the module where it begins; changed modules reached only through it are counted inside it, not listed again. A chip opens that
 * module's impact view and starts a new path from it, so wherever exploring leads, the change is one click away.
 * A changed handler has a chip too, named after the handler: it opens the flow of its entry point.
 * The list starts with only the changes that no other change reaches: following their flows down passes the
 * others, so each of those chips says how many are inside it. One click lists all of them.
 * Also: find any entry point or module.
 */
const MANY_CHANGES = 6;

export function ReviewBar({ g, home, onHome }: { g: ModuleGraph; home?: string; onHome: (opId: string) => void }) {
  const all = g.review.changes;
  // Reviewing starts at the changes no other change reaches; the others are met on the way down from them.
  const inside = useMemo(() => changesInside(g), [g]);
  const top = all.filter((c) => inside.has(c.root));
  // A long list takes rows of the screen away from the diagram: it starts closed, with only the change being looked at.
  const many = top.length > MANY_CHANGES;
  const fewer = top.length < all.length && !many;
  const [open, setOpen] = useState(!many && !fewer);
  // Closed, a change that is being looked at keeps its chip even when it is one of those inside another.
  const shown = open ? all : all.filter((c) => c.root === home || (fewer && inside.has(c.root)));
  const hiddenIn = (c: ReviewChange) => (!open && fewer ? inside.get(c.root) ?? [] : []);
  return (
    <div className="review-bar">
      <span className="bar-label" title={`What this change touches, in the order the code reaches it. Click one to see everything that calls it (for a changed handler: its entry point's flow); your path starts again from there.`}>
        Changes
      </span>
      {g.review.changes.length > 1 && (
        <button
          className="bar-toggle"
          data-closed={fewer ? 'top' : 'current'}
          onClick={() => setOpen(!open)}
          title={!fewer ? (open ? 'Hide the list of changes' : 'Show every change')
            : open ? `Show only the ${top.length} change${top.length > 1 ? 's' : ''} that no other change reaches. Following ${top.length > 1 ? 'their flows' : 'its flow'} down passes the other ${all.length - top.length}.`
            : `Shown: the ${top.length} change${top.length > 1 ? 's' : ''} that no other change reaches. The other ${all.length - top.length} are inside ${top.length > 1 ? 'them' : 'it'}: you pass them when you follow ${top.length > 1 ? 'their flows' : 'its flow'} down. Click to list all ${all.length}.`}
        >
          {!open ? `▸ all ${all.length}` : fewer ? `▾ top-level ${top.length}` : '▾ hide'}
        </button>
      )}
      <div className="change-chips">
        {shown.map((c) => (
          <button key={c.root} data-root={c.root} className={`change-chip ${home === c.root ? 'on' : ''}`} onClick={() => onHome(c.root)} title={changeTip(g, c, hiddenIn(c))}>
            <span className="change-name">{c.handler ?? opTitle(g, c.root)}</span>
            {hiddenIn(c).length > 0 && <span className="change-parts">+{hiddenIn(c).length} inside</span>}
            <span className={`st-dot st-${(g.entryPoints[c.root] ?? g.operations[c.root])?.change ?? 'modified'}`} />
          </button>
        ))}
        {g.review.changes.length === 0 && <span className="muted small">no module changes</span>}
      </div>
      <div className="spacer" />
      <Search g={g} />
    </div>
  );
}

/** What a change chip says on hover: why the root changed, the changed modules inside it, and how far it reaches. */
function changeTip(g: ModuleGraph, c: ReviewChange, hidden: string[] = []): string {
  // The changes this one reaches, when they have no chip of their own right now.
  const below = hidden.length ? ['', `Changed inside it (you pass ${hidden.length > 1 ? 'them' : 'it'} when you follow this flow down):`, ...hidden.map((r) => `  ${g.review.changes.find((x) => x.root === r)?.handler ?? opTitle(g, r)}`)] : [];
  // A changed handler: its chip opens the flow of its entry point.
  if (c.handler) {
    const flow = g.entryPoints[c.root]?.label ?? c.root;
    return [c.reach > 1
      ? `${c.handler}: the handler of ${c.reach} entry points.\n\nClick: the flow of ${flow}, the first of them.`
      : `${c.handler}: the handler of ${flow}.\n\nClick: its flow.`, ...below].join('\n');
  }
  const why = new Map(g.review.queue.map((q) => [q.operation, q]));
  return [
    `${opTitle(g, c.root)}: ${why.get(c.root)?.reason}`,
    ...below,
    '',
    `Reached from ${c.reach} entry point${c.reach === 1 ? '' : 's'}. Click: everything that calls it.`,
  ].join('\n');
}

function Search({ g }: { g: ModuleGraph }) {
  const actions = useContext(ActionsContext);
  const [query, setQuery] = useState('');
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const entries = Object.values(g.entryPoints)
      .filter((e) => e.change !== 'removed' && e.label.toLowerCase().includes(q))
      .map((e) => ({ id: e.id, label: e.label, kind: e.kind as string, hint: 'flow', open: () => actions.openEntry(e.id) }));
    const ops = Object.values(g.operations)
      .filter((op) => op.change !== 'removed' && opTitle(g, op.id).toLowerCase().includes(q))
      .map((op) => ({ id: op.id, label: opTitle(g, op.id), kind: 'module', hint: 'references', open: () => actions.references(op.id) }));
    // A whole module: references to any of its operations.
    const mods = Object.values(g.modules)
      .filter((m) => m.change !== 'removed' && m.name.toLowerCase().includes(q) && m.operations.length > 1)
      .map((m) => ({ id: `module:${m.id}`, label: `${m.name} (all ${m.operations.length} operations)`, kind: 'module', hint: 'references', open: () => actions.references(`module:${m.id}`) }));
    return [...entries, ...mods, ...ops].slice(0, 14);
  }, [g, query, actions]);
  return (
    <div className="search">
      <input placeholder="Find an entry point or module…" value={query} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { results[0].open(); setQuery(''); } if (e.key === 'Escape') setQuery(''); }} />
      {results.length > 0 && (
        <div className="search-results">
          {results.map((r) => (
            <div key={r.id} className="search-item" title={r.label} onClick={() => { r.open(); setQuery(''); }}>
              <span className={`kind-dot k-${r.kind}`} /><span className="search-label">{r.label}</span><span className="muted small search-hint">{r.hint}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Block types an agent proposed in this review because nothing in the list fit. The user approves or rejects each;
 * an approved one joins modulegraph's list, so every later review can use it.
 */
export function ProposedKinds({ g, onDecide }: { g: ModuleGraph; onDecide: (name: string, decision: 'approve' | 'reject') => void }) {
  const [open, setOpen] = useState(false);
  const proposed = Object.entries(g.kinds ?? {}).filter(([, k]) => k.proposed);
  if (!proposed.length) return null;
  return (
    <div className="checks-menu">
      <button className="checks-button sev-warning" onClick={() => setOpen(!open)} title="The agent met something no block type fits and proposes a new one. Nothing is added until you approve it.">
        ◆ {proposed.length} proposed block type{proposed.length > 1 ? 's' : ''}
      </button>
      {open && (
        <div className="checks-pop">
          {proposed.map(([name, k]) => (
            <div key={name} className="kind-row">
              <div>
                <div><b>{k.label}</b> <code>{name}</code> <span className="muted small">{k.for === 'effect' ? 'side effect' : 'entry point'}{k.where ? ` · first met at ${k.where}` : ''}</span></div>
                <div className="muted small">{k.means}</div>
              </div>
              <div className="kind-actions">
                <button onClick={() => onDecide(name, 'approve')} title="Add it to modulegraph's list: every later review can use it">approve</button>
                <button onClick={() => onDecide(name, 'reject')} title="Not a block type: these boxes stay plain, and agents are told not to propose it again">reject</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
