# The diagram file

One JSON file per review. Agents write it; `mga build` turns it into the review the UI draws. The build copies the
source text and the line diff of each function from git and adds up totals. It does not read code for meaning: what
the file says is what is drawn.

```jsonc
{
  "repo": "/abs/path/to/the/checkout",    // on Windows with forward slashes and the drive: "C:/Users/me/orders"
  "base": "main",                         // revision before the change (branch or commit)
  "head": "gift-cards-skip-fraud-check",  // revision after the change
  "title": "Gift-card orders skip the fraud check",
  "summary": "Two or three plain sentences: what the change does.",   // shown on the page, above the notes

  // Only for a change no entry point reaches (infra, config, CI, docs, dependency versions, code nothing calls yet).
  // Give the reason and leave everything below out.
  "notCodePath": "only the Dockerfile changed",

  // Examples that are followed through the path (see "Examples" below). Written by the example agent, so they
  // illustrate; they are not recorded from a run.
  "examples": [
    { "id": "gift-card", "label": "Gift-card order of €50", "entryPoint": "POST /orders" },
    { "id": "book", "label": "Book order of €20", "entryPoint": "POST /orders" }
  ],

  "entryPoints": [
    { "kind": "api", "label": "POST /orders",
      "handler": "OrdersController.create",          // the function the framework calls; listed under "functions"
      "file": "src/orders/orders.controller.ts", "line": 10,   // where the route / listener is declared
      "reaches": ["OrdersService.place"],            // the changed function(s) it reaches
      "traced": true },                              // true: the path from here to the change is in "functions"
    { "kind": "consumer", "label": "topic order-retry", "handler": "OrdersController.retry",
      "file": "src/orders/orders.controller.ts", "line": 21, "reaches": ["OrdersService.place"], "traced": false }
  ],

  "functions": {
    // The two handlers, "OrdersController.create" and "OrdersController.retry", are listed here too, written the
    // same way as the function below. They are left out to keep this sample short; the build rejects a file without them.
    // A function that was read: it has "steps" (an empty list means it was read and does nothing worth a step).
    "OrdersService.place": {
      "file": "src/orders/orders.service.ts", "line": 15, "endLine": 20,
      "change": "modified",                          // added | modified | removed | unchanged (default)
      "summary": "Runs the fraud check unless the order is a gift card, then saves the order.",
      // What this function gets and returns in each example that reaches it, and which of its steps run ("runs":
      // places in "steps" below, 1 = the first). The gift-card order skips the fraud check, so only step 2 runs.
      "examples": [
        { "example": "gift-card", "input": { "dto": { "customerId": "c-1", "product": "GIFT_CARD", "amount": 50 } },
          "output": { "id": "o-1", "customerId": "c-1", "product": "GIFT_CARD", "amount": 50 }, "runs": [2] },
        { "example": "book", "input": { "dto": { "customerId": "c-2", "product": "BOOK", "amount": 20 } },
          "output": { "id": "o-2", "customerId": "c-2", "product": "BOOK", "amount": 20 }, "runs": [1, 2] }
      ],
      "steps": [
        { "kind": "call", "target": "FraudClient.check", "label": "check the order for fraud",
          "condition": "only when the product is not a gift card", "line": 17 },
        { "kind": "effect", "effect": { "kind": "db.write", "target": "orders" }, "label": "write orders", "line": 19 }
      ],
      // For a modified or removed function: the same, read from the base revision.
      "before": {
        "line": 15, "endLine": 18,
        "steps": [
          { "kind": "call", "target": "FraudClient.check", "label": "check the order for fraud", "line": 16 },
          { "kind": "effect", "effect": { "kind": "db.write", "target": "orders" }, "label": "write orders", "line": 17 }
        ]
      }
    },
    // A function nobody has read yet: no "steps". It is drawn as a "not opened" box, and nothing is claimed about it.
    "FraudClient.check": { "file": "src/fraud/fraud.client.ts", "line": 10 }
  }
}
```

## Lines

