import { Background, Controls, getViewportForBounds, ReactFlow, useReactFlow, useStore, useStoreApi, type Edge, type Node, type Viewport } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleGraph } from '../../schema/modulegraph.ts';
import { Inspector, type Selection } from './components/Inspector.tsx';
import { decideKind, endReview, expand, fetchLive, isStale, savedReason, servedGraphs, type ExpandAction } from './api.ts';
import { DiffPanel } from './components/DiffView.tsx';
import { edgeTypes } from './components/Edges.tsx';
import { NotesPanel } from './components/Notes.tsx';
import { ActionsContext, casesOf, ExampleContext, exampleFor, nodeTypes, showing, type Actions } from './components/Nodes.tsx';
import { NodeMenu, type MenuTarget } from './components/NodeMenu.tsx';
import { ProposedKinds, ReviewBar } from './components/ReviewBar.tsx';
import { isBox, layout, type Theme } from './graph/layout.ts';
import { buildIndex, calledAgain, changesInside, flowModel, impactModel, MODULE_TARGET, opTitle, shortRef, targetOps } from './graph/model.ts';

type View =
  /** `via`: per scope of the trail, the step of the scope before it that it was opened from, '' when only one step calls it. */
  | { mode: 'flow'; trail: string[]; via?: string[]; focus?: string; before?: boolean }
  | { mode: 'impact'; op: string; depth: number };

interface IndexEntry {
  id: string;
  title: string;
  mode: string;
  generatedAt: string;
}

/** What is under review, in words: "feature/x vs main". */
function reviewTarget(g: ModuleGraph): string {
  return `${shortRef(g.source.head)} vs ${shortRef(g.source.base)}`;
}

/** Same place in the graph (an impact view at any depth, a flow with any focus). */
function viewKey(v: View): string {
  return v.mode === 'impact' ? `impact|${v.op}` : `flow|${v.trail.join('>')}${v.via ? `|${v.via.join('>')}` : ''}`;
}

/**
 * The path from the change you started at to where you are. Going somewhere already on the path cuts it back
 * there, so it never loops and every step stays one click away.
 */
function extendPath(path: View[], next: View): View[] {
  const at = path.findIndex((v) => viewKey(v) === viewKey(next));
  return at >= 0 ? [...path.slice(0, at), next] : [...path, next];
}

/** The first `length` steps a trail was opened through; undefined when none of them matters. */
function viaOf(via: string[] | undefined, length: number): string[] | undefined {
  const kept = via?.slice(0, length);
  return kept?.some(Boolean) ? kept : undefined;
}

/** The view still makes sense after a refresh: drop what the new code no longer has. */
function stillValid(g: ModuleGraph, view: View): View | undefined {
  const exists = (id: string) => !!(g.entryPoints[id] ?? g.operations[id] ?? (id.startsWith(MODULE_TARGET) && g.modules[id.slice(MODULE_TARGET.length)]));
  if (view.mode === 'impact') return exists(view.op) ? view : undefined;
  const keep = view.trail.findIndex((id) => !exists(id));
  const trail = keep < 0 ? view.trail : view.trail.slice(0, keep);
  return trail.length ? { ...view, trail, via: viaOf(view.via, trail.length), focus: view.focus && exists(view.focus) ? view.focus : undefined } : undefined;
}

const base = import.meta.env.BASE_URL;
const FIT = { padding: 0.12, maxZoom: 1.4 };
/** The smallest zoom a flow opens at: below it the text on a box cannot be read. */
const READABLE = 0.8;

/** What a change's chip opens: what calls the function, or for a changed handler the flow of its entry point. */
function viewOfChange(g: ModuleGraph, root: string): View {
  return g.entryPoints[root] ? { mode: 'flow', trail: [root] } : { mode: 'impact', op: root, depth: 1 };
}

/**
 * The view a review opens on. A change that adds an entry point opens on that entry point's flow: the new path is
 * what the change is about. Otherwise it opens on the first of the changes that no other change reaches (the chips
 * the list of changes starts with), on what a click on its chip shows. An entry point nobody traced has no flow to
 * show, so it is taken only when there is nothing else.
 */
function firstView(g: ModuleGraph): View {
  const added = Object.values(g.entryPoints).find((e) => e.change === 'added' && e.analysis === 'full');
  if (added) return { mode: 'flow', trail: [added.id] };
  const top = [...changesInside(g).keys()];
  const root = top.find((id) => !g.entryPoints[id] || g.entryPoints[id].analysis === 'full') ?? top[0];
  return root ? viewOfChange(g, root) : { mode: 'flow', trail: [Object.keys(g.entryPoints)[0]] };
}

/**
 * Fits the picture when a view opens, when its layout was corrected and when the window is resized. A panel opening
 * or closing leaves the zoom alone: the reviewer picked it, and selecting a box must not throw it away.
 *
 * A flow too long to show whole at a readable size opens at that size instead, with its top in view (or the step
 * the reviewer came for); the fit button still shows all of it.
 *
 * `saved`: the reviewer came back to this view (Back, Forward, a breadcrumb), so it opens where they left it.
 */
