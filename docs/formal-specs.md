# Formal specs: states, actions and invariants

A rule file says what a value is. A **formal spec** says how something changes: which states a
payment can be in, what can happen to it, and what must never break, whatever the order of events.

- `scripted-yaml test` walks **every state** the actions can reach and checks every invariant there.
- A test of your application follows the same spec on the **real code**, with any test runner.

## A payment

`examples/checkout.yml`:

```yaml
# A payment, as a formal spec: what it can be, what can happen to it, and what must never break.
$state:
  status:      { default: pending, values: [pending, paid, refunded] }
  settlements: { type: integer, default: 0, min: 0, max: 3, about: How many times money was taken. }

$actions:
  settle:
    when!: state.status = "pending"
    set:
      status: paid
      settlements!: state.settlements + 1
  refund:
    when!: state.status = "paid"
    set:
      status: refunded

$invariants:
  settled_once:
    rule: A payment is settled at most once
    holds!: state.settlements <= 1
  refund_needs_payment:
    rule: Only a settled payment is refunded
    holds!: state.status != "refunded" or state.settlements > 0
```

| Keyword | What it holds |
|---|---|
| `$state` | the fields, each with a `default`: together, the state everything starts in |
| `$actions` | what can happen. `when!` says in which states; `set` gives the fields that change |
| `$invariants` | `holds!`, a formula that is true in every state; `rule` says it in words |

Formulas read the state as `state.NAME`, as they read variables as `vars.NAME`. Every formula of
`set` reads the state **before** the action, and a field `set` leaves out stays as it is. An action
without `when!` can always happen. An action or an invariant may also have `about` and `source`,
such as the line of code or the ticket it comes from.

## Checking the spec

```
$ scripted-yaml test checkout.yml
pass     checkout.yml  A payment is settled at most once (3 states)
pass     checkout.yml  Only a settled payment is refunded (3 states)
pass     checkout.yml  Every action can happen and keeps to $state (3 states)
```

Say the guard of `settle` is written carelessly, as `when!: state.status != "refunded"`:

```
$ scripted-yaml test checkout.yml
FAIL     checkout.yml  A payment is settled at most once (7 states)
           does not hold: state.settlements <= 1
           shortest way there: settle -> settle
           state: {"status":"paid","settlements":2}
pass     checkout.yml  Only a settled payment is refunded (7 states)
pass     checkout.yml  Every action can happen and keeps to $state (7 states)
```

Two clicks on Pay take the money twice, and the path is the shortest that does it.

There are endless sequences of actions and only a few states, and that is why "every" is possible:
the walk starts at the defaults, tries each action, and does not walk again from a state it has seen.
The last line of the output checks the spec itself: an action no state allows, or one that leads out
of `$state`, is a mistake in the file.

## Types

A field takes the same settings as a variable of `$vars`, and here they are always checked.

| Setting | Meaning |
|---|---|
| `type` | `text`, `number`, `integer`, `boolean` or `list` |
| `values: [a, b]` | one of these |
| `min`, `max` | the least and the greatest number |

`validate` checks each default and each plain value under `set`; `test` checks what the formulas give.
`integer`, `min` and `max` work in `$vars` too, and `for: all` of a property then tries that range.

**Bound every number.** A counter without `max` may have endless states. The walk stops at 10 000 and
reports the invariants as *not checked in every state*, which fails: it is not a pass.

## Checking the application

The spec can be right and the code wrong. A test does the same actions on both and compares them.

`payment.js`:

```js
export class Payment {
  status = 'pending';
  settlements = [];

  settle() {
    if (this.status !== 'pending') throw new Error('Already settled');
    this.settlements.push({ amount: 100 });
    this.status = 'paid';
  }

  refund() {
    if (this.status !== 'paid') throw new Error('Not paid');
    this.status = 'refunded';
  }
}
```

`payment.test.js`, with Node's test runner and [fast-check](https://fast-check.dev) 5:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { ScriptedYaml } from 'scripted-yaml';
import { Payment } from './payment.js';

const model = (await new ScriptedYaml().load('checkout.yml')).model();

// the application's state, in the words of the spec
const read = (payment) => ({ status: payment.status, settlements: payment.settlements.length });

// does the same actions on the application and on the spec, and compares them after each
function follow(actions) {
  const payment = new Payment();
  let state = model.start;
  for (const action of actions) {
    if (model.can(state, action)) {
      payment[action]();
      state = model.next(state, action);
    } else {
      assert.throws(() => payment[action](), undefined, `${actions.join(' -> ')}: ${action} must be refused when ${state.status}`);
    }
    assert.deepEqual(read(payment), state);
  }
}

test('every action in every state', () => {
  for (const path of model.explore().paths) follow(path);
});

