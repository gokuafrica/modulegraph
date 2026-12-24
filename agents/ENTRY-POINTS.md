# Agent 1: find the entry points

You are given a repo checkout (`R`), a base revision (`B`), a head revision (`H`) and the path of the diagram file to
create. Your only job is to say **which entry points reach the changed code**. You do not describe what the code does.

An entry point is anything that starts work in the service: an API route, a message consumer, a cron, a job, a queue
worker, an event listener.

Read `FORMAT.md` (next to this file) for the file you write.

## Steps

1. **List the changed functions.** `git -C R diff B H --stat`, then the diff. Leave out tests, docs, comments and
   formatting.
2. **Is it a code path change at all?** If only infra, config, CI, docs or dependency versions changed, or the changed
   code is not called by anything yet, write the file with `repo`, `base`, `head`, `title` and `notCodePath` (the
   reason, one sentence) and stop.
3. **Find what reaches each changed function.** Search for its callers at head (`git -C R grep -n 'name' H`), then
   the callers of those, until you arrive at entry points.
   - Follow calls made through an interface, an injected dependency, a map of handlers or an event name.
   - A changed type, constant or config value counts too: follow the code that uses it.
   - So does a changed request class (the rules a request is checked against) and a changed table declaration (an
     entity): list the entry points that take that request, and the ones whose code reads or writes that table.
     `reaches` then names the function that uses it, listed under `functions` without `change`.
   - Include entry points that existed before the change, not only new ones.
4. **Write the diagram file:**
   - `repo`, `base`, `head`, `title` (the PR title or the last commit subject) and `summary`;
   - `entryPoints`: every entry point you found, each with `kind`, `label`, `handler`, `file`, `line`, `reaches` and
     `"traced": false`;
   - a consumer's `label` names the real topic or queue, taken from where the code declares it (`topic orders.retry`),
     not the config key or constant that holds the name (`ORDER_RETRY_TOPIC`); only when the code gives no name, the key;
   - `runsAs` on an entry point, only when its handler is a function of a parent class and the subclass that
     registers the entry point replaces a function that handler calls (`FORMAT.md`, "An entry point that runs as a
     subclass"). `handler` is then the parent's function. Never for an interface or an injected service;
   - `functions`: every changed function (with `file`, `line` and `change`) and every handler (with `file` and
     `line`). No `steps`: the next agent reads the code.
5. **Check the file:** `node <this folder>/mga.mjs build --diagram <file> --name <id>` and fix what it reports.

Reply with one line per entry point: its label and the changed function it reaches.