An entry point's `line` is where the route or listener is declared (its decorator or registration). A function's
`line` is where its declaration starts, and `endLine` where it ends; `endLine` is only needed once it was read.

## Function ids

`Class.method`. For a function outside a class, `fileName.function` (`pricing.roundAmount`).

## Steps

The steps of a function are listed **in the order they run**. Each step is one of:

| kind | what it is | fields |
|---|---|---|
| `call` | a call to another function of this project | `target`: its id. It must be listed under `functions` (without `steps` if you did not read it). |
| `effect` | something this function does to the outside world itself, usually through a library: a query, a message, an HTTP call, a stored file | `effect.kind`: `db.read`, `db.write`, `kafka`, `http`, `queue`, `event`, `outbox`, `metric`, `log`, `cache` or `storage`. `effect.target`: the real table, topic, host, queue, metric or bucket name, as declared in the code. For `http` it is the host (`fraud-service.example`), not the full URL. For `storage` it is the bucket or folder; when only a setting holds its name, the setting. |
| `stop` | an early `return` or `throw` that ends the function | `what`: the exception class or the returned value. `returns: true` for a return. A throw inside a `try` block that has a catch does not end the function (see "A `try`"). |

A branch that ends by returning the result of a call (`if (clear) return compare(...)`, a `case` of a `switch`) is
two steps under the same condition: the `call`, then a `stop` with `returns: true`. Without the stop the function
is drawn as if it carried on to the next step.

Every step also has:

- `label`: what the step does, in a few words that start with a verb: "check the order for fraud", "write orders",
  "reject the request". Never the arguments.
- `line`: the line that does it.
- `condition`, only when the step does not always run: "only when the product is not a gift card". Plain words, not
  code. It is drawn as a check with a yes arrow and a no arrow, like a flowchart.
  - Steps that run under the same check, one after the other, carry exactly the same words.
  - The steps on the other side of that check (the `else`) come right after them, with `"condition": "otherwise"`.
  - An `"otherwise"` always has steps of its check right before it. When the yes side of an `if` has no step of
    its own (only the `else` does something), write the else side with the negated condition instead: "only when
    the product is not a gift card".
  - A condition that is the same before and after the change is written with the same words on both sides.
- `within`, only for a step that sits in **a check inside another check**: `condition` is then the innermost
  check, and `within` names the checks around it, each in exactly that check's words (or `"otherwise"` when the
  step sits on that check's else side). One outer check is one string; several are a list, outermost first.
  - A step that sits directly in the outer check has no `within`: the outer check is its `condition`.
  - Write the checks as deep as the code nests them, one check per `if`. Do not join two of them into one
    condition.

```jsonc
// if (order.express) { if (order.abroad) { if (order.weight > 30) throw … } else { if (!stock.has(order)) throw … } }
{ "kind": "stop", "what": "TooHeavyError", "label": "reject the order that is too heavy",
  "condition": "only when the order weighs more than 30 kg",
  "within": ["only when the order is express", "only when the order goes abroad"], "line": 12 },
{ "kind": "stop", "what": "OutOfStockError", "label": "reject the order with an item out of stock",
  "condition": "only when an item is not in stock",
  "within": ["only when the order is express", "otherwise"], "line": 18 }
```

**`else if` and `switch`.** Each next case is a check on the else side of the case before it. Its steps carry
`"within": "otherwise"`, the steps of the case after that `["otherwise", "otherwise"]`, and so on. The final `else`
or `default` is `"condition": "otherwise"` with the same `within` as the last case.

```jsonc
// if (kind === 'card') chargeCard(); else if (kind === 'bank') debitBank(); else sendInvoice();
{ "kind": "call", "target": "Payments.chargeCard", "label": "charge the card",
  "condition": "only when the customer pays by card", "line": 4 },
{ "kind": "call", "target": "Payments.debitBank", "label": "debit the bank account",
  "condition": "only when the customer pays by bank", "within": "otherwise", "line": 6 },
{ "kind": "call", "target": "Invoices.send", "label": "send an invoice",
  "condition": "otherwise", "within": "otherwise", "line": 8 }
```

