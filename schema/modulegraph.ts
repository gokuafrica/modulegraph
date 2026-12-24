/**
 * modulegraph/v1: the review file. Agents write the diagram file; the build (`agents/fill.mjs`) turns it into this
 * file, and the review page (`ui/`) reads it.
 */

/** `queue`: a background job (BullMQ, SQS). `event`: an in-process event (EventEmitter2, Nest `@OnEvent`). */
export type EffectKind = 'db.read' | 'db.write' | 'outbox' | 'kafka' | 'http' | 'queue' | 'event' | 'metric' | 'log' | 'cache';
export type ChangeStatus = 'added' | 'modified' | 'removed' | 'unchanged';
/** `consumer`: a message broker subscription (Kafka, …). `queue`: a job worker. `event`: an in-process event listener. */
export type EntryKind = 'api' | 'grpc' | 'consumer' | 'cron' | 'queue' | 'event' | 'job';

export interface Effect {
  kind: EffectKind;
  /** Table name, outbox event type, Kafka topic or external service name. */
  target: string;
  /** In a roll-up: the conditions it runs under on the way down from this operation. Absent = always. */
  when?: string;
  file?: string;
  line?: number;
}

export interface Param {
  name: string;
}

export interface ModuleGraph {
  schema: 'modulegraph/v1';
  service: string;
  generatedAt: string;
  source: Source;
  modules: Record<string, ModuleInfo>;
  operations: Record<string, Operation>;
  entryPoints: Record<string, EntryPoint>;
  /** Keyed by operation id or entry point id. */
  scopes: Record<string, Scope>;
  review: ReviewSummary;
  /** How much of the code the agents have read so far. */
  lazy?: LazyInfo;
  /**
   * Kinds of side effect and entry point this review uses beyond the built-in ones: ones the user approved earlier,
   * and ones the agent proposes in this review (`proposed`), which wait for the user's decision.
   */
  kinds?: Record<string, KindInfo>;
  /** Tables whose columns this change adds, removes or changes, by the table name the side effects use as target. */
  tables?: Record<string, TableChange>;
  /** Short notes for the reviewer, written by an agent that read the whole diff: what the diagram does not show, and what to check. */
  notes?: ReviewNote[];
}

/** One line of a changed data shape: a rule on a request field, a column of a table. */
export interface ShapeChange {
  change: 'added' | 'removed' | 'changed';
  /** The rule or column in plain words, as it is after the change (as it was, for a removed one). */
  text: string;
  /** For `changed`: what it was before. */
  before?: string;
}

/** What is checked on a request before the handler runs, where this change touched it. */
export interface RequestChange {
  /** What the box is called; "check the request" without it. */
  label?: string;
  /** What happens to a request that breaks a rule ("answers 400"), when the agent read it. */
  onFail?: string;
  file?: string;
  line?: number;
  rules: ShapeChange[];
}

export interface TableChange {
  file?: string;
  line?: number;
  columns: ShapeChange[];
}

export interface ReviewNote {
  /**
   * asked: the answer to something the reviewer asked before the review started. concern: check this before
   * approving. not-drawn: the change does this, and the diagram does not show it.
   */
  kind: 'asked' | 'concern' | 'not-drawn';
  /** For `asked`: what the reviewer asked, in short. */
  question?: string;
  text: string;
  /** `file:line` the note is about. */
  where?: string;
  /** The function or entry point it belongs to, when there is one. */
  operation?: string;
  entryPoint?: string;
}

export interface KindInfo {
  for: 'effect' | 'entryPoint';
  /** Shown on the box, e.g. "DB lock". */
  label: string;
  icon?: string;
  /** What a box of this kind says, in one sentence. */
  means: string;
  /** Where the agent met it (`file:line`). */
  where?: string;
  /** Proposed by the agent in this review, not approved yet. */
  proposed?: boolean;
}

/**
 * The agents read the path from each traced entry point to the change, and the changed functions. Everything else
 * is listed but not opened: a click on it starts an agent that reads it.
 */
export interface LazyInfo {
  /** The traced entry points. */
  seeds: { id: string; reason: string }[];
  stats: {
    entryPointsKnown: number;
    /** Traced: the handler and everything on its path were read. */
    entryPointsAnalyzed: number;
    /** Known to reach the change, not traced. */
    entryPointsReached: number;
    operationsKnown: number;
    /** Read by an agent. */
    operationsAnalyzed: number;
  };
}

