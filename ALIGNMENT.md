# modulegraph: what was agreed, and where it stands

Read this in full before changing anything in this repo, and again after a compact or in a new session. It is
for whoever works on the tool, person or agent. "The maintainer" is the person who owns the project and whom you
are working with. "The reviewer" is whoever uses the tool on a change. Where it says "not confirmed", the
maintainer has not confirmed it.

## What this document is for

It keeps everyone who works on modulegraph aligned. It holds what matters for building the tool: why it exists,
the goal, how we work on it, what was decided about it, how it works, how to run and change it, where it stands,
what is next.

It does not hold:

- **Anything about one PR or one review:** its findings, its state, open decisions in the reviewed code.
- **An instruction given for one task,** such as a way to check one thing.
- **What the reviewing agent handles at run time.** The agent that uses the skill takes the reviewer's questions,
  comments and preferences, starts the review agents, and does any code change or push it is asked for. That is
  its ordinary work, not something to agree on here.
- **History.** When something changes, rewrite the line it affects. No run logs, no lists of PRs that were checked,
  no growing list of mistakes.
- **Small changes to the tool.** A fix, the wording of a label, a new rule in a check, a detail of how one thing
  is drawn: these live in the code and the instruction files. This document holds high-level decisions and what
  was agreed, not a record of what was changed.

**Before adding or changing a line, both of these must hold:**

1. It would still matter for building the tool if the PR or task that prompted it had never existed.
2. It is a decision, a rule the maintainer set, or something a reader needs in order to work on the tool, at the
   level of detail the document already has. If a list that is already here would become wrong (the kinds of side
   effect, the fields of the format), correct that list. If nothing here is written at that level of detail,
   leave it out.

Most changes to the tool need no change here. When unsure, leave it out and say so to the maintainer.

## 1. Basics that must not be forgotten

- **The repo is public.** Nothing from a private code base goes into it: no code, no repo, service or topic
  names, no review of a real private PR. Samples, demos and examples in the instruction files are about
  something made up.
- **A review never changes the repo being reviewed.** Agents read it through git only.
- **This document replaces earlier plans.** The project began as a static analyzer for TypeScript, developed in
  rounds of field reports and acceptance checks. That design and that way of working are over (section 2), and
  the analyzer's code, samples, demos and documents have been removed from the repo. Where older notes or
  memories disagree with this document, this document holds.
- **Where things are:**
  - `agents/`: the instruction files, the build, the server and the page check (section 6).
  - `ui/`: the review page.
  - `.claude/skills/module-review/`: the skill. `npm run setup` installs it with the tool's path filled in.
  - `schema/modulegraph.ts`: the types of the review file the build writes and the page reads.
  - `scripts/setup.mjs`: `npm run setup`.
  - `~/.modulegraph/`: reviews and settings on the machine that runs the tool.

## 2. Why this project exists

- **The observation it starts from:** business-logic PRs always start at an entry point: an API route, a Kafka
  consumer, a cron, a job. If the reviewer can see the whole path from the entry point to the change, and what the
  change does on it, the change makes sense. Infra, config and YAML PRs are a different kind of PR and are out of
  scope.
- **What the tool shows:** for a PR or a branch: which entry points reach the changed code, the path from each to
  the change, what the changed code does before and after, and a few notes.
- **The first version is gone as a design.** It was a TypeScript-only static analyzer: every new pattern and every
  new language needed more analyzer code, and people who use other languages should be able to use the tool. The
  project is now a set of agents that read the code and write the diagram, and the analyzer has been removed.
  What is left of it: the review page and the review file's format (`schema/modulegraph.ts`) were taken over
  from it, extended, and cut down to what the agents' build writes.
- **The belief we work from:** agents exploring a code base is a solved problem, as long as they do it in small
  steps. One agent asked to do a hundred things at once gets things wrong.

## 3. North Star (confirmed by the maintainer)

**On a PR the reviewer really has to review, the diagram lets them understand the change without reading the diff
first, and nothing it shows turns out to be wrong.**

