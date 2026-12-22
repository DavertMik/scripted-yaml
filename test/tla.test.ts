// A formal spec written as TLA+: model.tla() and scripted-yaml export tla.
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExportFailed, ScriptedYaml } from '../src/index';

const root = join(import.meta.dir, '..');
const example = join(root, 'examples/checkout.yml');
const text = readFileSync(example, 'utf8');
const load = (input: string, file = 'checkout.yml') => new ScriptedYaml().loadTextSync(input, { file });
const state = '$state:\n  n: { type: integer, default: 0 }\n  s: { default: a }\n  b: { default: true }\n';
/** The translation of one formula that is true or false. */
const formula = (source: string, more = '') => load(`${state}${more}$invariants:\n  rule:\n    holds!: ${JSON.stringify(source)}\n`).model().tla().module.match(/\nrule == (.*)\n/)![1];
const failure = (input: string): string => {
  try {
    load(input).model().tla();
  } catch (error) {
    expect(error).toBeInstanceOf(ExportFailed);
    return (error as ExportFailed).message;
  }
  throw new Error('it was exported');
};

describe('model.tla()', () => {
  test('gives a name, a module and a configuration', () => {
    const spec = load(text).model().tla();
    expect(spec.name).toBe('checkout');
    expect(spec.module).toStartWith('---- MODULE checkout ----\n');
    expect(spec.module).toEndWith('\n====\n');
    expect(spec.config).toContain('SPECIFICATION Spec\nINVARIANT TypeOK\nINVARIANT settled_once\nINVARIANT refund_needs_payment\n');
    expect(spec.config).toContain('CHECK_DEADLOCK FALSE');
  });

  test('the module is named by the file, or by name', () => {
    expect(load(text, 'specs/order-states.yml').model().tla().name).toBe('order_states');
    expect(load(text).model().tla({ name: 'Pay' }).module).toStartWith('---- MODULE Pay ----');
    expect(() => load(text).model().tla({ name: 'my-pay' })).toThrow('cannot name a TLA+ module');
  });

  const formulas: [string, string][] = [
    ['state.s != "a" or state.n >= 0', 's /= "a" \\/ n >= 0'],
    ['state.b and (state.n = 1 or state.n = 2)', 'b /\\ (n = 1 \\/ n = 2)'],
    ['not(state.b) = (state.n < 1)', '(~b) = (n < 1)'],
    ['state.n - (1 - 2) * 3 = -1', 'n - (1 - 2) * 3 = -1'],
    ['state.n - (1 + 2) > 0', 'n - (1 + 2) > 0'],
    ['state.n between 0 and 3', '0 <= n /\\ n <= 3'],
    ['state.n in [1..3)', '1 <= n /\\ n < 3'],
    ['state.n between 3 and 0', '0 <= n /\\ n <= 3'],
    ['state.n in [0..state.n + 1]', '(0 <= n /\\ n <= n + 1) \\/ (n + 1 <= n /\\ n <= 0)'],
    ['state.s in ["a", "b"]', 's \\in {"a", "b"}'],
    ['(if state.b then 1 else 2) = state.n', '(IF b THEN 1 ELSE 2) = n'],
  ];
  for (const [source, written] of formulas) test(source, () => expect(formula(source)).toBe(written));

  test('a value that is a condition is kept whole after the prime', () => {
    expect(load(`${state}$actions:\n  go:\n    set:\n      b!: state.b and state.n = 0\n`).model().tla().module).toContain("b' = (b /\\ n = 0)");
  });

  test('vars are written as values; keys and functions as definitions, before what reads them', () => {
    const file = load('$vars:\n  limit: { default: 2 }\n$functions:\n  below(n)!: n < limits.top\n$state:\n  n: { type: integer, default: 0, min: 0 }\n$actions:\n  add:\n    when!: below(state.n)\n    set:\n      n!: state.n + 1\nlimits:\n  top!: vars.limit\n');
    const { module } = file.model({ vars: { limit: 5 } }).tla();
    expect(module).toContain('limits_top == 5\n\nbelow(n_2) == n_2 < limits_top\n');
    expect(module).toContain("add == /\\ below(n)\n       /\\ n' = n + 1\n");
    expect(module).toContain('TypeOK == /\\ n \\in Int\n          /\\ n >= 0\n');
  });

  test('a name TLA+ has, and one used twice, get a number', () => {
    const { module, config } = load(`${state}$actions:\n  Next: {}\n$invariants:\n  n:\n    holds!: state.n = 0\n`).model().tla();
    expect(module).toContain('Next_2 == UNCHANGED <<n, s, b>>\n\nNext == Next_2\n');
    expect(module).toContain('n_2 == n = 0');
    expect(config).toContain('INVARIANT n_2');
  });

  const refused: [string, string, string][] = [
    ['a decimal', '$state:\n  n: { default: 0.5 }\n', '0.5 is not a whole number'],
    ['a division', `${state}$actions:\n  go:\n    set:\n      n!: state.n / 2\n`, 'divides'],
    ['null', `${state}$invariants:\n  r:\n    holds!: state.s != null\n`, 'null has no equal in TLA+'],
    ['a list', '$state:\n  l: { default: [] }\n', 'a list or a map'],
    ['a built-in function', `${state}$invariants:\n  r:\n    holds!: lowercase(state.s) = "a"\n`, 'the function "lowercase" is built into FEEL'],
    ['text with {{ }}', `${state}$actions:\n  go:\n    set:\n      s: "{{ state.s }}!"\n`, 'text with {{ }}'],
    ['two kinds compared', `${state}$invariants:\n  r:\n    holds!: state.s = 1\n`, 'compares a text with a number'],
    ['a field that changes its kind', `${state}$actions:\n  go:\n    set:\n      s: 1\n`, 'starts as a text and is set to a number'],
  ];
  for (const [about, input, message] of refused) test(`refuses ${about}`, () => expect(failure(input)).toContain(message));

  test('one export names every problem, with its line', () => {
    expect(failure('$state:\n  n: { default: 0.5 }\n  l: { default: [] }\n').split('\n').map((line) => line.split('  ')[0])).toEqual(['checkout.yml:2', 'checkout.yml:3']);
  });
});