function FitView({ again, flow, nodes, saved }: { again: number; flow: boolean; nodes: Node[]; saved?: Viewport }) {
  const { setViewport } = useReactFlow();
  const store = useStoreApi();
  // The pane knows its size and can be moved: before that, there is nothing to fit to.
  const ready = useStore((st) => st.width > 0 && st.height > 0 && !!st.panZoom);
  const latest = useRef(nodes);
  latest.current = nodes;
  // Taken once, when the view opens: moving the picture afterwards must not change where "back" leads.
  const back = useRef(saved);
  const fit = useCallback((opening?: boolean) => {
    if (opening && back.current) return void setViewport(back.current);
    const { width, height, minZoom } = store.getState();
    // Where the layout put each box, and the size it gave it: known before the browser has measured anything.
    const box = (n: Node) => ({ x: n.position.x, y: n.position.y, width: Number(n.style?.width) || 0, height: Number(n.style?.height) || 0 });
    const boxes = latest.current.map(box);
    if (!boxes.length || !width || !height) return;
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const all = { x: left, y: top, width: Math.max(...boxes.map((b) => b.x + b.width)) - left, height: Math.max(...boxes.map((b) => b.y + b.height)) - top };
    const whole = getViewportForBounds(all, width, height, minZoom, FIT.maxZoom, FIT.padding);
    if (!flow || whole.zoom >= READABLE) return void setViewport(whole);
    const focused = latest.current.find((n) => (n.data as { focus?: boolean }).focus);
    const anchor = box(focused ?? latest.current.find((n) => n.id === '__entry') ?? latest.current[0]);
    const x = width / 2 - (anchor.x + anchor.width / 2) * READABLE;
    const y = focused ? height / 2 - (anchor.y + anchor.height / 2) * READABLE : 24 - all.y * READABLE;
    void setViewport({ x, y, zoom: READABLE });
  }, [setViewport, store, flow]);
  // The view opened, or the picture was laid out again with the real box heights.
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => fit(true));
    return () => cancelAnimationFrame(frame);
  }, [ready, again, fit]);
  useEffect(() => {
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fit());
    };
    window.addEventListener('resize', refit);
    return () => {
      window.removeEventListener('resize', refit);
      cancelAnimationFrame(frame);
    };
  }, [fit]);
  return null;
}

function readHash(): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
}

/** Browser history entries this app owns. `guard` sits below the first view so one stray Back doesn't leave the page. */
type HistState = { mg: 'view'; graphId: string; view: View; idx: number; path?: View[] } | { mg: 'guard' };

function hashFor(graphId: string, view: View): string {
  const p = new URLSearchParams({ g: graphId });
  if (view.mode === 'flow') {
    p.set('v', 'flow');
    p.set('t', view.trail.join('|'));
    if (view.via) p.set('s', view.via.join('|'));
    if (view.focus) p.set('f', view.focus);
    if (view.before) p.set('b', '1');
  } else {
    p.set('v', 'impact');
    p.set('op', view.op);
    p.set('d', String(view.depth));
  }
  return `#${p.toString()}`;
}