- Measured per real review: **how many shown things the reviewer finds wrong. The target is zero.**
- Parts no agent has read are fine, as long as they are drawn as "not opened" and one click reads them.
- In the maintainer's words: "accurate for what the agent says it has seen", and "if we are showing something,
  then those things should be correct, including the examples and the descriptions".
- **It has been reached on real PRs.** What got there: the diagrams gave the initial understanding, the notes gave
  the final one. Both are needed. The diagram alone is an overview; notes alone would be a wall of text.

## 4. How we work on the tool

- **Use before fixing.** No hunting for problems, no new checks, no test rounds, no re-runs of old PRs up front. Fix a
  problem only after a real review shows it matters. (Running a PR to answer a question the maintainer asked is
  fine.)
- **A problem seen on private code is brought here as a made-up case.** The smallest made-up code that shows the
  same shape is added to the demo (`agents/checks/demo`), with one sentence saying what is drawn wrong. The demo is
  small on purpose and grows only this way, never to cover shapes up front.
- **One agent, one narrow job.** Before adding work to an existing agent, ask whether it should be its own agent.
- **When something shown is wrong, say whose mistake it was:** the agent's reading, the instructions, or the
  drawing and build code. Fixes go into code or instructions, never by hand-editing an agent's file: the agent
  that wrote it corrects it, and the missing rule goes into the instructions.
- **Something the page shows today that goes missing reads as a regression.** Before changing how something is
  drawn, say up front what will differ.
- **Before showing a build, run the page check** (section 7) and check the picture against the code.
- **Windows and macOS, always both.** The tool must work fully on both at all times, whichever one you are working
  on. Anything written or changed is written for both in the same change, without waiting to be asked: paths,
  shells, line endings, starting programs, opening a browser. A check that only runs on one of them is not
  finished. The same rule is in `AGENTS.md`.
- **Explain in plain words** with standard engineering terms and one running example. No invented metaphors, no
  internal labels the reader has to remember. Short answers; lead with what the reader needs.
- **The maintainer decides:** new block types (never approve one yourself), which model, when to add features. Ask
  before a bigger addition: design first, build after the OK.

## 5. What the tool does

How the agents behave is written in their instruction files (section 6), and those are the place to change it.
This section holds what cannot be read from there: what the page shows, and the rules the maintainer set.

### What the page shows

- **Top bar:** the change's title, the two commits (8 characters each), how many entry points are traced, a done
  button that ends the review, a light and dark switch, and, when an agent proposed a new block type, a button
  where the reviewer approves or rejects it.
- **How it opens:** on the flow of an entry point the change adds; when it adds none, on the first change that no
  other change reaches (the first chip of the changes bar whose flow is traced), as a click on its chip shows it.
- **Changes bar:** one chip per changed function, in the order the code reaches them (each entry point followed
  from the top, added entry points first); a click shows everything that reaches it. A changed handler has a chip
  too, which opens its entry point's flow (the first traced one when several share the handler). The bar starts
  with only the changes that no other change reaches through drawn calls; each of those chips says how many
  changes are inside it, and one click lists them all. A change reached only through a "not opened" box or from
  an entry point that is not traced keeps its own chip, and so does the change being looked at. With more than 6
  chips left, the bar starts closed to one line. Beside it, a search for any entry point or function.
- **References view:** for one function, who calls it, level by level, up to every entry point that reaches it.
- **Flow view:** an entry point, or one function, as a numbered chain of steps from top to bottom. A step is a
  call (a box for the called function, with its description, what it uses, and its side effects), a side effect
  (database read or write, outbox, Kafka, HTTP, queue, event, metric, log, cache, file storage), or a stop (an
  early return or an error). A breadcrumb trail leads back. A function that only passes the work on to another
  function of its class is skipped: the box shows that other function and names the skipped one (a switch in the
  top bar turns this off). A function the change added or modified is never skipped.