export interface Source {
  repo: string;
  base?: string;
  head?: string;
  title?: string;
  /** What the change is for, in the words of the diagram file's `summary`. */
  intent?: string;
  /** The examples the agent wrote. */
  examples?: {
    /** Written by the agent to illustrate a path (made up, or taken from a test). Not recorded from a run. */
    kind: 'agent';
    operationsCovered: number;
    /** Every example names its case, so one example can be followed through every function it reaches. */
    cases?: ExampleCase[];
  };
  files: FileChange[];
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  /** Modules whose code lives in this file. Empty = change not attributed to any module. */
  modules: string[];
}

export interface ModuleInfo {
  id: string;
  /** Display name, e.g. "OrdersService". */
  name: string;
  className: string;
  file: string;
  line: number;
  operations: string[];
  change: ChangeStatus;
}

export interface Operation {
  id: string;
  moduleId: string;
  name: string;
  file: string;
  line: number;
  endLine: number;
  /** What the operation does, in a sentence or two. */
  summary?: string;
  /** `agent`: written by the review agent after reading the code. */
  summarySource?: 'agent';
  /** The arguments its examples are called with. */
  params: Param[];
  /** Effects performed by this operation itself. */
  directEffects: Effect[];
  /** Direct + everything reachable through called operations. */
  effects: Effect[];
  /** Operation ids called directly. */
  calls: string[];
  change: ChangeStatus;
  /** True when this op or anything it reaches changed. Tells the reviewer to drill in. */
  containsChanges: boolean;
  delta?: ContractDelta;
  /** Line diff of this operation's own method (base vs head), when changed. */
  diff?: DiffLine[];
  /** The changed function behind this operation: its own method. */
  changes?: CodeChange[];
  /** What the agent's examples call it with and get back: one per example. */
  examples?: Example[];
  source: string;
  /** Whether an agent has read it. Not read: drawn as "not opened". */
  lazy?: { calleesLoaded: boolean };
}

/** One example the agent wrote, e.g. "a gift-card order". */
export interface ExampleCase {
  id: string;
  label: string;
  /** The entry point it enters by (its id), when the example says. */
  entryPoint?: string;
}

export interface Example {
  /**
   * The cases (`ExampleCase.id`) in which this operation is called with exactly this input and output. Every
   * function a case reaches has an example listing it, so the UI can follow one example throughout.
   */
  cases?: string[];
  /** Argument values keyed by parameter name. */
  input: Record<string, unknown>;
  output?: unknown;
  error?: string;
  /** The HTTP status the error answers with, when the example says. */
  status?: number;
  /**
   * The steps of the operation's own scope that ran in this example, in order: step ids, and `exit:<n>` for the nth
   * of the scope's exits (the example ended there). Absent when the example does not say which steps it took.
   */
  reached?: string[];
  /**
   * The scope this call came from (an operation id or an entry point id), when the example calls the operation from
   * more than one place and each call has its own entry.
   */
  calledBy?: string;
  /** The step of `calledBy` that made this call (a step id), when that scope calls the operation more than once. */
  atStep?: string;
}

export interface DiffLine {
  t: '+' | '-' | ' ';
  text: string;
  /** Line number in the base file (context and removed lines). */
  a?: number;
  /** Line number in the head file (context and added lines). */
  b?: number;
}

/** One changed function inside a scope. Large changes are reviewed function by function, not as one blob. */
export interface CodeChange {
  /** The function's name, without its class. */
  name: string;
  role: 'operation' | 'handler';
  file: string;
  /** First line of the function (head; base when removed). */
  line: number;
  status: 'added' | 'removed' | 'modified';
  added: number;
  removed: number;
  diff: DiffLine[];
}

export interface ContractDelta {
  effectsAdded: Effect[];
  effectsRemoved: Effect[];
  callsAdded: string[];
  callsRemoved: string[];
}

export interface EntryPoint {
  id: string;
  kind: EntryKind;
  /** e.g. "GET /v1/orders/:orderId", "topic order.cancelled", "cron nightly-refunds". */
  label: string;
  /** What it does. */
  summary?: string;
  /** `agent`: written by the review agent after reading the handler. */
  summarySource?: 'agent';
  /** Read-only by protocol semantics (HTTP GET). */
  readOnly: boolean;
  file: string;
  line: number;
  effects: Effect[];
  change: ChangeStatus;
  containsChanges: boolean;
  effectsAdded?: Effect[];
  effectsRemoved?: Effect[];
  /** What the handler is called with and returns, in the examples that enter here. */
  examples?: Example[];
  /** The changed handler. */
  changes?: CodeChange[];
  /** reached: known to reach the change, not traced; full: traced. */
  analysis: 'reached' | 'full';
  /** Rules on the request (checked before the handler runs) that this change adds, removes or changes. */
  request?: RequestChange;
}

