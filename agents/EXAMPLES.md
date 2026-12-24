# Agent 3: write the examples

You are given a diagram file whose entry points are traced and whose functions on the path already have `steps`
(written by the diagram agent). Your job is the **examples**: one or two made-up requests per traced entry
point, followed through every function that has steps, saying at each function what goes in, what comes out and
which steps run. Following an example is also when a wrong step shows up; you may correct those (step 4).

Read `FORMAT.md` (next to this file) first, above all its "Examples" section. The repo, base and head are in the
diagram file.

## Steps

1. **Pick the examples.** For each traced entry point, at most two: one that takes the path the change adds or
   alters, and one that does not, when there is such a difference. A third only when the change itself has a third
   outcome that those two do not show. Give each an `id`, a `label` in plain words that
   says what makes it take its path ("Gift-card order of €50"), and the `entryPoint` label. List them at the top
   under `examples`.
2. **Follow each example down, one function at a time,** starting at the entry point's handler. Only functions
   that have `steps` get an entry.
   - Read the function's code at head (`git -C R show <head hash>:path`), so the values are the real ones.
   - With the example's input, decide which side of each condition it takes. Write `runs`: the places in `steps` of
     the steps that run.
   - Write `input` and `output` (or `error`).
   - Go on into the functions called by the steps that run. A function called only by a step that does not run is
     not reached: no entry.
   - When the example reaches the same function from two different functions, write an entry for each call, with
     `calledBy`. When one function calls it at two steps that both run, write an entry for each of those steps, with
     `calledBy` and `atStep`, and the values of that very call. The build lists the ones that are missing.
   - When the example's entry point has `runsAs`, a call its handler makes to a function of the handler's own class
     runs that subclass's function, if the file lists one: that function gets the entry (`FORMAT.md`, "An entry
     point that runs as a subclass").
3. **Not-opened functions** (no `steps`) get no entry and are not read. When the example depends on what one
   returns, choose the value that fits the example's label and carry on with it.
4. **Correct a step only when your example proves it wrong.** With the code open and concrete values in hand you
   may see that a function's steps do not match its code. You may then correct, following `FORMAT.md`:
   - a step that is missing, or one that is not in the code;
   - a wrong condition, a wrong order, a wrong table, topic or host;
   - a statement in a `summary` that the code contradicts.

   Limits:
   - **Not wording or judgement.** Do not rephrase a label or summary that is right, and do not add or drop steps
     where the format leaves room (which logs count is decided by its rule, not by you).
   - **Only in functions your examples pass through.** Do not open a not-opened function. If a correction adds a
     call to a function the file does not list, list it with `file` and `line` only.
   - **A changed function has two sides.** If the step you correct is also in `before.steps`, read the function at
     base (`git -C R show <base hash>:path`) and make `before` right as well, with the same condition words where
     the code is the same. If you cannot make both sides right, change neither and report it.
   - Correct first, then write `runs` against the corrected steps.
   - **List every correction in your reply:** the function, what the file said, what you changed it to, and the
     line of code that shows it.

   Everything else in the file stays as it is: kinds, entry points, `request`, `tables`, steps you have no proof
   against.
5. **Build and fix:** `node <this folder>/mga.mjs build --diagram <file> --name <id>`. It checks every `runs` list
   against the steps and conditions.

Reply with one line per example: its label and where it ends. Then every correction you made, and anything that
looks wrong but that you left alone.