test('long random sequences', async () => {
  const actions = fc.array(fc.constantFrom(...model.actions), { maxLength: 20 });
  await fc.assert(fc.property(actions, follow));
});
```

Remove the first line of `settle()` and both tests fail. The first names the path:

```
settle -> settle: settle must be refused when paid
```

- **`every action in every state`** needs no other library. `explore().paths` holds a path to each
  action in each reachable state, refused ones too: 6 paths here. It covers the whole spec.
- **`long random sequences`** is property-based testing: fast-check makes up sequences and shortens one
  that fails. It finds what depends on history the spec does not describe, such as a cache.

Only `new Payment()`, `payment[action]()` and `read` are about this application. For an API or a
browser, make them `async` and wait for them; the first test is then usually enough, as each path is slow.

### The model

`document.model({ vars, functions })` gives:

| Call | Gives |
|---|---|
| `start` | the state of the defaults |
| `actions`, `invariants` | their names |
| `can(state, action)` | whether the action may happen |
| `next(state, action)` | the state after it; throws when it may not happen |
| `broken(state)` | the names of the invariants the state breaks. Give it `read(payment)` to check the application's own state |
| `tla({ name })` | the model [in TLA+](#exporting): `name`, `module` and `config` |
| `explore({ limit })` | `states`, `counterexamples`, `errors`, `never`, `paths` and `complete` |

It keeps no state of its own. A state must have every field of `$state` and no other.

## How this relates to TLA+

It is the same idea. A TLA+ spec is a start, a set of possible steps, and invariants; its model checker,
TLC, also walks every reachable state. So the file can be written as TLA+:

```
$ scripted-yaml export tla checkout.yml
---- MODULE checkout ----
\* Written by scripted-yaml from checkout.yml. Change that file, not this one.
EXTENDS Integers
VARIABLES status, settlements
vars == <<status, settlements>>

TypeOK == /\ status \in {"pending", "paid", "refunded"}
          /\ settlements \in 0..3

Init == /\ status = "pending"
        /\ settlements = 0

settle == /\ status = "pending"
          /\ status' = "paid"
          /\ settlements' = settlements + 1

refund == /\ status = "paid"
          /\ status' = "refunded"
          /\ UNCHANGED settlements

Next == settle \/ refund
Spec == Init /\ [][Next]_vars

\* A payment is settled at most once
settled_once == settlements <= 1

\* Only a settled payment is refunded
refund_needs_payment == status /= "refunded" \/ settlements > 0

====

Save the module as checkout.tla, and this as checkout.cfg beside it, for TLC:

SPECIFICATION Spec
INVARIANT TypeOK
INVARIANT settled_once
INVARIANT refund_needs_payment
\* A state with no next action, such as the last one, is not a mistake.
CHECK_DEADLOCK FALSE
```

| scripted-yaml | TLA+ |
|---|---|
| the defaults of `$state` | `Init` |
| `type`, `values`, `min`, `max` | `TypeOK` |
| `when!: state.status = "pending"` | `status = "pending"` |
| `settlements!: state.settlements + 1` | `settlements' = settlements + 1`: the prime means "after the step" |
| a field `set` leaves out | `UNCHANGED settlements` |
| all of `$actions` | `Next`, the actions joined by "or" |
| `holds!` | an invariant |

Within the bounds of `$state`, a pass here means what a pass of TLC means: no reachable state breaks
an invariant. Neither says anything about the code; that is what the test above is for.

**What TLA+ has and this does not:**

- **"Eventually".** "Every payment is settled in the end" is about whole runs, not single states.
- **Very large models.** Its tools handle many more states than 10 000.
- **Proof without bounds.** Apalache and TLAPS can show an invariant for any number of settlements. The
  argument is by induction: the start is good, and no step leads from a good state to a bad one.

For a login, an order or a subscription, the walk is usually enough. For the rest, export the file and
go on with the tools of TLA+.

### Exporting

```
$ scripted-yaml export tla checkout.yml --out specs/checkout.tla
wrote    specs/checkout.tla
wrote    specs/checkout.cfg
```

Without `--out` both texts go to stdout, the configuration after the end of the module, where TLA+ reads
nothing. `--var` and `--vars` give variables; their values are written into the module. In code:

```js
const { name, module, config } = document.model({ vars }).tla({ name: 'checkout' });
```

`name` may be left out: it is then the name of the file. TLA+ wants the module in `NAME.tla`. With Java and
[tla2tools.jar](https://github.com/tlaplus/tlaplus/releases), TLC checks it from the folder of the two files:

```
java -cp tla2tools.jar tlc2.TLC checkout
```

An export writes both files again, so put what you add, such as an "eventually", in a module of your own
that starts with `EXTENDS checkout`.

| In a formula | Exported |
|---|---|
| whole numbers, text, `true` and `false` | yes |
| `and`, `or`, `not()`, `if`, comparisons, `between`, `in` a list or a range | yes |
| `+`, `-`, `*` | yes |
| `vars`, keys of the file, formulas of `$functions` | yes; keys and functions become definitions |
| decimals and `/` | no: TLC has whole numbers only. Count in cents |
| `null` | no: use a value such as `none` |
| lists, `{{ }}`, other built-in functions, JavaScript functions | no |

What cannot be exported is an error that names the line, in code an `ExportFailed`, and nothing is written.
A name TLA+ keeps for itself, or that is used twice, gets a number: an action `Next` becomes `Next_2`.

## In the test pipeline

`scripted-yaml test` exits with 1 when an invariant breaks, as when an example or a property fails. Run it
with the project's tests, so that a careless edit of the spec fails the build:

```json
"scripts": {
  "test:rules": "scripted-yaml validate rules/*.yml && scripted-yaml test rules/*.yml",
  "test": "npm run test:rules && node --test"
}
```

The test that [follows the application](#checking-the-application) is part of the project's own suite and
runs with it. To run TLC as well, export in the pipeline and run it on what was written:

```yaml
- run: npx scripted-yaml export tla rules/checkout.yml --out specs/checkout.tla
- run: curl -sSLo tla2tools.jar https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar
- run: java -cp ../tla2tools.jar tlc2.TLC checkout
  working-directory: specs
```

## Limits

- An action has no parameters. Write one action per case that matters (`pay_in_full`, `pay_part`).
- An action is one step. Where two can overlap, split them: `start_settling` and `finish_settling`.
- The spec is as right as the person or agent who wrote it. Review the `rule` lines first.