- **Checks:** an `if` is a flowchart check with yes and no arrows that meet again, never a line of text on a step.
  A check can sit inside another check, as deep as the code nests them: one check per `if`, never two joined
  into one condition. An `else if` is a check on the "no" side of the one before it.
- **Try, catch, finally:** the steps of a try sit in one dashed box. One "fails" arrow leaves the box to the steps
  of its catch; the normal path goes on from the last step in the box, so the catch is never drawn as a later
  check. A throw inside the box goes on at the catch. A try whose catch does nothing says "fails: ignored". A
  finally step is marked "always runs", and a dashed arrow leads to it from a throw or a return in its try or
  catch. A try can sit inside another try, a catch, a check or a transaction, and a transaction inside a try; a
  transaction that a try cuts through is drawn as numbered parts.
- **Transactions:** steps that commit together sit in one dashed box. A step that runs once per item is marked.
- **Now and Before tabs** on anything the change touched. Now marks what the change did: a new step, a new check, a
  changed check (dashed outline in the "modified" colour, old condition struck through), a removed step, a call
  that now goes to another function ("now calls another function; before: …"), a step that left a check or a
  try ("before: only inside the check …"). A changed function with no such mark on anything drawn (its steps
  are the same on both sides, or it has no steps) shows its code change as a box before its first step. Before
  shows only the state before the change: no markers, notes or examples from the new code.
- **Request rules and columns:** request rules the change touched are a "check the request" box between the entry
  point and the handler's first step. Changed columns of a table are listed on the first step that reads or
  writes it.
- **"Not opened" boxes:** a function no agent has read says so, and a click starts an agent that reads just that
  one.
- **Examples:** tabs on the entry box pick one. Its input and output are shown on the steps it reaches, "not
  reached in this example" on the others, and "this example ends here" where it stops. A function called more than
  once shows the values of each call on that call's box; where nobody wrote them, the box says so. They are
  labelled as written by an agent.
- **Side panel** for the selected box: description, file and line, side effects, the example's input and output in
  full, the code, and links to its references and its code diff. A right-click menu offers the same.
- **Code diff panel** for a changed function.
- **Review notes panel** beside the diagram: at the top "What this change does" (the summary), then the notes in
  three groups: "You asked", "Check before approving", "Changed, but not in the diagram". Each note names its place
  in the code and jumps to its box. It closes to a small pill.
- **Layout and text:** after drawing, the page measures each box and lays the picture out again when one is taller
  than guessed. The zoom changes only when a view opens or the window is resized, never on selecting a box or when
  a panel opens. A view the reviewer comes back to (Back, Forward, a breadcrumb) opens where they left it. Text
  wraps; what is cut on purpose shows in full on hover (the one-line value preview and value lines on a box, the
  top bar title on a narrow window, a transaction box's label, names in the search list and breadcrumbs).
- **Not on the page:** risk grades, machine checks, a function's parameter and return types, and module owners.
  The analyzer's page had them; no agent writes them, so they were taken out. (Not confirmed; the maintainer
  has not objected.)

### Rules the maintainer set

- **The bar:** accurate for what the agents have read. Unread parts are "not opened". Not everything up front.
- **What can be reviewed:** a PR, a branch, or two commits, on committed code. An infra, config or YAML-only change
  gets "not a code path PR" and nothing else.
- **First view:** up to 3 entry points are traced; the others are listed. Entry points that share one handler and
  run the same code are drawn once; ones that run as different subclasses each have their own flow.
- **Examples:** one or two per traced entry point, a third only when the change has a third outcome. They must be
  correct. The example agent may correct a step its example proves wrong, and nothing beyond that; every correction
  is passed on to the reviewer. Accepted limits: functions no example passes through stay unchecked, and nobody
  checks the corrections.
- **Notes:** never a wall of text. At most 8, one or two sentences each, plus at most 6 answers. Written in the
  reviewer's words.
- **What the reviewer says** about a change (questions, worries, background, review comments) goes word for word to
  the notes agent only, which answers each one first.
