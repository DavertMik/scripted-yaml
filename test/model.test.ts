// $state, $actions and $invariants: a formal spec in a file, explored state by state, and followed by an application.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScriptedYaml } from '../src/index';

const root = join(import.meta.dir, '..');
const path = join(root, 'examples/checkout.yml');
const text = readFileSync(path, 'utf8');
const docs = readFileSync(join(root, 'docs/formal-specs.md'), 'utf8');
const careless = text.replace('when!: state.status = "pending"', 'when!: state.status != "refunded"');
const scripted = new ScriptedYaml();
const load = (input: string) => scripted.loadTextSync(input, { file: 'checkout.yml' });
const problems = (input: string) => scripted.validateText(input, { file: 'checkout.yml' }).map((problem) => `${problem.key}  ${problem.message}`);

/** The application of docs/formal-specs.md. `careful` is the check a developer forgot. */
class Payment {
  status = 'pending';
  settlements: number[] = [];

  constructor(private readonly careful = true) {}

  settle(): void {
    if (this.careful && this.status !== 'pending') throw new Error('Already settled');
    this.settlements.push(100);
    this.status = 'paid';
  }

  refund(): void {
    if (this.status !== 'paid') throw new Error('Not paid');
    this.status = 'refunded';
  }
}

describe('a formal spec', () => {
  test('the example has no problems, and its keywords are not data', () => {
    expect(problems(text)).toEqual([]);
    expect(load(text).resolve()).toEqual({});
  });

  test('can and next follow the actions; set reads the state before the action', () => {
    const model = load(text).model();
    expect(model.start).toEqual({ status: 'pending', settlements: 0 });
    expect([model.actions, model.invariants]).toEqual([['settle', 'refund'], ['settled_once', 'refund_needs_payment']]);
    expect(model.can(model.start, 'refund')).toBe(false);
    expect(model.next(model.start, 'settle')).toEqual({ status: 'paid', settlements: 1 });
    expect(() => model.next(model.start, 'refund')).toThrow('Cannot refund in');
    expect(() => model.can(model.start, 'ship')).toThrow('there is no "ship" under $actions');

    const swap = load('$state:\n  a: { default: 1 }\n  b: { default: 2 }\n$actions:\n  swap:\n    set:\n      a!: state.b\n      b!: state.a\n').model();
    expect(swap.next(swap.start, 'swap')).toEqual({ a: 2, b: 1 });
    expect(swap.explore().states).toBe(2);
  });

  test('broken takes the state of an application, whole and with no other field', () => {
    const model = load(text).model();
    expect(model.broken({ status: 'paid', settlements: 1 })).toEqual([]);
    expect(model.broken({ status: 'paid', settlements: 2 })).toEqual(['settled_once']);
    expect(() => model.broken({ status: 'paid' })).toThrow('the state has no "settlements"');
    expect(() => model.broken({ status: 'paid', settlements: 1, total: 5 })).toThrow('"total" is not a field of $state');
    expect(() => model.broken({ status: 'lost', settlements: 1 })).toThrow('field "status" is one of');
  });

  test('exploring reaches every state, and gives a path to every action in each', () => {
    const found = load(text).model().explore();
    expect(found).toMatchObject({ states: 3, counterexamples: [], errors: [], never: [], complete: true });
    expect(found.paths).toHaveLength(6);
  });

  test('a broken invariant is shown by its shortest path; the others are still checked', () => {
    const [once, refund, actions] = load(careless).test();
    expect(once!.failures).toEqual(['does not hold: state.settlements <= 1', 'shortest way there: settle -> settle', 'state: {"status":"paid","settlements":2}']);
    expect([refund!.passed, actions!.passed]).toEqual([true, true]);
  });

  test('a walk that stops at the limit passes nothing', () => {
    const endless = load('$state:\n  n: { type: integer, default: 0 }\n$actions:\n  add:\n    set:\n      n!: state.n + 1\n$invariants:\n  positive:\n    holds!: state.n >= 0\n');
    expect(endless.model().explore({ limit: 5 })).toMatchObject({ states: 5, complete: false, never: [] });
    expect(endless.test().map((result) => result.passed)).toEqual([false, false]);
  }, 30_000);

  test('an action that leads out of $state, and one that never happens, fail', () => {
    const over = load('$state:\n  n: { type: integer, default: 0, max: 1 }\n$actions:\n  add:\n    set:\n      n!: state.n + 1\n').test();
    expect(over[0]!.failures.join('\n')).toContain('field "n" is at most 1; it is 2');
    expect(over[0]!.failures.join('\n')).toContain('shortest way there: add -> add');
    const half = load('$state:\n  n: { type: integer, default: 1 }\n$actions:\n  halve:\n    set:\n      n!: state.n / 2\n').test();
    expect(half[0]!.failures.join('\n')).toContain('must be an integer');
    const never = load(text.replace('when!: state.status = "paid"', 'when!: state.settlements = 2')).test();
    expect(never.at(-1)!.failures).toEqual(['no reachable state allows "refund"']);
  });

  test('a guard or an invariant that is neither true nor false is a mistake, not a no', () => {
    const guard = load(text.replace('when!: state.status = "paid"', 'when!: null')).test();
    expect(guard.at(-1)!.failures.join('\n')).toContain('must be true or false; it is null');
    const rule = load(text.replace('holds!: state.settlements <= 1', 'holds!: state.settlements')).test();
    expect(rule[0]!.failures.join('\n')).toContain('must be true or false; it is 0');
  });

  test('actions read vars, keys and functions of the file', () => {
    const model = load('$vars:\n  limit: { default: 2 }\n$functions:\n  below(n)!: n < top\n$state:\n  tries: { default: 0 }\n$actions:\n  fail:\n    when!: below(state.tries)\n    set:\n      tries!: state.tries + 1\ntop!: vars.limit\n');
    expect(model.model().explore().states).toBe(3);
    expect(model.model({ vars: { limit: 4 } }).explore().states).toBe(5);
  });

  test('other keys read the state: the one given to resolve, or the defaults', () => {
    const document = load(`${text}\nlabel!: '"Payment " + state.status'\n`);
    expect(document.resolve()).toEqual({ label: 'Payment pending' });
    expect(document.resolve({ state: { status: 'paid', settlements: 1 } })).toEqual({ label: 'Payment paid' });
  });

  test('a patch adds actions and invariants to its base', () => {
    const document = scripted.loadTextSync('$actions:\n  dispute:\n    when!: state.status = "paid"\n    set:\n      status: refunded\n', { file: 'patch.yml', base: text });
    expect(document.model().actions).toEqual(['settle', 'refund', 'dispute']);
    expect(document.test().every((result) => result.passed)).toBe(true);
  });

  test('a file without $state has no model, and a key named state is as before', () => {
    expect(() => load('a: 1').model()).toThrow('has no $state');
    expect(load('state: open\nshown!: state').resolve()).toEqual({ state: 'open', shown: 'open' });
  });
});