describe('scripted-yaml export tla', () => {
  const run = (...args: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'sy-tla-'));
    const result = Bun.spawnSync(['bun', join(root, 'src/cli.ts'), 'export', ...args], { cwd: dir });
    const read = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined);
    return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString(), read };
  };

  test('prints the module, then the configuration, as the guide shows', () => {
    const { code, out } = run('tla', example);
    const spec = load(text).model().tla();
    expect(code).toBe(0);
    expect(out).toStartWith(spec.module);
    expect(out).toContain(spec.config);
    expect(readFileSync(join(root, 'docs/formal-specs.md'), 'utf8')).toContain(`$ scripted-yaml export tla checkout.yml\n${out}\`\`\``);
  });

  test('--out writes both files, the module named by the file', () => {
    const { code, out, read } = run('tla', example, '--out', 'Pay.tla');
    expect([code, out]).toEqual([0, 'wrote    Pay.tla\nwrote    Pay.cfg\n']);
    expect(read('Pay.tla')).toStartWith('---- MODULE Pay ----');
    expect(read('Pay.cfg')).toContain('SPECIFICATION Spec');
  });

  test('--out into a folder that does not exist yet creates it', () => {
    const { code, read } = run('tla', example, '--out', 'specs/checkout.tla');
    expect(code).toBe(0);
    expect(read('specs/checkout.tla')).toStartWith('---- MODULE checkout ----');
    expect(read('specs/checkout.cfg')).toContain('SPECIFICATION Spec');
  });

  test('a wrong format or --out is a usage error; a file without $state fails', () => {
    expect(run('quint', example).err).toContain('does not know the format "quint"');
    expect([run(), run('tla'), run('tla', example, '--out', 'my-pay.tla'), run('tla', example, '--out', 'pay.txt')].map((result) => result.code)).toEqual([2, 2, 2, 2]);
    const plain = run('tla', join(root, 'examples/menu.yml'), '--out', 'x.tla');
    expect([plain.code, plain.read('x.tla')]).toEqual([1, undefined]);
    expect(plain.err).toContain('has no $state');
  });
});