- **When the code changes,** the review is run again from the start on the new commits.
- **New block types:** an agent may propose a new kind of side effect or entry point. It is drawn as "proposed"
  until the reviewer approves or rejects it on the page; approved ones are kept for every later review. Never
  approved by an agent. Only kinds, not new box shapes.
- **`agents/kinds.json` is configuration.** An approved kind is written into that file in the reviewer's own
  copy of the tool, and stays there: everyone keeps their own kinds, and they are not merged back into the
  project.
- **Model:** every agent of a review, the drill-in agent included, uses the model and effort of the thread that was
  asked to do the review: not a cheaper one, not a stronger one. `"model"` and `"effort"` in
  `~/.modulegraph/settings.json` can pin other ones; only the reviewer decides to set a pin.
- **Several reviews at the same time:** independent threads can review different changes at once. Each review has
  its own files and its own server on its own port; a server that finds its port taken uses the next free one, and
  two servers starting at the same moment cannot end up on the same port.
- **Ending a review:** the reviewer clicks done on the page. That stops the review's server and deletes everything
  saved for it, so reviews do not add up on disk. A server does not stop by itself after idle time: reviews last
  longer than any such limit.
- **The skill is `module-review`, and it is explicit:** it starts only when the reviewer names it, never on its own
  because a review was asked for. After its name comes what to review (a PR link or number, a branch, or two
  commits), a repo's name if needed, and anything for the notes agent, however vague. Example:
  `/module-review https://github.com/acme/orders/pull/123 does a retry create a second order?`
- **The skill is thin:** it says where the tool is and sends the agent to `agents/REVIEW.md`, so the procedure has
  one place. Code changes or pushes the reviewer asks that agent for are its ordinary work, outside the review.

**Left out on purpose:** a separate agent that only re-checks; text-search checks for callers or changed lines;
warning notices; special handling for database work an ORM does with no line of code; callers wired by strings at
run time; examples for the Before side; a loop inside a loop; reviewing uncommitted work; a button that copies the
notes for another agent; the agent in the chat checking the picture against the code before it gives the link
(across the real reviews so far that check found no factual mistake by an agent, only wording that was then fixed
in the instructions, and drawing bugs, which the page check in section 7 finds; if the reviewer says something
shown is wrong, the agent that wrote it corrects it).

## 6. How it works

Five agents. Each is a fresh agent with one instruction file in `agents/`:

1. **Entry-point agent** (`ENTRY-POINTS.md`): given the changed functions, finds which entry points reach them,
   existing ones included. Writes the start of the diagram file. Or says "not a code path PR".
2. **Diagram agent** (`DIAGRAM.md`): traces up to 3 entry points, reads the path and the changed functions in full
   on both sides, writes steps and descriptions, and the changed request rules and table columns. Everything else
   stays "not opened". It writes no examples and no notes.
3. **Example agent** (`EXAMPLES.md`): writes the examples and follows each through every function that has steps:
   what goes in, what comes out, which steps run. It may correct steps its examples prove wrong.
4. **Notes agent** (`NOTES.md`): reads the finished diagram file and the whole diff, checks what the change needs
   elsewhere (a migration, other callers), answers what the reviewer said, and writes the review notes. It checks the
   change's summary against the diff and may correct it.
5. **Drill-in agent** (`DRILL-IN.md`): started by a click. Reads one box and adds it to the diagram file, with its
   example entries.

Other pieces:

- `.claude/skills/module-review/SKILL.md`: the skill. `scripts/setup.mjs` installs it with the tool's path filled
  in. `disable-model-invocation: true` in its header is what makes it explicit in Claude Code; for other agents
  the same rule is in its text and in the line `INSTALL.md` gives for their instructions.
- `agents/REVIEW.md`: the procedure for the agent in the chat. What it needs from the reviewer; the rules it passes
  to every agent; working out the two commits from a PR or a branch; the model rule; the four agents in order and
  what each is given; build and serve; proposed kinds; what to do when the reviewer says something is wrong or the
  code changes.
