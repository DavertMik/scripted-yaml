# Formal specs: what can happen, and what must never break

Write one when a rule is about the ORDER of events: a payment, an order, a login, a subscription.
For a value that depends only on inputs, `$vars` with properties is enough (`properties.md`).

## The form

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

- **`$state`**: every field has a `default`; together they are the start. Give words `values`, numbers
  `type: integer` with `min` and `max`. Keep only the fields a rule needs: no names, no amounts.
- **`$actions`**: `when!` says in which states it may happen; `set` holds only the fields that change.
  Every formula reads the state BEFORE the action. An action has no parameters: one per case.
- **`$invariants`**: `holds!` must be true in every state. "If A then B" is `not(A) or B`.
- Read a field as `state.status`, never `status`. Equals is one `=`.
- Add `source:` to an action or an invariant with the file and line, or the ticket, it comes from.
- Do not guess what the sources do not say: leave it out and tell the user.

## Checking

Run `scripted-yaml validate`, then `scripted-yaml test <file>`. It walks every state the actions reach.

- `shortest way there: settle -> settle`: these actions, in this order, break the rule. Decide whether
  the application does this too: then it is a bug to report, not a spec to change. If it does not,
  the guard is written wrongly.
- `no reachable state allows "refund"`: a guard or an earlier action is wrong.
- `not checked in every state`: bound the numbers with `min` and `max`. This is not a pass.

## Testing the application against it

`const model = (await new ScriptedYaml().load('checkout.yml')).model()`, then for each path of
`model.explore().paths`, from a new object and `state = model.start`, for each action:

- `model.can(state, action)` true: do it on the application, then `state = model.next(state, action)`;
- false: the application must refuse it;
- after both, the application's state, written with the fields of `$state`, equals `state`.

With a property-based testing library, follow random lists of `model.actions` the same way.

## Exporting to TLA+

`scripted-yaml export tla <file>` prints a TLA+ module; `--out name.tla` writes it and `name.cfg` for TLC. In
code: `model.tla()`. If the user wants the export, avoid what it refuses: decimals, `/`, `null`, lists,
`{{ }}`, and functions other than `not` and those of `$functions`.

## In the pipeline

`scripted-yaml test` exits with 1 when an invariant breaks: add it to the project's test script, and the
test that follows the application to its own suite. `pipeline.md` beside this file shows both, and a TLC job.