describe('validation of a formal spec', () => {
  const wrong: [string, string, string][] = [
    ['an unknown state in set', text.replace('status: paid', 'status: payed'), '$actions.settle.set.status  field "status" is one of'],
    ['a field $state does not have', text.replace('settlements!:', 'setlements!:'), '"setlements" is not a field of $state; did you mean "settlements"?'],
    ['a formula that reads an unknown field', text.replace('state.settlements <= 1', 'state.settled <= 1'), 'there is no "settled" in $state'],
    ['a misspelt when', text.replace('    when!: state.status = "paid"', '    wen!: state.status = "paid"'), 'unknown key "wen!"'],
    ['when without its mark', text.replace('when!: state.status = "paid"', 'when: paid'), 'write "when!"'],
    ['an invariant without holds!', text.replace('holds!: state.settlements <= 1', 'about: none'), 'needs holds!'],
    ['a default out of range', text.replace('default: 0', 'default: 9'), 'is at most 3; it is 9'],
    ['a field without a default', text.replace('default: pending, ', ''), 'needs a default'],
    ['an unknown type', text.replace('type: integer', 'type: int'), 'unknown type "int"'],
    ['actions without a state', '$actions:\n  go:\n    set:\n      a: 1\n', '$actions needs $state'],
    ['a key named state beside $state', `${text}\nstate: open\n`, 'the key "state" has the name'],
  ];
  for (const [about, input, message] of wrong) test(about, () => expect(problems(input).join('\n')).toContain(message));
});

describe('integer, min and max in $vars', () => {
  test('are checked by resolve, and give a property its values', () => {
    const file = (settings: string) => load(`$vars:\n  n: { type: integer, ${settings} }\ntwice!: vars.n * 2\n$tests:\n  - { about: Never six, for: all, holds!: twice != 6 }\n`);
    expect(() => file('default: 1').resolve({ vars: { n: 1.5 } })).toThrow('variable "n" must be an integer');
    expect(() => file('default: 1, min: 1').resolve({ vars: { n: 0 } })).toThrow('variable "n" is at least 1; it is 0');
    expect(file('default: 1, min: 1, max: 2').test()[0]).toMatchObject({ passed: true, cases: 2 });
    expect(file('default: 1, min: 1, max: 4').test()[0]).toMatchObject({ passed: false, cases: 4 });
    expect(file('default: 1').test()[0]).toMatchObject({ cases: 2 });
  });
});

describe('docs/formal-specs.md', () => {
  const run = (input: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'sy-model-'));
    writeFileSync(join(dir, 'checkout.yml'), input);
    const result = Bun.spawnSync(['bun', join(root, 'src/cli.ts'), 'test', 'checkout.yml'], { cwd: dir, stdout: 'pipe', stderr: 'pipe' });
    rmSync(dir, { recursive: true, force: true });
    return { code: result.exitCode, out: result.stdout.toString() };
  };

  test('shows the example as it is, and what the command prints for it and for the careless guard', () => {
    expect(docs).toContain(`\`\`\`yaml\n${text}\`\`\``);
    for (const [input, code] of [[text, 0], [careless, 1]] as const) {
      const result = run(input);
      expect(result.code).toBe(code);
      expect(docs).toContain(`$ scripted-yaml test checkout.yml\n${result.out}\`\`\``);
    }
  });

  test('the skill shows the same example', () => {
    const skill = readFileSync(join(root, 'skills/scripted-yaml/formal-specs.md'), 'utf8');
    expect(skill).toContain(`\`\`\`yaml\n${text}\`\`\``);
    expect(readFileSync(join(root, 'skills/scripted-yaml/SKILL.md'), 'utf8')).toContain('read `formal-specs.md` beside it');
  });

  test('an application follows the spec on every path, and a careless one does not', () => {
    const model = load(text).model();
    const follow = (payment: Payment, actions: string[]) => {
      let state = model.start;
      for (const action of actions as ('settle' | 'refund')[]) {
        if (model.can(state, action)) {
          payment[action]();
          state = model.next(state, action);
        } else expect(() => payment[action]()).toThrow();
        expect({ status: payment.status, settlements: payment.settlements.length }).toEqual(state as never);
      }
    };
    for (const path of model.explore().paths) follow(new Payment(), path);
    expect(() => follow(new Payment(false), ['settle', 'settle'])).toThrow();
  });
});