- `agents/README.md`: how a review is made and what each file is, for someone opening the repo.
- `agents/FORMAT.md`: the diagram file. Entry points (with optional `runsAs`: the subclass an entry point runs as,
  only when its handler is a parent class's function and the subclass replaces a function that handler calls; the
  handler's steps are then written once and the build sends each entry point's calls to its own class's
  functions); functions with `steps` (`call`, `effect`, `stop`), each step with `label`, `line`, optional
  `condition` (`"otherwise"` = else side), `within` (the checks around it, outermost first, for a check inside a
  check), `loop`, `transaction`, and `try`, `catch` or `finally` (the name of the try whose block the step sits
  in; the build rejects a try whose marks do not form whole blocks); `before` for a changed function; `examples`
  per function with `input`, `output` or `error` (one string), `runs` (which steps run) and optional `calledBy` and
  `atStep` (which call the entry is for);
  `request` on an entry point (changed request rules); `tables` (changed columns); `notes`; `proposedKinds`. One
  write to two topics or tables is one step per target.
- `agents/kinds.json`: the listed kinds of side effect and entry point, with meanings.
- `agents/fill.mjs`: the build. Turns the diagram file into the review file the page reads. It copies source and
  line diffs from git and adds up side effects; it reads no code for meaning. Its check rejects a file with missing
  fields, unlisted kinds, calls to unlisted functions, a `runs` list that cannot be right, two entry points with
  the same kind and label, or a repo or revision git cannot read (a review is never built without its code). It also pairs steps
  before and after: same call and condition first, then same call, then same name with another callee (moved code).
- `agents/mga.mjs`: `build`, `serve` (starts the agent on a click; prints the link, on the next free port when the
  one asked for is taken; the page's done button stops it and deletes the review's files; a review that cannot be
  built again, because its repo is gone, is served as it was last built, and a click cannot add to it; it answers
  only the review page, on this machine), `kinds`. A click-agent's
  model is what `serve --model` was given; its effort is `--effort`, or else the `CLAUDE_EFFORT` Claude Code sets
  in the session's environment. `serve` warns when it was given no model.
- `agents/checks/page-check.mjs` (`npm run check:page`): the page in a headless browser. Every view opens with no
  page error and no box taller than its room; a flow opens fitted, at a readable size, from its first box; each
  try is a box with its "fails" arrow; an arrow leads to every step; a removed step comes after the throws and
  returns that ran before it; the Now tab of a changed function has a mark or its code change; no changed function
  is skipped as a wrapper; the list of changes starts with those no other change reaches, leads to every other
  one, and lists all when opened; Back after a drill-in returns to where the flow was left; the summary is shown; a
  double-click opens its box; on the demo, a function called twice shows each call's values, "references" counts
  the calling functions and each is a box of its own, two
  servers started together take two ports and the done button removes the review; text fits at two window widths
  with boxes selected and the menus open; the zoom stays put. With no id it uses the made-up demo in
  `agents/checks/demo` (two source states as plain files, turned into a throwaway git repo with no commits, so no
  author name is shipped); with ids it checks built reviews. It uses the installed Edge or Chrome and is written
  for Windows, macOS and Linux. CI runs it on all three, only when
  someone starts it (`gh workflow run check.yml`), not on a push; there, a browser that does not start is a
  failure, not a skip.
- `README.md`, `INSTALL.md`, `AGENTS.md`: what the tool is, how to install it, and the rules for an agent working
  in the repo.

The page is in `ui/src`; section 5 lists what it shows.

## 7. How to run and change it

A review is started by naming the skill in a thread (`/module-review <PR link> <anything to check>`); the skill
sends the thread to `agents/REVIEW.md`. By hand, from the repo's folder:

```bash
node agents/mga.mjs build --diagram <file> --name <id>
node agents/mga.mjs serve <id> --port <port>
node agents/mga.mjs kinds
```

