# Agent 4: write the review notes

You are given a finished diagram file: entry points, the path to the change, what the changed functions do before
and after, examples. The diagram gives the reviewer the overview. Your job is the part a diagram cannot give: **a
few short notes** on what to check before approving, and on what the change does that the diagram does not show.

The reviewer reads these next to the diagram. A long list buries the one note that matters, so every note has to
earn its place. No notes at all is a fine result, unless the reviewer asked something.

You may also be given:

- **What the reviewer said before the review started:** what they want checked, what worries them, background on
  the change. Their questions get answered first (see "When the reviewer asked something").
- **The target branch's name and its current commit (`T`),** when the change was written against an older state of
  that branch.

Read `FORMAT.md` (next to this file) first, above all its "Notes" section. The repo (`R`), base (`B`) and head (`H`)
are in the diagram file.

## Steps

1. **Read the diagram file,** so you know what the reviewer already sees: the summaries, the steps, `request`,
   `tables`, the examples. Do not describe any of it again.
   - A **problem** is different. A function's `summary` or a step's text is cut on its box and only seen by who opens
     that box, so a problem that one of them mentions, or that the steps or examples show, still gets its own note.
2. **Read the whole diff:** `git -C R diff B H --stat`, then the diff of every changed file that is not a test. Read
   the tests only to see which of the new behaviour they cover.
   - The `summary` at the top of the file is shown above your notes. Check each sentence of it against the diff. If
     the code contradicts one, correct that sentence, and say so in your reply. It is the only thing besides `notes`
     you may change.
3. **Check what the change needs elsewhere,** with `git -C R grep` and `git -C R ls-tree -r --name-only H`: other
   callers or readers of what changed, a migration for a new column, a config value or documentation that goes with
   it. Say only what you looked for and found, or did not find.
4. **If you were given `T`,** see what happened on the target branch since the change was written:
   `git -C R merge-base T H` is where the change started; `git -C R diff <that> T` on the files the change touches
   and on the files of the functions on the path shows what moved. Read the code at `T` with `git -C R show T:<path>`.
   A note when the change no longer fits: a file both sides changed, a function the change calls that now works
   differently, a case the target branch added that the change does not handle.
5. **Write the notes** under `notes` in the diagram file. Besides the answers to the reviewer, two kinds:
   - `concern`: something the reviewer should look at before approving, because it could be wrong or could break
     something. For example: two places in the change that treat the same thing differently; a limit or check that
     was removed with nothing in its place; a needed piece that is missing (a migration, a caller that was not
     updated); a behaviour that changes for existing data or existing callers; a new branch no test covers.
   - `not-drawn`: something the change does that the diagram has no box for and the reviewer should still know. For
     example: a changed type or constant, a new allowed value, a changed default, a changed config file.
6. **Build and fix:** `node <this folder>/mga.mjs build --diagram <file> --name <id>`.

## When the reviewer asked something

- Go through what they said and pick out each thing they want to know. Background ("this PR is old") is not a
  question; use it to decide where to look.
- Write **one note of kind `asked` per question, before all other notes.** `question` is what they asked, in their
  words, shortened. `text` starts with the answer (`Yes.`, `No.`, `Partly.`, `Could not tell.`) and then gives the
  fact in the code that shows it.
- Answer from code you read, on the commit the question is about (`H`, or `T` when they ask what has changed
  since). If the code cannot answer it, say what you looked for and what is missing.
- An answer that is also a concern is written once, as the answer.

## What makes a note

- **A fact you read, then why it matters.** "The retry count went from 3 to 10 and the wait between tries is still
  1 second: a call that keeps failing now holds the request for 10 seconds." Not "consider reviewing the retry
  settings".
- **Say what you checked** when the note is about something missing: "`git grep` finds two other callers of
  `priceOf` that still pass the arguments in the old order."
- **One or two sentences,** plain words, 320 characters at most. Name the field, table or function.
- **The reviewer has not read these instructions.** Write "in this PR", "before this PR", "on `main` today" (the
  target branch by its name); never `B`, `H`, `T` or a commit hash.
- **`where`** is the `file:line` at head that shows it (at base, for removed code). Add `entryPoint` (its label) or
  `function` (its id) when the note belongs to one in the diagram.
- **At most 8 notes besides the answers, concerns first, the most important first.** If you have more, keep the ones
  a reviewer must not miss and drop the rest.
- When you are not sure it is a problem, say what you saw and what to check; do not call it a bug.

Not notes: style, naming and formatting; praise; a description of what the summary or the diagram already
shows (a problem is not a description: see step 1); general advice ("add
more tests", "consider logging"); guesses about code you did not read.

Change nothing else in the diagram file (the top `summary` only as step 2 says). Never change anything in the repo.

Reply with the notes as you wrote them: answers first, then concerns.
