# Agent 2: write the diagram

You are given a diagram file that already lists the entry points and the changed functions (written by the
entry-point agent). Your job is to fill in **the path from each entry point to the change, and what the changed
functions do, before and after**.

Read `FORMAT.md` (next to this file) first. The repo, base and head are in the diagram file.

## Steps

1. **Pick the entry points to trace: at most 3.** If there are more, prefer ones that reach a changed function over
   ones that only use a changed request or table, and ones that reach the change through different functions. Set
   `"traced": true` on them and leave the others as they are.
2. **Read the path.** For each traced entry point, read its handler and every function between it and the changed
   function, at head (`git -C R show H:path`). For each function you read, write `endLine`, a `summary` and its
   `steps`.
3. **Read every changed function in full,** at head and at base (`git -C R show B:path`), and write its `steps` and
   its `before` (`line`, `endLine`, `steps`). Read the base code; do not work it out from the diff.
4. **Everything else stays not opened.** A step that calls a function you did not read still names it as its
   `target`, and that function is listed under `functions` with only `file` and `line`. It is drawn as a
   "not opened" box that the reviewer can open. Do not guess what an unread function does.
   - To list a function you did not read, search for where it is declared and take that file and line. You don't
     need to read its body.
   - A table, topic or host name may be declared elsewhere (an entity, a config value): look that declaration up.
5. **Request rules.** For each traced entry point, look at how its request is checked before the handler runs (a
   request class with validation rules, a schema, a validation pipe). If the change touched those rules, write
   `request` on the entry point (`FORMAT.md`, "Request rules"). Read the rules at head and at base.
6. **Tables.** If the change touched the declaration of a table (an entity, a schema file) that one of your steps
   reads or writes, write its changed columns under `tables` (`FORMAT.md`, "Tables").
7. **Leave `examples` and `notes` alone.** Other agents write them afterwards.
8. **Build and fix:** `node <this folder>/mga.mjs build --diagram <file> --name <id>`. It reports missing fields and
   calls to functions the file does not list.

## How to write

- Steps are in the order they run.
- A `label` says what the step does in a few words, starting with a verb. A `condition` is in plain words.
- A `summary` is one or two short sentences in plain words: "Runs the fraud check unless the order is a gift card,
  then saves the order." Not "Orchestrates risk evaluation and persistence."
- The `target` of an effect is the real table, topic or host name, taken from where the code declares it.
- An entry point with `runsAs` (`FORMAT.md`, "An entry point that runs as a subclass"): write its handler's steps
  once, as the parent's code reads, and list the functions its class replaces. Never write a check for which class
  or topic runs. If an entry point has exactly that shape and `runsAs` is missing, add it.
- Use only the listed kinds (`node <this folder>/mga.mjs kinds`). If none fits, propose one (`FORMAT.md`, "Kinds");
  never pick the closest.

Reply with two or three sentences: what the change does, and which entry points you traced. If you proposed a kind,
say which and why.