- Rebuild the page after changing `ui/src` or `schema/modulegraph.ts`: `npm run build --workspace ui`.
- Restart `serve` after changing `fill.mjs` or `mga.mjs`: a running server builds the review again each time the
  page is loaded, with the build code it loaded at start. A changed page is served on reload. One server serves one
  review.
- After changing `fill.mjs` or the page, build every review you have saved again and compare: only the review the
  fix was for should change. Then `npm run check:page`: the demo, about a minute. A built review
  (`npm run check:page -- <id>`) only when the change could affect it, and then one small review or `--quick`: the
  full check on a large review takes many minutes. When a new kind of page problem is found, add it to that check.
- After changing `SKILL.md`, install it again: `npm run setup` does it.
- When starting the agents by hand from a Claude Code session: subagents with the session's model and effort (the
  effort is in `$CLAUDE_EFFORT`), both named on every start, one after the other, each told to read its
  instruction file and given the diagram file path and review id. A correction goes to the same agent; if it adds
  or removes a step, the example agent is asked to fix its `runs` there.
- `MODULEGRAPH_HOME=<folder>` in front of an `mga` command uses another reviews folder, for a run that must not
  see other reviews.
- **Before a commit:** `npm test` (the type check, `npm run check`, and the page check, `npm run check:page`), and
  `git status` shows only intended files. There are no other tests. `npm run check:page -- --only <parts>` runs some
  parts of the page check, so that they can run side by side, each with its own `--port`.
- **The demo** the page check uses is small: three entry points, seven functions, three notes, one try with a throw
  its catch handles, one removed step after a throw, one changed function whose steps did not change, one new
  function that only passes the work on, a call that moved to it, a changed handler, a function called twice by
  the same one, a function that two functions of one class call, one of them itself called by a third of
  that class, and one example that ends in an error. It has no request rules, columns, transaction, removed
  function, entry points that share a handler or `runsAs`; those drawings were checked on real reviews only. A case
  is added when a real review shows a problem (section 4).

## 8. Where it stands

**Works, checked view by view on the made-up demo and on real PRs of one NestJS service:** (macOS; what was also run
elsewhere is said below)

- A whole review from a fresh start: entry points, diagram, examples, notes (about 1 to 1.5, 2 to 4, 1 to 3 and
  2.5 minutes on Opus at medium effort; much the same at high effort).
- A review started by a fresh thread through the skill (`/module-review <PR link>`): it followed `REVIEW.md` in
  order, and named its own model and effort on all four agents and on the server.
- Entry points of kind route, consumer and job, and several entry points that share one handler, including
  consumers whose classes inherit the handler and replace functions it calls (`runsAs`).
- Checks, checks inside checks, try/catch, early returns, transactions, Before and Now.
- What a change does to the picture: new, removed and changed steps and checks, a removed function, a call that
  moved to another function.
- Request rules and table columns that were added.
- Examples that follow their path, a third example for a third outcome, an example that ends in an error.
- Notes; answers to what the reviewer said; a PR behind its target branch; a second run after the code changed.
- A drill-in click.
- **Windows:** setup, the page check, a whole review and drill-in clicks (Claude Code). The page check also passes in
  CI on Windows, macOS and Linux.
- **A repo that is not TypeScript:** one made-up Java Spring Boot service, on Windows. Routes, Kafka consumers, a cron,
  an in-process event listener and an aspect were found and drawn, and the example values matched a real run of
  the service. No real Java PR has been reviewed yet.
- An example entry per call of a function that the same function calls twice, written by the drill-in agent.
- Layout: after drawing, the page measures each box and lays the picture out again when one is taller than the
  layout guessed, so boxes never run into each other. Text fits: the page check is clean on every built review at
  two window widths, apart from the cuts made on purpose.

**Built but not yet seen in a real run:**

- **A review on Linux.** Only setup's build and the page check have run there, in CI. On Windows, the click-started
  agent's permission rules are written for Claude Code's Bash tool, not its PowerShell tool.