export default function App() {
  const [graphId, setGraphId] = useState<string>();
  /** The code changed since the last analysis (checked when the window regains focus, and every few seconds). */
  const [g, setG] = useState<ModuleGraph>();
  const [view, setView] = useState<View>();
  const [canGoBack, setCanGoBack] = useState(false);
  const [toast, setToast] = useState<string>();
  const [diffFor, setDiffFor] = useState<string>();
  /** Lazy graphs: the analysis server is reachable, so unanalyzed parts can be expanded. */
  const [live, setLive] = useState(false);
  /** Not live: why, when the server serving the saved file knows (the project folder or branch is gone). */
  const [whySaved, setWhySaved] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [selection, setSelection] = useState<Selection>();
  const [collapsePassthrough, setCollapse] = useState(true);
  const [showResources, setShowResources] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [canvas, setCanvas] = useState<{ nodes: Node[]; edges: Edge[]; key: string; meta?: { maxDepth: number; shown: number; total: number }; chain?: string[]; addedCount?: number }>();
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('modulegraph-theme') as Theme) ?? 'dark');
  /** The example every node shows (one made-up request, followed through every function it reaches). */
  const [caseId, setCaseId] = useState<string>();
  // The model behind the picture on screen, kept to lay it out again once the real box heights are known.
  const drawn = useRef<{ key: string; model: Parameters<typeof layout>[0]; direction: 'RIGHT' | 'DOWN'; fitted?: boolean } | undefined>(undefined);
  const [refit, setRefit] = useState(0);
  /** How you got here from the change you started at: every step is a view you can click back to. */
  const [path, setPath] = useState<View[]>([]);
  /** Right-click menu on a node. */
  const [menu, setMenu] = useState<MenuTarget>();
  /** The box the first click of a double-click was on. */
  const clicked = useRef<Node>(undefined);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('modulegraph-theme', theme);
  }, [theme]);

  useEffect(() => {
    // One review at a time: the one in the link, else the one the review server is serving, else the latest saved.
    const fromLink = readHash().g;
    Promise.all([servedGraphs(), fetch(`${base}graphs/index.json`).then((r) => r.json() as Promise<IndexEntry[]>).catch(() => [] as IndexEntry[])])
      .then(([served, list]) => {
        const id = fromLink ?? served[0] ?? list[0]?.id;
        if (id) setGraphId(id);
        else setError('Nothing to review yet. Ask your agent: `/module-review <PR link, branch or two commits>`.');
      });
  }, []);

  useEffect(() => {
    if (!graphId) return;
    fetch(`${base}graphs/${graphId}.json`)
      .then((r) => r.json())
      .then((data: ModuleGraph) => {
        setG(data);
        setLive(false);
        setWhySaved(undefined);
        const notLive = () => void savedReason(data, graphId).then(setWhySaved);
        if (data.lazy) {
          fetchLive(data, graphId).then((fresh) => {
            if (!fresh) return notLive();
            setG(fresh);
            setLive(true);
          });
        } else notLive();
        setExpandedGroups(new Set());
        const h = readHash();
        if (h.g === graphId && h.v === 'flow' && h.t) {
          const trail = h.t.split('|');
          setView({ mode: 'flow', trail, via: viaOf(h.s?.split('|'), trail.length), focus: h.f, before: h.b === '1' || undefined });
        }
        else if (h.g === graphId && h.v === 'impact' && h.op) {
          setView({ mode: 'impact', op: h.op, depth: Number(h.d ?? 1) });
        }
        else setView(firstView(data));
      });
  }, [graphId]);

  // Before anything is drawn: the kinds and examples of this review, for the boxes.
  useMemo(() => { if (g) showing(g); }, [g]);
  const index = useMemo(() => (g ? buildIndex(g) : undefined), [g]);
  const caseLabels = useMemo(() => Object.fromEntries((g?.source.examples?.cases ?? []).map((c) => [c.id, c.label])), [g]);
  const exampleCtx = useMemo(() => ({ caseId, setCase: setCaseId, cases: caseLabels }), [caseId, caseLabels]);

  const graphIdRef = useRef<string>(undefined);
  graphIdRef.current = graphId;
  const gRef = useRef<ModuleGraph>(undefined);
  gRef.current = g;
  const liveRef = useRef(false);
  liveRef.current = live;
  /** Asks the review server to have an agent read one more part. False when no server answers or the agent fails. */
  const runExpand = useCallback(async (action: ExpandAction, id: string, what: string): Promise<boolean> => {
    const cur = gRef.current;
    if (!cur?.lazy) return true;
    if (!liveRef.current) {
      // The server may have started after this page loaded: look again before giving up.
      const fresh = await fetchLive(cur, graphIdRef.current!);
      if (!fresh) {
        setToast(`Nobody has read this part yet, and no review server is answering to start an agent on it. Serve the review again (\`node agents/mga.mjs serve ${graphIdRef.current}\` in the modulegraph folder), then try again.`);
        return false;
      }
      liveRef.current = true;
      setLive(true);
      gRef.current = fresh;
      setG(fresh);
    }
    setBusy(what);
    try {
      setG(await expand(cur, graphIdRef.current!, action, id));
      return true;
    } catch (err) {
      setToast(`The agent could not add this: ${String(err)}`);
      return false;
    } finally {
      setBusy(undefined);
    }
  }, []);
  /** The review is finished: the server deletes everything saved for it and stops. */
  const runDone = useCallback(async () => {
    const cur = gRef.current;
    const id = graphIdRef.current;
    if (!cur?.lazy || !id) return;
    if (!window.confirm(`End the review of ${id}?\n\nThe review server stops and everything saved for this review is deleted, so this page stops working. The reviewed code is not touched.\n\nTo see the review again, it has to be run again.`)) return;
    setBusy('ending the review');
    try {
      const removed = await endReview(cur, id);
      setLive(false);
      setError(`Review ended: the server has stopped${removed.length ? ` and ${removed.length} item${removed.length === 1 ? ' was' : 's were'} removed (${removed.join(', ')})` : ''}. You can close this tab.`);
    } catch (err) {
      setToast(`Could not end the review: ${String(err)}`);
    } finally {
      setBusy(undefined);
    }
  }, []);

  // While live: ask the server every 5 s whether it is still there (stopped, or the review was ended). After two
  // missed checks, say so and go read-only.
  useEffect(() => {
    if (!g?.lazy || !live || !graphId) return;
    let cancelled = false;
    let missed = 0;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      void isStale(g, graphId).then((x) => {
        if (cancelled) return;
        if (x !== undefined) {
          missed = 0;
          return;
        }
        if (++missed < 2) return;
        setLive(false);
        setToast('The review server has stopped. This page shows what was drawn; boxes that are not opened stay closed until the review is served again.');
      });
    };
    check();
    const timer = setInterval(check, 5000);
    window.addEventListener('focus', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [g, live, graphId]);

  const viewRef = useRef<View>(undefined);
  viewRef.current = view;
  const chainRef = useRef<string[]>(undefined);
  chainRef.current = canvas?.chain;
  const maxDepthRef = useRef<number>(undefined);
  maxDepthRef.current = canvas?.meta?.maxDepth;
  /** In-app navigation and the browser's Back/Forward share one history: every view change is a history entry. */
  const histIdx = useRef<number>((history.state as HistState | null)?.mg === 'view' ? (history.state as { idx: number }).idx : 0);
  const nextWrite = useRef<'push' | 'replace' | 'none'>('replace');
  const pathRef = useRef<View[]>([]);
  pathRef.current = path;
  /** The next view starts a new path (a change chip was clicked). */
  const newPath = useRef(false);
  /** Where the reviewer left each view (its pan and zoom), by view. */
  const leftAt = useRef(new Map<string, Viewport>());
  /** The view on screen was come back to (Back, Forward, a breadcrumb) and not opened anew: it opens where it was left. */
  const returning = useRef(false);
  const navigate = useCallback((next: View) => {
    nextWrite.current = 'push';
    returning.current = false;
    setView(next);
  }, []);
  /** To a view the reviewer was on before, by its breadcrumb: like Back, it opens where they left it. */
  const goBackTo = useCallback((earlier: View) => {
    navigate(earlier);
    returning.current = true;
  }, [navigate]);
  /** Back to a change: its impact view (for a changed handler, its entry point's flow), and the path starts again from it. */
  const goHome = useCallback((root: string) => {
    newPath.current = true;
    if (gRef.current) navigate(viewOfChange(gRef.current, root));
  }, [navigate]);

  useEffect(() => {
    const graphId = graphIdRef.current;
    if (!view || !graphId) return;
    const mode = nextWrite.current;
    nextWrite.current = 'replace';
    if (mode === 'none') return;
    const prev = pathRef.current;
    const nextPath = newPath.current || !prev.length ? [view]
      : mode === 'replace' && viewKey(prev.at(-1)!) === viewKey(view) ? [...prev.slice(0, -1), view]
      : extendPath(prev, view);
    newPath.current = false;
    setPath(nextPath);
    const url = hashFor(graphId, view);
    const st = history.state as HistState | null;
    if (mode === 'replace' && st?.mg !== 'view') {
      // First view of this tab: put a guard entry underneath it.
      history.replaceState({ mg: 'guard' } satisfies HistState, '', url);
      histIdx.current = 0;
      history.pushState({ mg: 'view', graphId, view, idx: 0, path: nextPath } satisfies HistState, '', url);
    } else if (mode === 'push') {
      histIdx.current += 1;
      history.pushState({ mg: 'view', graphId, view, idx: histIdx.current, path: nextPath } satisfies HistState, '', url);
    } else {
      history.replaceState({ mg: 'view', graphId, view, idx: histIdx.current, path: nextPath } satisfies HistState, '', url);
    }
    setCanGoBack(histIdx.current > 0);
  }, [view]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const st = e.state as HistState | null;
      if (st?.mg === 'guard') {
        histIdx.current = -1;
        setCanGoBack(false);
        setToast('This is where the review started. Press Back again to leave modulegraph.');
        return;
      }
      if (st?.mg !== 'view') {
        // A hash edited by hand (or a link to another view): read the view from the URL and adopt the entry.
        const h = readHash();
        const fromHash: View | undefined =
          h.v === 'flow' && h.t ? { mode: 'flow', trail: h.t.split('|'), via: viaOf(h.s?.split('|'), h.t.split('|').length), focus: h.f, before: h.b === '1' || undefined }
          : h.v === 'impact' && h.op ? { mode: 'impact', op: h.op, depth: Number(h.d ?? 1) } : undefined;
        if (h.g && h.g !== graphIdRef.current) {
          nextWrite.current = 'replace';
          setGraphId(h.g);
        } else if (fromHash) {
          nextWrite.current = 'replace';
          histIdx.current += 1;
          setView(fromHash);
        }
        return;
      }
      setToast(undefined);
      histIdx.current = st.idx;
      setCanGoBack(st.idx > 0);
      nextWrite.current = 'none';
      returning.current = true;
      setPath(st.path ?? [st.view]);
      if (st.graphId !== graphIdRef.current) setGraphId(st.graphId);
      else setView(st.view);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Shift+F12, as in an IDE: show references to the selected module.
  const selectionRef = useRef<Selection>(undefined);
  selectionRef.current = selection;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F12' || !e.shiftKey) return;
      const sel = selectionRef.current;
      if (sel?.type !== 'op') return;
      e.preventDefault();
      nextWrite.current = 'push';
      returning.current = false;
      setView({ mode: 'impact', op: sel.id, depth: 1 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setMenu(undefined), [view, graphId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDiffFor(undefined);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setDiffFor(undefined), [view, graphId]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!g || !index || !view || !graphId) return;
    let cancelled = false;
    if (view.mode === 'flow') {
      const scopeId = view.trail.at(-1)!;
      const model = flowModel(g, scopeId, { root: view.trail[0], trail: view.trail, via: view.via, collapsePassthrough, showResources, focusOp: view.focus, focusPath: view.focus ? ancestors(index, targetOps(g, view.focus)) : undefined, before: view.before });
      for (const n of model.nodes) {
        if (n.type !== 'module') continue;
        n.data.reach = index.reach.get(n.data.opId as string)?.size ?? 0;
        n.data.callers = callerBoxes(g, index, [n.data.opId as string]);
      }
      // Keep following the same request when this flow was part of it (drilling in from a caller); else its first.
      const start = model.nodes.find((n) => n.id === '__entry')?.data;
      const shown = start?.examples as Parameters<typeof exampleFor>[0];
      const unwritten = (start?.unwrittenIn as string[] | undefined) ?? [];
      if (shown?.length) setCaseId((cur) => (exampleFor(shown, cur) || (cur && unwritten.includes(cur)) ? cur : casesOf(shown[0], 0)[0]));
      const key = `${graphId}|${viewKey(view)}|${view.before ? 'before' : 'now'}|${collapsePassthrough}|${showResources}|${theme}|${Object.keys(g.scopes).length}`;
      layout(model, theme, 'DOWN').then((res) => {
        if (cancelled) return;
        drawn.current = { key, model, direction: 'DOWN' };
        setCanvas({ ...res, key, chain: model.chain, addedCount: model.addedCount });
      });
    } else {
      const model = impactModel(g, index, view.op, { depth: view.depth, groupThreshold: 12, expandedGroups });
      // The same count as in a flow: the boxes that call it directly.
      for (const n of model.nodes) if (n.type === 'module') n.data.callers = callerBoxes(g, index, (n.data.opIds as string[] | undefined) ?? [n.data.opId as string]);
      if (view.depth > model.maxDepth && model.maxDepth > 0) {
        setView({ ...view, depth: model.maxDepth });
        return;
      }
      const key = `${graphId}|impact|${view.op}|${view.depth}|${[...expandedGroups].join()}|${theme}|${Object.keys(g.scopes).length}`;
      layout(model, theme).then((res) => {
        if (cancelled) return;
        drawn.current = { key, model, direction: 'RIGHT' };
        setCanvas({ ...res, key, meta: { maxDepth: model.maxDepth, shown: model.entriesShown, total: model.entriesTotal } });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [g, index, view, collapsePassthrough, showResources, expandedGroups, graphId, theme]);

  // The layout places boxes by a guessed height. Once they are drawn, any box whose content is taller than its
  // guess gets its real height and the picture is laid out again, so a box never runs into the one below it. The
  // example being followed changes what some boxes say, so this is checked again when it changes.
  useEffect(() => {
    const last = drawn.current;
    if (!canvas || !last || last.key !== canvas.key) return;
    const timer = setTimeout(() => {
      const boxes = new Map([...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((el) => [el.dataset.id, el]));
      let grew = false;
      for (const n of last.model.nodes) {
        const inner = isBox(n.type) ? null : (boxes.get(n.id)?.firstElementChild as HTMLElement | null);
        if (!inner) continue;
        const needs = Math.ceil(Math.max(inner.scrollHeight + inner.offsetHeight - inner.clientHeight, inner.offsetHeight));
        if (needs > n.height + 1) { n.height = needs + 2; grew = true; }
      }
      if (!grew) { last.fitted = true; return; }
      void layout(last.model, theme, last.direction).then((res) => {
        setCanvas((cur) => (cur && cur.key === last.key ? { ...cur, ...res } : cur));
        // Fit again only for the first correction of a view, not when the reviewer switches examples later.
        if (!last.fitted) { last.fitted = true; setRefit((n) => n + 1); }
      });
    }, 50);
    return () => clearTimeout(timer);
  }, [canvas, caseId, theme]);

  const actions: Actions = useMemo(
    () => ({
      drill: async (opId, stepId) => {
        const cg = gRef.current;
        const op = cg?.operations[opId];
        if (cg?.lazy && !op?.lazy?.calleesLoaded) {
          // An agent that could not read it leaves nothing to show: stay where the reviewer was.
          if (!(await runExpand('op', opId, opId))) return;
        }
        const cur = viewRef.current;
        const trail = cur?.mode === 'flow' ? [...cur.trail.slice(0, -1), ...(chainRef.current ?? cur.trail.slice(-1))] : [];
        const from = trail.at(-1);
        const kept = trail.map((id, i) => ({ id, via: (cur?.mode === 'flow' && cur.via?.[i]) || '' })).map((t, i) => (trail[i - 1] === opId ? { ...t, via: '' } : t)).filter((t) => t.id !== opId);
        const next = [...kept, { id: opId, via: from && stepId && gRef.current && calledAgain(gRef.current, from, stepId) ? stepId : '' }];
        navigate({ mode: 'flow', trail: next.map((t) => t.id), via: viaOf(next.map((t) => t.via), next.length), focus: cur?.mode === 'flow' ? cur.focus : undefined, before: cur?.mode === 'flow' ? cur.before : undefined });
      },
      zoomOut: (opId) => {
        const cur = viewRef.current;
        // Already zoomed out from this module: go one more level up instead of re-opening the same view.
        if (cur?.mode === 'impact' && cur.op === opId) {
          setView({ ...cur, depth: Math.min(cur.depth + 1, maxDepthRef.current ?? cur.depth + 1) });
          return;
        }
        navigate({ mode: 'impact', op: opId, depth: 1 });
      },
      references: (target) => navigate({ mode: 'impact', op: target, depth: 1 }),
      openEntry: async (entryId) => {
        const cg = gRef.current;
        if (cg?.lazy && cg.entryPoints[entryId]?.analysis !== 'full') {
          const ok = await runExpand('entry', entryId, `the flow of ${cg.entryPoints[entryId]?.label ?? entryId}`);
          if (!ok) return;
        }
        const cur = viewRef.current;
        navigate({ mode: 'flow', trail: [entryId], focus: cur?.mode === 'impact' ? cur.op : cur?.mode === 'flow' ? cur.focus : undefined });
      },
      expandGroup: (gid) => setExpandedGroups((s) => new Set([...s, gid])),
      showDiff: (id) => setDiffFor(id),
    }),
    [navigate, runExpand],
  );

  if (error) return <div className="splash">{error}</div>;
  if (!g || !index || !view) return <div className="splash">Loading…</div>;

  const selectionFor = (node: Node): Selection => {
    const d = node.data as Record<string, string>;
    if (d.opId) return { type: 'op', id: d.opId };
    if (d.entryId) return { type: 'entry', id: d.entryId };
    if (node.type === 'resource') return { type: 'resource', id: node.id };
    if (node.id === '__entry' && view.mode === 'flow' && g.entryPoints[view.trail[0]] && view.trail.length === 1) return { type: 'entry', id: view.trail[0] };
    if (node.id === '__entry' && view.mode === 'flow' && g.operations[view.trail.at(-1)!]) return { type: 'op', id: view.trail.at(-1)! };
    return undefined;
  };
  const onNodeContextMenu = (e: React.MouseEvent, node: Node) => {
    e.preventDefault();
    const d = node.data as { opId?: string; opIds?: string[]; entryId?: string; stepId?: string };
    const sel = selectionFor(node);
    const opIds = d.opIds ?? (d.opId ? [d.opId] : sel?.type === 'op' ? [sel.id] : undefined);
    const entryId = d.entryId ?? (sel?.type === 'entry' ? sel.id : undefined);
    const box = (e.currentTarget as HTMLElement).closest('.canvas')!.getBoundingClientRect();
    // Kept inside the canvas: the menu is up to 420 wide and a few rows tall.
    const inside = (at: number, room: number, size: number) => Math.max(8, Math.min(at, room - size));
    setMenu({ x: inside(e.clientX - box.left, box.width, 430), y: inside(e.clientY - box.top, box.height, 230), opIds, stepId: d.stepId, entryId, resourceId: node.type === 'resource' ? node.id : undefined, selection: sel });
  };
  const onNodeClick = (e: React.MouseEvent, node: Node) => {
    if (e.detail === 1 && !(e.target as Element).closest('button')) clicked.current = node;
    const sel = selectionFor(node);
    if (sel) setSelection(sel);
  };
  // The second click of a double-click on a box presses nothing the moved picture or the side panel put under it.
  const onAnyClick = (e: React.MouseEvent) => {
    if (e.detail === 1) clicked.current = undefined;
    else if (clicked.current && (e.target as Element).closest('button, a')) e.stopPropagation();
  };
  // A double-click opens the box its first click was on. That click also opens the side panel, which can move the
  // picture, so the second one may land beside the box or on another one.
  const onDoubleClick = () => {
    const d = clicked.current?.data as Record<string, string> | undefined;
    clicked.current = undefined;
    if (d?.opId) actions.drill(d.opId, d.stepId);
    else if (d?.entryId && !(view.mode === 'flow' && view.trail.length === 1 && view.trail[0] === d.entryId)) actions.openEntry(d.entryId);
  };

  const label = (id: string) => g.entryPoints[id]?.label ?? opTitle(g, id);

  return (
    <ActionsContext.Provider value={actions}>
     <ExampleContext.Provider value={exampleCtx}>
      <div className={`app no-left ${selection ? '' : 'no-right'}`} onClickCapture={onAnyClick} onDoubleClick={onDoubleClick}>
        <header className="topbar">
          <div className="brand">◇ modulegraph <span className="muted">module-level review</span></div>
          <div className="review-title" title={[g.source.title, g.source.head && g.source.base && `${g.source.head} vs ${g.source.base}`].filter(Boolean).join('\n')}>
            <div className="review-name">{g.source.title ?? reviewTarget(g)}</div>
            <div className="muted small">{reviewTarget(g)} · {g.service} · {Object.keys(g.modules).length} modules · {Object.keys(g.entryPoints).length} entry points</div>
          </div>
          {g.lazy && live && (
            <button className="refresh done" disabled={!!busy} onClick={() => void runDone()}
              title="Finished reviewing? Stops this review's server and deletes everything saved for it. The reviewed code is not touched.">
              ✓ done
            </button>
          )}
          {g.lazy && live && (
            <span className="lazy-badge live"
              title="Written by agents: only what they have read is drawn. Opening a “not opened” box or an untraced entry point starts an agent that reads just that.">
              ● live · {g.lazy.stats.entryPointsAnalyzed} of {g.lazy.stats.entryPointsKnown} entry points traced
            </span>
          )}
          {!live && <SavedBadge g={g} graphId={graphId!} why={whySaved} />}
          <ProposedKinds g={g} onDecide={(name, decision) => {
            void decideKind(g, graphId!, name, decision)
              .then((next) => { setG(next); setToast(decision === 'approve' ? `“${name}” is approved: it is in modulegraph's list now, for every later review.` : `“${name}” is rejected: its boxes stay plain.`); })
              .catch((err) => setToast(`Could not save the decision (is the review server running?): ${String(err)}`));
          }} />
          <div className="spacer" />
          <label className="small"><input type="checkbox" checked={collapsePassthrough} onChange={(e) => setCollapse(e.target.checked)} /> skip pass-through wrappers</label>
          <label className="small"><input type="checkbox" checked={showResources} onChange={(e) => setShowResources(e.target.checked)} /> show data sources &amp; sinks</label>
          <button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="Toggle dark mode">
            {theme === 'dark' ? '☀ light' : '☾ dark'}
          </button>
        </header>
        <main className="canvas">
          <ReviewBar g={g} home={path[0]?.mode === 'impact' ? path[0].op : path[0]?.trail[0]} onHome={goHome} />
          <div className="crumbs">
            <button disabled={!canGoBack} onClick={() => history.back()} title="Same as the browser's Back button">← back</button>
            {path.slice(0, -1).map((v, i) => (
              <span key={viewKey(v)} className="path-step">
                <button className="path-chip" onClick={() => goBackTo(v)} title={v.mode === 'impact' ? `Impact view: everything that calls ${opTitle(g, v.op)}` : `Flow view: ${v.trail.map(label).join(' › ')}`}>
                  <span className={`mini-tag ${v.mode}`}>{v.mode}</span><span className="path-name">{v.mode === 'impact' ? opTitle(g, v.op) : label(v.trail.at(-1)!)}</span>
                </button>
                <span className="sep">→</span>
              </span>
            ))}
            {view.mode === 'flow' ? (
              <>
                <span className="mode-tag" title="Flow view: one entry point or operation, step by step, module by module">flow</span>
                {view.trail.map((id, i) => (
                  <span key={id + i} className="crumb">
                    {i > 0 && <span className="sep">›</span>}
                    <button className="link" onClick={() => (i < view.trail.length - 1 ? goBackTo : navigate)({ mode: 'flow', trail: view.trail.slice(0, i + 1), via: viaOf(view.via, i + 1), focus: view.focus })}>{label(id)}</button>
                  </span>
                ))}
                {view.focus && (
                  <span className="focus-tag" title="Highlighted because you came here from its zoom-out view">
                    focus: {opTitle(g, view.focus)} <button className="link" onClick={() => setView({ ...view, focus: undefined })}>✕</button>
                  </span>
                )}
                {(() => {
                  const scopeId = canvas?.chain?.at(-1) ?? view.trail.at(-1)!;
                  const n = (g.operations[scopeId]?.changes ?? g.entryPoints[scopeId]?.changes)?.length ?? 0;
                  const owner = g.operations[scopeId] ?? g.entryPoints[scopeId];
                  // Now / before: the same flow as on the base revision, for a modified operation or entry point.
                  const canCompare = owner?.change === 'modified';
                  // "steps differ" only when a step or stop was added, removed, or put under another condition.
                  const sc = g.scopes[scopeId];
                  const differ = !!sc?.before && (
                    sc.steps.some((s) => s.delta || s.conditionBefore !== undefined || s.targetBefore !== undefined) || !!sc.removedSteps?.length
                    || (sc.exits ?? []).some((x) => x.delta || x.whenBefore !== undefined)
                    || (sc.before.exits?.length ?? 0) !== (sc.exits ?? []).filter((x) => !x.delta).length
                    // A step that is still there, in other checks or another try than before.
                    || sc.before.steps.some((b) => { const h = sc.steps.find((x) => x.id === b.id); return !!h && JSON.stringify([h.within ?? [], h.try ?? []].flat()) !== JSON.stringify([b.within ?? [], b.try ?? []].flat()); })
                  );
                  const steps = differ ? 'steps differ' : 'same steps; code inside changed';
                  const base = shortRef(g.source.base) || 'HEAD';
                  return (
                    <>
                      {(canCompare || view.before) && (
                        <span className="seg" title={`Compare this flow with ${base}: ${steps}`}>
                          <button className={view.before ? '' : 'on'} onClick={() => setView({ ...view, before: undefined })}>now</button>
                          <button className={view.before ? 'on before' : ''} onClick={() => setView({ ...view, before: true })}>before</button>
                        </span>
                      )}
                      {n ? <button className="diff-crumb" onClick={() => setDiffFor(scopeId)} title="Code changes behind this flow, function by function">code changes ± ({n})</button> : null}
                      {view.before && (
                        <span className="before-note">
                          {owner && owner.change === 'unchanged' && !owner.containsChanges
                            ? `as on ${base}: this change doesn't touch it, so it is the same as now`
                            : `as on ${base}${canCompare ? `: ${steps}` : ''}${canvas?.addedCount ? ` · ${canvas.addedCount} step${canvas.addedCount > 1 ? 's' : ''} this change adds not shown` : ''}${g.source.examples ? ' · examples of changed modules hidden (they are for the new code)' : ''}`}
                        </span>
                      )}
                    </>
                  );
                })()}
                {(canvas?.chain?.length ?? 0) > 1 && (
                  <span className="muted small">
                    {' '}› {canvas!.chain!.slice(1).map((id) => (
                      <button key={id} className="link muted" onClick={() => setSelection({ type: 'op', id })} title="pass-through wrapper, skipped">{label(id)}</button>
                    ))}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="mode-tag impact" title="Impact view: this module and everything that calls it, up to the entry points">impact</span>
                <b>{opTitle(g, view.op)}</b>
                <span className="muted small">
                  {' '}{canvas?.meta?.shown ?? 0} of {canvas?.meta?.total ?? 0} entry points shown · {view.depth} level{view.depth > 1 ? 's' : ''} up
                </span>
                <button disabled={view.depth <= 0} onClick={() => setView({ ...view, depth: view.depth - 1 })}>− zoom in</button>
                <button
                  disabled={!!canvas?.meta && view.depth >= canvas.meta.maxDepth}
                  onClick={() => setView({ ...view, depth: view.depth + 1 })}>zoom out +</button>
                <button
                  disabled={!!canvas?.meta && view.depth >= canvas.meta.maxDepth}
                  onClick={async () => {
                    for (const op of g.lazy ? targetOps(g, view.op) : []) if (!(await runExpand('reach', op, `every entry point that reaches ${opTitle(g, op)}`))) return;
                    setView({ ...view, depth: 99 });
                  }}>all entry points</button>
                {expandedGroups.size > 0 && <button onClick={() => setExpandedGroups(new Set())}>regroup</button>}
              </>
            )}
          </div>
          {/* The diagram and what floats over it: the notes sit below the bars, however tall those are. */}
          <div className="stage">
          {canvas && (
            <ReactFlow
              key={canvas.key}
              nodes={canvas.nodes}
              edges={canvas.edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              colorMode={theme}
              nodesDraggable={false}
              onNodeClick={onNodeClick}
              // The canvas would zoom on a double-click, and keep the event from the boxes.
              zoomOnDoubleClick={false}
              onNodeContextMenu={onNodeContextMenu}
              onPaneClick={() => setSelection(undefined)}
              onMoveEnd={(_, at) => { if (view) leftAt.current.set(viewKey(view), at); }}
              minZoom={0.15}
              nodesConnectable={false}
            >
              <Background gap={24} color={theme === 'dark' ? '#1e293b' : '#e2e8f0'} />
              <Controls showInteractive={false} fitViewOptions={FIT} />
              <FitView again={refit} flow={view?.mode === 'flow'} nodes={canvas.nodes} saved={returning.current && view ? leftAt.current.get(viewKey(view)) : undefined} />
            </ReactFlow>
          )}
          <NotesPanel g={g} />
          {busy && <div className="busy">{`⏳ an agent is reading ${busy}… this can take a minute or two`}</div>}
          </div>
          {menu && <NodeMenu g={g} at={menu} onClose={() => setMenu(undefined)} onDetails={() => setSelection(menu.selection)} />}
          <Legend />
          {toast && <div className="toast">{toast}</div>}
          {diffFor && (g.operations[diffFor]?.changes ?? g.entryPoints[diffFor]?.changes)?.length ? (
            <DiffPanel title={label(diffFor)} changes={(g.operations[diffFor]?.changes ?? g.entryPoints[diffFor]?.changes)!} onClose={() => setDiffFor(undefined)} />
          ) : null}
        </main>
        {selection && <Inspector g={g} selection={selection} onClose={() => setSelection(undefined)} />}
      </div>
     </ExampleContext.Provider>
    </ActionsContext.Provider>
  );
}

/**
 * A review shown from its saved file: no server is behind it, so there is no done button and a click cannot start an
 * agent. Says so, and the command that serves it again, instead of silently leaving the buttons out.
 */
function SavedBadge({ g, graphId, why }: { g: ModuleGraph; graphId: string; why?: string }) {
  const serve = `node agents/mga.mjs serve ${graphId}`;
  const stats = g.lazy ? ` · ${g.lazy.stats.entryPointsAnalyzed} of ${g.lazy.stats.entryPointsKnown} entry points traced` : '';
  const title = [
    `This page shows the saved review file${stats}: no review server is answering, so the done button is off and a “not opened” box cannot be opened.`,
    why ? `Why: ${why}.` : '',
    `In the modulegraph folder, \`${serve}\` serves it again.`,
  ].filter(Boolean).join('\n\n');
  return (
    <span className="lazy-badge saved" title={title}>
      ○ saved{why ? `: ${why}` : <>: <code>{serve}</code> serves it again</>}
    </span>
  );
}

function Legend() {
  return (
    <div className="legend">
      <span><i className="sw modified" /> modified</span>
      <span><i className="sw added" /> added</span>
      <span><i className="sw inside" /> changes inside</span>
      <span className="chip fx-read direct">read</span>
      <span className="chip fx-write direct">write</span>
      <span className="chip fx-outbox direct">outbox</span>
      <span className="chip fx-kafka direct">kafka</span>
      <span className="chip fx-http direct">http</span>
      <span className="chip fx-queue direct">queue</span>
      <span className="chip fx-event direct">event</span>
      <span><span className="step-n">1</span> steps run top to bottom, in number order</span>
      <span><span className="legend-decision">◇</span> a check: yes / no</span>
      <span className="muted">solid chip = this module · outlined = via submodules · “not opened” = nobody has read it yet</span>
    </div>
  );
}

/**
 * How many boxes "references" shows one level up: entry points that call these operations directly, and the modules
 * of the operations that do (callers are drawn per module).
 */
function callerBoxes(g: ModuleGraph, index: ReturnType<typeof buildIndex>, opIds: string[]): number {
  const own = new Set(opIds);
  const boxes = new Set<string>();
  for (const id of opIds) for (const c of index.callers.get(id) ?? []) if (!own.has(c)) boxes.add(g.entryPoints[c] ? c : `mod:${g.operations[c]?.moduleId ?? c}`);
  return boxes.size;
}

/** Operations that (transitively) call these: the path to highlight in a flow. */
function ancestors(index: ReturnType<typeof buildIndex>, opIds: string[]): Set<string> {
  const out = new Set<string>();
  const queue = [...opIds];
  while (queue.length) {
    for (const c of index.callers.get(queue.pop()!) ?? []) {
      if (!out.has(c)) {
        out.add(c);
        queue.push(c);
      }
    }
  }
  return out;
}
