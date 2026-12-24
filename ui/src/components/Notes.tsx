import { useContext, useState } from 'react';
import type { ModuleGraph, ReviewNote } from '../../../schema/modulegraph.ts';
import { ActionsContext } from './Nodes.tsx';

/**
 * The review notes: a few short lines from an agent that read the whole diff. Answers to what the reviewer asked, what
 * to check before approving, and what the change does that the diagram does not show. Above them, what the change is. The diagram gives the overview; these are the details it can't.
 */
export function NotesPanel({ g }: { g: ModuleGraph }) {
  const notes = g.notes ?? [];
  const [open, setOpen] = useState(true);
  const actions = useContext(ActionsContext);
  const summary = g.source.intent;
  if (!notes.length && !summary) return null;
  if (!open) return <button className="notes-pill" onClick={() => setOpen(true)} title={`Show ${summary ? 'what this change does' : 'the review notes'}${summary && notes.length ? ' and the review notes' : ''}`}>✎ {notes.length ? `${notes.length} review note${notes.length > 1 ? 's' : ''}` : 'what this change does'}</button>;
  const group = (title: string, hint: string, list: ReviewNote[]) => (list.length ? (
    <section>
      <h4 title={hint}>{title}</h4>
      {list.map((n, i) => {
        const target = n.entryPoint ? g.entryPoints[n.entryPoint]?.label : n.operation;
        return (
          <div key={i} className={`note-item ${n.kind}`}>
            {n.question && <div className="note-question">{n.question}</div>}
            <div className="note-text">{n.text}</div>
            <div className="note-where">
              {n.where && <span title="Where in the code this is">{n.where}</span>}
              {target && (
                <button onClick={() => (n.entryPoint ? actions.openEntry(n.entryPoint) : actions.references(n.operation!))} title="Show it in the diagram">
                  {target} ⤵
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  ) : null);
  return (
    <aside className="notes-panel">
      <header>
        <b>✎ Review notes</b>
        <span className="muted small" title="Written by an agent that read the whole diff after the diagram was drawn. They are its reading of the code, not a recorded fact.">written by the agent</span>
        <button className="notes-close" onClick={() => setOpen(false)} title="Hide the notes">×</button>
      </header>
      {summary && (
        <section className="notes-summary">
          <h4 title="The whole change in a few sentences">What this change does</h4>
          <div className="note-text">{summary}</div>
        </section>
      )}
      {group('You asked', 'Answers to what you said about this change before the review started', notes.filter((n) => n.kind === 'asked'))}
      {group('Check before approving', 'Things in this change a reviewer should look at before approving', notes.filter((n) => n.kind === 'concern'))}
      {group('Changed, but not in the diagram', 'What this change does that the diagram has no box for', notes.filter((n) => n.kind === 'not-drawn'))}
    </aside>
  );
}