- **The skill given a branch or a repo name, or remarks for the notes agent.** It has only been given a PR link.
- **The example agent correcting a step.** It has found nothing to correct since it was allowed to.
- **One example entry per caller.** Checked on a hand-made copy only; no agent has written one.
- **A review on a model other than Opus.**
- **A finally, a try inside a try, and a try that ignores its failure, written by an agent.** Agents have written
  a try with a catch, a transaction inside a try, checks three deep and an `else if` chain; the other shapes are
  only in a hand-made review.
- A `changed` or `removed` column, a `changed` request rule, and a change the notes agent has nothing to say about.

**Known weak spots, not fixed:**

- Cannot be written: Python's `try / except / else`, and a `.catch()` that is not awaited (it is drawn as if it
  ran before the next step).
- Marks on throws and returns are thinner than on steps: one whose surrounding checks changed gets no mark, and
  one the change removed is not drawn on the Now tab (the Before tab has it). A fix was tried and rolled back: it
  drew some of them in the wrong place. Left alone until a real review needs it.
- After a finally that a throw or return leads into, the drawing goes on to the next step as it does on the normal
  path; only the dashed arrow's label ("finally first") says that the throw or return still takes effect.
- A removed function's box says "references (0)" on the Before tab: callers are only known for the new code.
- A step whose code changed but whose steps and conditions did not (a save that now writes more fields) has no
  marker of its own. The function's code change is drawn as a box only when nothing else in its flow is marked;
  when another step is marked, the diff link is the only way to see it.
- Changed response fields are not drawn, only request rules and columns. A changed table that no drawn step reads
  or writes, and changed wiring (a module file, a new database connection), are left to the notes.
- The request-check box and a column list make a view taller, so its other boxes are drawn smaller.
- The notes panel covers the right edge of a wide diagram until it is closed.
- Below a later call of a function called more than once, the functions it calls show no example values: they are
  written for the first call only.
- A pure function that runs while its caller's transaction is open is drawn inside the transaction box.
- Things that vary between runs on the same change: how far the diagram agent reads beyond the path, the kind of a
  scheduled command (`job` or `cron`), whether a metric is a call to the metrics service or a `metric` effect,
  whether a wiring change is listed as a function, whether an entry point whose change is type-only is listed, and
  whether a write that joins the caller's transaction when one is passed is one step or a check with two writes.
- An entry point that runs as a subclass (`runsAs`): only calls the handler makes itself go to the subclass's
  function. A replaced function called one level further down, and one replaced by a class between the parent and
  the subclass, still go to the parent's.
- A step that calls a function which is also another entry point's handler is drawn as "not opened", although
  it was read.
- The build checks that git can read the two revisions, not each function's file and lines: a wrong `file` or
  `line` in the diagram file gives a box with no code and no diff.
- A try whose whole body is another try is drawn the wrong way round: the outer try's box sits inside the inner
  one. With one step of its own in the outer try, the nesting is drawn correctly. No real review has had this shape.

## 9. Next steps

1. **Keep running real reviews through the skill** and fix what they show, on real PRs that are not TypeScript too.

Not agreed, only raised: examples for the Before side.

## 10. Lessons (keep to these few lines; replace one, do not add)

- **Something the page showed that goes missing is a regression.** Say what will differ before changing a drawing.
- **The Before tab shows only the before state.** No notes, examples, callees or markers from the new code.
- **Run the page check before showing a build** (the demo; a built review when the change touches what it shows).
  Almost every wrong thing shown so far came from the drawing and build code meeting data it had not seen: moved
  code, an example that ends in an error, long names, a tall bar, entry points that share a handler.
- **Name the model.** An agent started from the command line without one may run on a cheaper default.
- **A sample or a label in the instructions comes back in the output.** Agents proposed a kind because the
  format's sample used it, and wrote a letter for a commit in notes because the instructions used that letter.
  Samples must be about something made up, and text meant for the reviewer must be told to use the reviewer's words.
- **When agents write the same thing differently each run, the format is missing a rule.** That was the cause for
  a branch returning a call's result, for try/catch, for which logs to list, for an example's error, and for one
  write to two topics.