Checks written one after the other, with no `within`, are separate `if` statements: each is asked whatever the one
before answered. Written that way, an `else if` chain is drawn as if one case could run into the next.

- `loop: true`, only when the step runs once per item of a list.
- `transaction`, only when the step runs inside a database transaction: a short name for it ("the order transaction").
  Steps with the same name are drawn in one box.
  - A stop inside the transaction carries the name too.
  - The call that opens a transaction (`manager.transaction(...)`, `@Transactional`) is not a step itself.
  - A function that runs entirely inside a transaction its caller opened: its steps carry the caller's name for it.

**A `try`.** Every step inside a `try` block carries `try`: a short name for what the try does ("placing the
order"). The steps of its `catch` block come right after them and carry `catch` with the same name. The steps of
its `finally` block come right after those and carry `finally` with the same name. The try's steps are drawn in one
box, with a "fails" arrow from the box to the steps of the catch.

```jsonc
{ "kind": "stop", "what": "BadRequestException", "label": "reject the order without items",
  "condition": "only when the order has no items", "try": "placing the order", "line": 10 },
{ "kind": "call", "target": "OrdersService.place", "label": "place the order",
  "try": "placing the order", "line": 12 },
{ "kind": "call", "target": "Metrics.orderFailed", "label": "count the failure",
  "catch": "placing the order", "line": 15 },
{ "kind": "stop", "what": "HttpException", "label": "pass the HTTP error on",
  "condition": "only when the error is an HTTP error", "catch": "placing the order", "line": 17 },
{ "kind": "stop", "what": "InternalServerErrorException", "label": "answer with a server error",
  "condition": "otherwise", "catch": "placing the order", "line": 19 },
{ "kind": "effect", "effect": { "kind": "cache", "target": "order-lock" }, "label": "release the lock",
  "finally": "placing the order", "line": 22 }
```

- Every step of the three blocks is marked, a `stop` too. A step before or after the whole try statement carries
  none of the three.
- The steps of the catch carry no "only when … fails" condition: `catch` says that. A check inside a block is an
  ordinary `condition` (with `within` for a check inside that one), as anywhere else.
- A `throw` inside the try block is a `stop` with `try`. It does not end the function: it goes on at the catch.
  (In a try with a finally and no catch it does end the function, after the finally's steps.)
- A `throw` inside the catch is a `stop` with `catch`, also when the catch does nothing but pass the error on.
- A catch that handles only some errors: a check on the kind of error, and a `stop` under `"condition":
  "otherwise"` for the errors it passes on.
- A `return` inside the try block or the catch is a `stop` with `returns: true`, like any early return, whenever
  steps follow the whole try statement: without it the drawing runs on into those steps. Only when nothing follows
  the try statement is the last return of the try block the function's end, with no `stop`.
- A catch with no step of its own that lets the function go on (it is empty, or only writes an info or warning
  log): the try's steps carry `try` and there are no `catch` steps. The box then says that a failure is ignored.
- A call with its handler on the same statement (`send(mail).catch((e) => …)`) is a try of one step: the call
  carries `try`, the steps of the handler carry `catch`.
- Two try statements in one function get two names. A try that is there before and after the change has the same
  name on both sides.
- A try block with no step of its own (plain computation only, such as parsing) is not written as a try: the
  steps of its catch carry a condition instead ("only when parsing the message fails").

**A try inside another try.** A step carries the name of every block it sits in. When a try statement sits inside
the try block, the catch or the finally of another one, all its steps carry the outer block's name too. Two names
in the same field are a list, outer first.

```jsonc
// try { load(); try { sendMail() } catch { logFailedMail() } } catch { countFailure() }
{ "kind": "call", "target": "Orders.load", "label": "load the order", "try": "placing the order", "line": 5 },
{ "kind": "call", "target": "Mailer.send", "label": "send the mail",
  "try": ["placing the order", "sending the mail"], "line": 7 },
{ "kind": "effect", "effect": { "kind": "log", "target": "OrdersService" }, "label": "log the failed mail",
  "try": "placing the order", "catch": "sending the mail", "line": 9 },
{ "kind": "call", "target": "Metrics.orderFailed", "label": "count the failure",
  "catch": "placing the order", "line": 12 }
```

**A check that an earlier branch already decided.** Code often sets a value on one side of a check and tests it
right after: `const refusal = enabled ? rules.check(order) : 'feature off'; if (refusal) throw …`. With the feature
off, the second check has only one answer. Written as two checks one after the other, the first one's "no" side
runs into the second, and the drawing shows a yes and a no where only one can happen. Draw what happens, not the
shape of the code:

- The side that is already decided gets its own steps down to where it ends, under the first check's condition.
- The second check is written only on the path where both answers are possible.
- A `throw` or `return` that both paths reach through one line of code is written once on each path, with the
  same `line`.

```jsonc
{ "kind": "call", "target": "Features.isEnabled", "label": "check the feature flag", "line": 10 },
{ "kind": "stop", "what": "OrderRefusedError", "label": "refuse: the feature is off",
  "condition": "only when the feature is off", "line": 13 },
{ "kind": "call", "target": "OrderRules.check", "label": "check the order against the rules", "line": 11 },
{ "kind": "stop", "what": "OrderRefusedError", "label": "refuse the order",
  "condition": "only when a rule refuses the order", "line": 13 }
```

**An abstract method, or a method of an interface,** has no body of its own. Its steps are the calls to the
functions that implement it, each with the condition that selects it ("only when the service runs in production");
with one implementation, one call and no condition. Its `summary` says which one runs where. The one exception is
the next rule.

**An entry point that runs as a subclass (`runsAs`).** Only for this shape: the handler is a function of a parent
class, the entry point is registered by a subclass, and that subclass replaces a function the handler calls (or
supplies one that is abstract in the parent). Which function runs is then decided by the class, not by a check in
the code, so no step gets a condition for it.

```jsonc
// class QueueWorker { handle(msg) { if (!this.accepts(msg)) return; this.jobs.run(msg); }  accepts(msg) { return true; } }
// class OrderWorker extends QueueWorker { accepts(msg) { return msg.type === 'order'; } }     // topic order-jobs
// class RefundWorker extends QueueWorker { }                                                 // topic refund-jobs
"entryPoints": [
  { "kind": "consumer", "label": "topic order-jobs", "handler": "QueueWorker.handle", "runsAs": "OrderWorker", … },
  { "kind": "consumer", "label": "topic refund-jobs", "handler": "QueueWorker.handle", … }  // replaces nothing: no runsAs
],
"functions": {
  "QueueWorker.handle": { …, "steps": [
    { "kind": "call", "target": "QueueWorker.accepts", "label": "check the message is one to handle", "line": 2 },
    { "kind": "stop", "what": "nothing", "returns": true, "label": "skip the message",
      "condition": "only when the message is not one to handle", "line": 2 },
    { "kind": "call", "target": "JobRunner.run", "label": "run the job", "line": 2 } ] },
  "QueueWorker.accepts": { "file": "src/queue/queue.worker.ts", "line": 3 },
  "OrderWorker.accepts": { "file": "src/orders/order.worker.ts", "line": 5 }
}
```

- `handler` stays the parent's function: that is where the code is. `runsAs` is the subclass.
- The handler's steps are written once, as the parent's code reads. A call to `this.accepts()` is one call to
  `QueueWorker.accepts`, with no condition about which class, topic or entry point runs.
- The subclass's function is listed under its own name (`OrderWorker.accepts`). In the flow of an entry point that
  runs as `OrderWorker` the build sends the call there; every other entry point keeps the parent's function.
- An example's entry goes on the function that runs for the entry point the example enters by.
- Leave `runsAs` out when the subclass replaces nothing the handler calls. It is never for an interface with several
  implementations, an injected service or a map of handlers: those are written as before.

**One write, several targets.** A single call that writes messages for two topics, or rows for two tables, is one
`effect` step per topic or table, each with the condition under which it has something to write. A `target` is
always one real name, never two joined together.

**Logs.** Only an error log or an audit log is a step (`log`). Info, warning and debug logs are not steps.

Not steps: plain computation, building objects. A library call wrapped in library helpers (a retry, a promise
wrapper) is still one effect step.

## Descriptions

Every function that was read has a `summary`: one or two short sentences in plain words saying what it does. It is
shown on the function's box. A function nobody read has none.

## Request rules (`request` on an entry point)

Most frameworks check a request before the handler runs: required fields, types, lengths, allowed values, list
sizes. When the change adds, removes or changes such a rule for an entry point's request (body, query or path
parameters), that entry point carries `request`. It is drawn as a box between the entry point and the handler's
first step.

```jsonc
{ "kind": "api", "label": "POST /orders", "handler": "OrdersController.create", "...": "...",
  "request": {
    "file": "src/orders/dto/create-order.dto.ts", "line": 8,   // where the rules are declared
    "onFail": "answers 400",       // what a request that breaks a rule gets; leave it out if you did not read that
    "rules": [
      { "change": "added",   "rule": "giftMessage: optional text, at most 200 characters" },
      { "change": "removed", "rule": "items: at most 20 per order" },
      { "change": "changed", "rule": "amount: a number above 0", "before": "amount: any number" }
    ] } }
```

- Only the rules the change touched. An entry point whose request rules did not change has no `request`.
- One line per field: its name, then its rule in plain words. A field that holds a list of objects is still one
  line, saying what each item must have.
- A new field is `added`, with all its rules in that one line. A field that gained or lost a rule is `changed`, with
  `before`. A rule on the whole request (a list size) is a line of its own.
- Read the rules at head and at base. A removed rule is read from base.

## Tables (`tables`)

When the change adds, removes or changes columns of a table that a step in the file reads or writes, say so at the
top of the file. The columns are drawn on the first step that reads or writes that table.

```jsonc
"tables": {
  "orders": { "file": "src/orders/order.entity.ts", "line": 6,   // where the table is declared
    "columns": [
      { "change": "added",   "column": "giftMessage: text, can be empty" },
      { "change": "changed", "column": "amount: decimal(12,2)", "before": "amount: integer" }
    ] }
}
```

- The key is the table name exactly as the steps write it in `effect.target`.
- One line per column: its name, type, whether it can be empty, its default.
- Only tables a step in the file reads or writes. Leave other changed tables out.
- It says what the code declares. Whether the database already has the column is not known from it.

## Notes (`notes`)

A few short notes for the reviewer, written last by the notes agent (`NOTES.md`): answers to what the reviewer asked
before the review started, what to check before approving, and what the change does that the diagram does not show.

```jsonc
"notes": [
  { "kind": "asked",                                   // "asked", "concern" or "not-drawn"
    "question": "Are orders paid by gift card covered too?",   // only for "asked": what the reviewer asked, in short
    "text": "No. `refundOrder` returns early when the payment type is `GIFT_CARD`, before the new check runs.",
    "where": "src/orders/refund.service.ts:41" },      // file:line the note is about
  { "kind": "concern",
    "text": "The limit of 20 items per order is gone and nothing replaces it: one request can now insert any number of rows in one transaction.",
    "where": "src/orders/dto/create-order.dto.ts:14",
    "entryPoint": "POST /orders" }                     // or "function": its id; leave both out when it fits neither
]
```

One `asked` note per thing the reviewer asked (6 at most), then at most 8 others. Each is one or two sentences (320
characters at most); a `question` is 140 characters at most.

## Examples

One or two made-up requests per traced entry point that a reviewer can follow through the diagram, picked so that
they show the change: one that takes the changed path, and one that does not. A third only when the change itself
has a third outcome that the first two do not show. They are written by the example agent
(`EXAMPLES.md`), after the steps are in the file. They describe the code after the change.

- List them at the top under `examples`, each with an `id`, a `label` in plain words and the `entryPoint` it enters by.
  Every traced entry point has at least one.
- For every function with `steps` that an example reaches, add an entry under that function's `examples`:
  - `example`: the example's id.
  - `input`: what the function is called with, argument name → value.
  - `output`: what it returns. A function that returns nothing has no `output`. If it throws in this example:
    `error` instead: one string, the exception and its message, as `"OutOfStockError: item 7 is sold out"`, with
    `status` for an HTTP status.
  - `runs`: which of the function's steps run in this example, as their places in `steps` (1 = the first), in order.
    The example takes one side of every check it meets, and ends at the first `stop` it runs.
    - Steps directly under the same check, one after the other, run together or not at all.
    - The yes side and the `"otherwise"` side of a check never both run. When each side has a step that always
      runs there, exactly one of the two sides is listed.
    - A step with `within` can only run when every check around it is taken.
    - A step with no condition runs in every example that gets that far.
    - Nothing after a `stop` that runs is listed, with two exceptions. After a throw inside a try block, the list
      goes on with the steps of that try's catch. And the steps of a `finally` run whatever happened before them.
    - When a step inside a try block fails in the example (the function it calls throws), that step is listed, the
      rest of the try block is not, and the list goes on with the steps of the catch that run. When the try has
      no catch steps (the failure is ignored), it goes on with the steps after the try.
    - If a called function throws and nothing here catches it, the list ends at that call and the entry has `error`.
    - A function with no condition, no `stop` and no try may leave `runs` out: all its steps run.
    - When none of its steps run (every step is under a condition the example does not meet): `"runs": []`.
    - A step that loops over a list runs when the list has at least one item.
- Leave out arguments that only carry plumbing (a transaction manager, a logger, a request context).
- Keep the same values all the way down: the order that enters `POST /orders` is the same order `place` receives.
- Take realistic values from the code's types, or from a test if there is one. Do not run anything.
- A function the example does not reach gets no entry for it: one called only by a step that does not run, for
  instance. A function nobody read gets none.
- A function that one example calls **from more than one function** gets one entry per calling function, each
  with `calledBy`: the id of the function that makes the call. The values and `runs` are those of that call (the
  same helper may take a different path each time).
- A function that one example calls **more than once from the same function** gets one entry per step that calls it
  and runs, each with `calledBy` and `atStep`: the place of that step in the calling function's `steps`. A receipt
  mailed to the buyer at step 2 and to the shop at step 5 is two entries of `Mailer.send`:

  ```jsonc
  { "example": "paid", "calledBy": "ReceiptService.sendAll", "atStep": 2, "input": { "to": "buyer@example.com" } },
  { "example": "paid", "calledBy": "ReceiptService.sendAll", "atStep": 5, "input": { "to": "shop@example.com" } }
  ```

  Only one level down: the functions that `Mailer.send` calls itself get one entry, for the first of the calls.
  The page says "values of this repeated call are not written" on a later call that has no entry of its own. A step
  that loops is one step: one entry, for the first item.

## Kinds, and proposing a new one

The kinds of side effect (`effect.kind`) and entry point (`kind`) you may use are a fixed list with meanings:
`node <this folder>/mga.mjs kinds` prints it. It also prints kinds the user turned down.

When the code does something no kind in the list fits (for example, it sends an email), **do not pick
the closest one.** Propose a new kind, and use it:

```jsonc
"proposedKinds": [
  { "name": "email", "for": "effect",                 // "effect" or "entryPoint"
    "label": "email",                                 // shown on the box
    "means": "sends an email; target = the template",
    "where": "src/orders/orders.service.ts:42" }      // where you met it
]
```

The box is drawn marked "proposed", and the user approves or rejects it afterwards. An approved kind joins the list
for every later review. Propose rarely: only for something a reviewer would want to see as its own kind of box. Do
not propose a kind the user turned down; leave that step out and mention it in the function's `summary`.

## Reading rule

A function is either read in full, and then every call and side effect in it is a step, or it is not read, and then
it has no `steps`. Never write steps for code you did not read.

Read code at a revision with the commit hash written out (`git show 1a2b3c4:src/file.ts`). With the revision in a
shell variable, zsh garbles `$H:src/…`; write `"${H}:src/…"`.
