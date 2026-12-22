# Testing rules: examples and properties

A rule file carries its own tests under `$tests`. There are two kinds, and a good file has both:

- **An example** pins one case: these inputs give these values.
- **A property** states what must hold for **every** input. `scripted-yaml test` tries every
  combination of the variables the rule reads, and when one breaks it, prints the smallest such case
  as a test line you can paste.

Examples show what a rule does. Properties guard what it promises, including the cases nobody
thought to write down.

## A file with both

`examples/access.yml`: what a user may do in a workspace, by plan, role and trial.

```yaml
$vars:
  plan:  { default: free, values: [free, pro, team] }
  role:  { default: member, values: [member, admin, owner] }
  trial: { default: false, about: A free workspace trying the paid features. }

paid!: vars.plan != "free" or vars.trial
manager!: vars.role in ["admin", "owner"]

can:
  export!: paid
  invite!: manager and vars.plan = "team"
  billing!: vars.role = "owner"

menu:
  - id: export
    $if!: can.export
  - id: invite
    $if!: can.invite
  - id: billing
    $if!: can.billing
  - id: upgrade
    $if!: vars.plan = "free"

$tests:
  - { about: A free member sees only Upgrade, vars: {}, expect: { menu.id: [upgrade] } }
  - { about: A team owner sees everything but Upgrade, vars: { plan: team, role: owner }, expect: { menu.id: [export, invite, billing] } }
  - { about: Only a manager invites, for: all, holds!: not(can.invite) or manager }
  - { about: Billing is for the owner alone, for: all, holds!: 'list contains(menu.id, "billing") = (vars.role = "owner")' }
  - { about: Upgrade shows exactly on the free plan, for: all, holds!: 'list contains(menu.id, "upgrade") = (vars.plan = "free")' }
  - { about: Every item in the menu is allowed, for: all, holds!: 'every item in menu satisfies item.id = "upgrade" or get value(can, item.id)' }
```

```
$ scripted-yaml test access.yml
pass     access.yml  A free member sees only Upgrade
pass     access.yml  A team owner sees everything but Upgrade
pass     access.yml  Only a manager invites (9 cases)
pass     access.yml  Billing is for the owner alone (18 cases)
pass     access.yml  Upgrade shows exactly on the free plan (18 cases)
pass     access.yml  Every item in the menu is allowed (18 cases)
```

The two examples tried two cases. The four properties tried 63: every plan, every role, with and
without a trial.

## What a property catches

Someone simplifies the invite rule to `invite!: vars.plan = "team"`. Both examples still pass: the
team owner may invite, the free member may not. The property does not:

```
$ scripted-yaml test access.yml
pass     access.yml  A free member sees only Upgrade
pass     access.yml  A team owner sees everything but Upgrade
FAIL     access.yml  Only a manager invites (9 cases)
           does not hold: not(can.invite) or manager
           smallest failing case:
             - { about: Only a manager invites, vars: { plan: team }, expect: { can.invite: true, manager: false } }
pass     access.yml  Billing is for the owner alone (18 cases)
pass     access.yml  Upgrade shows exactly on the free plan (18 cases)
pass     access.yml  Every item in the menu is allowed (18 cases)
```

A member of a team workspace could now invite people. The failing case is the smallest one:
`plan: team` and everything else at its default. It also shows what the keys the property reads
hold in that case. Fix the rule, or the property if the rule was right, then keep the case as an
example: paste the line under `$tests` and write the `expect` it should have.

## Writing a property

A property is a line of `$tests` with `holds!`, a formula that must be true:

```yaml
$tests:
  - { about: Only a manager invites, for: all, holds!: not(can.invite) or manager }
```

| Key | What it does |
|---|---|
| `holds!` | a formula that must give `true`. `false` fails, and so does anything that is not a boolean. It may stand beside `expect` |
| `for: all` | tries every combination of the variables that the checked keys read, and only those. `can.invite` reads `plan` and `role`, so 9 cases; `trial` is left at its default |
| `for: [plan, role]` | names the variables to try |
| `for: { plan: [pro, team] }` | names them and gives the values |
| `vars` | stay fixed in every case: `vars: { plan: team }, for: [role]` tries the three roles on the team plan |

**Without `for`**, `holds!` is checked once. That is how to state facts about data that does not
depend on inputs: every status a filter names exists, no alias is used twice, every tone is a known
one.

```yaml
  - { about: Every chip is a known status, holds!: 'every name in filters satisfies list contains(statuses.id, name)' }
```

### The values tried

| The variable | The values |
|---|---|
| has `values: [...]` in `$vars` | those |
| is a boolean, or has a boolean default | `false`, `true` |
| is text, or has a text default | empty, and its own name as a word |
| is a number, or has a number default | `0`, `1` |
| anything else (a map, a list, no default) | give its values under `for`, or `values` in `$vars` |

The default always comes first. `values` also guards the application: `resolve` refuses a value
that is not listed, so give it to every variable that is one of a few words.

### Formulas that read well

- "If A then B" is `not(A) or B`.
- "Exactly when": `list contains(menu.id, "billing") = (vars.role = "owner")`.
- Over a list: `every item in menu satisfies …`, `some …`, `count(menu) > 0`.
- The first match of a list is `list[1]`, the last `list[-1]`.
- A field an item may lack: `get value(item, "glyph")`. `item.glyph` on an item without it is an error.
- Put brackets around an `in` test inside `and` / `or`: `(x in ["a", "b"]) or y`. Without them it is null.
- Check what the application reads (`menu`), not only the keys it is computed from (`can`).
- In the one-line form, a formula with `,`, `[ ]`, `{ }` or `: ` goes in single quotes.

## Good properties to look for

Ask what would be a bug in any case. Each answer is a property.

- **Permissions**: only an owner sees billing; nobody gets an action the policy denies.
- **Lists that pick the first match**: one always matches; the fallback is last; a waiting state
  comes before a done state.
- **Money**: the discount never exceeds the subtotal; the total is never negative.
- **State machines**: every state but the final ones has a way out.
- **Data that refers to data**: every id a list names exists; no id is used twice.

What not to write: a test that repeats a value the file states (`expect: { limits.redirects: 10 }`
beside `redirects: 10`). It cannot catch a mistake, only an edit.

## Limits

- Every combination is tried, so name fewer variables when there are many: more than 10 000 cases
  is an error. Fix some in `vars`, or name the ones that matter in `for`.
- A property computes only what it checks, not the whole file. An example without `for` computes
  the whole file.

## From the code and the command line

```
$ scripted-yaml test access.yml        # exit code 1 when a test fails
```

```ts
const document = await scripted.load('rules/access.yml');
for (const result of document.test()) {
  console.log(result.passed, result.about, result.cases, result.failures);
}
```

`cases` is how many combinations a test tried: 1 without `for`. The full rules are in
[SPEC.md, section 3.8](../SPEC.md#38-tests-examples-the-file-must-satisfy).
