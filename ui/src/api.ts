import type { ModuleGraph } from '../../schema/modulegraph.ts';

export type ExpandAction = 'reach' | 'entry' | 'op';

/** Where the review's server answers (`mga serve`): the page's own origin. */
const apiOf = (g: ModuleGraph) => (g.lazy ? '/api' : undefined);

/** The review as its server has it now, or undefined when no server is running. */
export async function fetchLive(g: ModuleGraph, graphId: string): Promise<ModuleGraph | undefined> {
  const api = apiOf(g);
  if (!api) return undefined;
  try {
    const res = await fetch(`${api}/graphs/${graphId}`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as ModuleGraph) : undefined;
  } catch {
    return undefined;
  }
}

/** Why a review is only a saved file here, when a server knows: shown in the top bar. Undefined when it doesn't say, or nothing answers. */
export async function savedReason(g: ModuleGraph, graphId: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${apiOf(g) ?? '/api'}/graphs/${graphId}`, { cache: 'no-store' });
    if (res.ok || res.status >= 500) return undefined;
    return ((await res.json()) as { reason?: string }).reason;
  } catch {
    return undefined;
  }
}

/** Asks the server to start an agent that reads one more part; returns the updated review. */
export async function expand(g: ModuleGraph, graphId: string, action: ExpandAction, id: string): Promise<ModuleGraph> {
  const res = await fetch(`${apiOf(g)}/graphs/${graphId}/expand`, {
    method: 'POST',
    // The server refuses a POST without this header: a page of another site cannot send it.
    headers: { 'content-type': 'application/json', 'x-modulegraph': 'expand' },
    body: JSON.stringify({ action, id }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  return (await res.json()) as ModuleGraph;
}

/** Asks the server whether it is still there: undefined when it is gone (stopped, or the review was ended). */
export async function isStale(g: ModuleGraph, graphId: string): Promise<boolean | undefined> {
  try {
    const res = await fetch(`${apiOf(g)}/graphs/${graphId}/status`, { cache: 'no-store' });
    // The dev server's proxy answers 5xx when nothing listens behind it.
    if (res.status >= 500) return undefined;
    return res.ok && ((await res.json()) as { stale?: boolean }).stale === true;
  } catch {
    return undefined;
  }
}

/** Ends the review: the server deletes everything saved for it, then stops. */
export async function endReview(g: ModuleGraph, graphId: string): Promise<string[]> {
  const res = await fetch(`${apiOf(g)}/graphs/${graphId}/done`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-modulegraph': 'done' },
    body: '{}',
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  return ((await res.json()) as { removed?: string[] }).removed ?? [];
}

/** The review the server behind this page is serving right now (empty when none is running). */
export async function servedGraphs(): Promise<string[]> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    return res.ok ? (((await res.json()) as { graphs?: string[] }).graphs ?? []) : [];
  } catch {
    return [];
  }
}

/** The user's decision on a block type an agent proposed. Approved: it joins modulegraph's list for every later review. */
export async function decideKind(g: ModuleGraph, graphId: string, name: string, decision: 'approve' | 'reject'): Promise<ModuleGraph> {
  const res = await fetch(`${apiOf(g)}/graphs/${graphId}/kinds`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-modulegraph': 'kinds' },
    body: JSON.stringify({ name, decision }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  return (await res.json()) as ModuleGraph;
}