export interface Scope {
  id: string;
  params: Param[];
  steps: Step[];
  /** Steps the base revision had that the head no longer has (drawn as ghosts). Ids are prefixed "rm:". */
  removedSteps?: Step[];
  /**
   * The base revision's steps, for a function the change modified or removed: the flow as it was, for a
   * before/after toggle. Steps that survived keep their head ids; the ones gone are "rm:" with delta removed.
   */
  before?: { steps: Step[]; exits?: Exit[] };
  /** Early exits: a `throw` or `return` that stops the function. */
  exits?: Exit[];
}

/** An early `throw` or `return` that stops a scope. */
export interface Exit {
  kind: 'throw' | 'return';
  /** Exception class (`UnprocessableEntityException`) or the returned expression. */
  what?: string;
  /** What the stop says, in a few words. */
  message?: string;
  line: number;
  file: string;
  /** Set when comparing with a base: the exit is new in this scope. */
  delta?: 'added';
  /** When it stops, in plain words ("only when the order is not found"). */
  when?: string;
  /** Set when comparing with a base: the exit was there before, under this other condition. */
  whenBefore?: string;
  /** How many of the scope's steps run before it: its place in the order. Without it, placed by its line. */
  at?: number;
  /**
   * Set when comparing with a base, in a scope the change removed steps from: how many of the scope's old steps
   * ran before this exit then. A removed step that ran after it is drawn after it.
   */
  atBefore?: number;
  /** The transaction the stop sits in, named as on the steps: it is drawn inside that transaction's box. */
  transaction?: string;
  /** The checks around the stop, when `when` is a check inside another one (see `Step.within`). */
  within?: string | string[];
  /**
   * Set on a throw that the same function catches: the words of that catch's check (the condition its steps
   * carry). Such a stop does not end the function: the flow goes on in the catch.
   */
  caughtBy?: string;
  /** The `try` blocks the stop sits in (see `Step.try`). A throw in one that has a catch does not end the function. */
  try?: string[];
  /** The `catch` blocks the stop sits in (see `Step.catch`). */
  catch?: string[];
  /** The `finally` blocks the stop sits in (see `Step.finally`). */
  finally?: string[];
}

export interface Step {
  id: string;
  kind: 'call' | 'effect';
  /**
   * The `try` blocks the step sits in, outermost first, each by its name (what the try does: "placing the
   * order"). The steps of one try are drawn in one box. When one of them fails, the flow goes on at the steps
   * that carry the same name in `catch`; with no such steps, the failure is ignored and the function goes on.
   */
  try?: string[];
  /** The `catch` blocks the step sits in, outermost first, each by the name of its try. */
  catch?: string[];
  /** The `finally` blocks the step sits in, each by the name of its try: it runs whether that try fails or not. */
  finally?: string[];
  /** Operation id, for kind = call. */
  target?: string;
  effect?: Effect;
  line: number;
  file: string;
  /** What the step does, in a few words: "call fraud-service", "write orders". Drawn as the step's name. */
  label?: string;
  /** Guard under which the step runs: "only when the product is not a gift card", or as code, "if (consented)". */
  condition?: string;
  /**
   * The checks around `condition`, when it is a check inside another one: each outer check's words, or
   * "otherwise" when the step sits on its else side. One outer check is a string; several are a list, outermost
   * first.
   */
  within?: string | string[];
  loop?: boolean;
  /** The author's own words at this step, where no field fit. Drawn with ✎. */
  note?: string;
  /** Set when comparing with a base: the step is new in this scope, or (in removedSteps) gone. */
  delta?: 'added' | 'removed';
  /** The step's guard on the base revision, when it changed ("" = had none). */
  conditionBefore?: string;
  /** A call that went to another function before the change (the code moved): that function's id. */
  targetBefore?: string;
  /** The transaction the step runs in: the steps of one transaction commit together or roll back together. */
  transaction?: string;
}

export interface ReviewSummary {
  changedModules: string[];
  changedOperations: string[];
  /**
   * The change as the reviewer meets it, in the order the code reaches it: one item per changed function, and one
   * per changed handler.
   */
  changes: ReviewChange[];
  /** Every changed op on its own, the ones whose side effects changed first: why it is listed, and its reach. */
  queue: { operation: string; reason: string; reach: number }[];
  stats: { files: number; linesAdded: number; linesRemoved: number; entryPointsAffected: number };
}

/** One change: where it begins. */
export interface ReviewChange {
  /** The changed operation, or for a changed handler its entry point. */
  root: string;
  /**
   * Set when the change is a changed handler: the handler function's name. The root is then the entry point whose
   * flow shows it (a handler is drawn as its entry point), the first traced one when several share the handler.
   */
  handler?: string;
  /** Entry points that reach the root. */
  reach: number;
}
