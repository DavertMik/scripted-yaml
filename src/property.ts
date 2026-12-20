import { evaluate } from 'feelin';
import { stringify } from 'yaml';
import { LazyFormula } from './lazy-formula.js';
import { ScriptedYamlError } from './problem.js';
import type { Resolution } from './resolution.js';
import type { Variables } from './variables.js';

/** One test of `$tests` as written: values in, and expected values or a formula that must hold. */
export interface TestSpec {
  about?: string;
  vars?: Record<string, unknown>;
  expect?: Record<string, unknown>;
  /** A formula that must be true. */
  'holds!'?: string;
  /** The variables to try every value of: `all` (those the checked keys read), names, or names with their values. */
  for?: 'all' | string[] | Record<string, unknown[]>;
}

/** What one test found: the failures of its first failing case, and how many cases it tried. */
export interface Outcome {
  failures: string[];
  cases: number;
}

/**
 * A test of `$tests` over many inputs. With `for`, it tries every combination of the values of the
 * variables it names, fewest changes from the defaults first, and stops at the first that fails:
 * that case is as small as any failing one, and is shown as a test line to paste.
 */
export class Property {
  /** More cases than this is a mistake in `for`, not a test. */
  static readonly limit = 10_000;

  constructor(
    private readonly spec: TestSpec,
    private readonly variables: Variables,
    /** A resolution of the file with these vars. */
    private readonly resolve: (vars: Record<string, unknown>) => Resolution,
  ) {}

  run(): Outcome {
    const fixed = this.spec.vars ?? {};
    if (this.spec.for === undefined) return { failures: this.check(fixed, true), cases: 1 };
    const domains = this.domains(fixed);
    if (typeof domains === 'string') return { failures: [domains], cases: 0 };
    let names = Object.keys(domains);
    for (;;) {
      const cases = Property.cases(names.map((name) => domains[name]!));
      if (cases.length > Property.limit) return { failures: [`for: ${cases.length} combinations of ${names.join(', ')}; name fewer variables`], cases: 0 };
      const seen = new Set<string>();
      for (const values of cases) {
        const vars = { ...fixed, ...Object.fromEntries(names.map((name, at) => [name, values[at]])) };
        const failures = this.check(vars, false, seen);
        if (failures.length > 0) return { failures: [...failures, ...this.counterexample(fixed, names, values)], cases: cases.length };
      }
      // `all`: a case may read a variable the defaults did not, such as through an item a list only has then.
      const more = this.spec.for === 'all' ? [...seen].filter((name) => !names.includes(name) && !(name in fixed)) : [];
      const added = this.wider(domains, more);
      if (added.length === 0) return { failures: [], cases: cases.length };
      names = [...names, ...added];
    }
  }

  /** The failures of one case. `whole` computes the whole file first, as a test without `for` does. */
  private check(vars: Record<string, unknown>, whole: boolean, seen?: Set<string>): string[] {
    const failures: string[] = [];
    let resolution: Resolution | undefined;
    try {
      resolution = this.resolve(vars);
      if (whole) resolution.run();
      for (const [path, expected] of Object.entries(this.spec.expect ?? {})) {
        const actual = resolution.probe(path);
        if (!Property.same(actual, expected)) failures.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      }
      const holds = this.spec['holds!'];
      if (holds !== undefined) {
        const value = resolution.probe(String(holds));
        if (value !== true) failures.push(value === false ? `does not hold: ${holds}` : `holds! must be true or false; it is ${JSON.stringify(value)}`);
      }
    } catch (error) {
      if (!(error instanceof ScriptedYamlError)) throw error;
      failures.push(error.message);
    } finally {
      if (resolution && seen) for (const name of resolution.varsRead) seen.add(name);
    }
    return failures;
  }

  /** The values to try, by variable; or why there are none. */
  private domains(fixed: Record<string, unknown>): Record<string, unknown[]> | string {
    const spec = this.spec.for;
    const domains: Record<string, unknown[]> = {};
    if (spec === 'all') {
      const seen = new Set<string>();
      this.check(fixed, false, seen);
      this.wider(domains, [...seen].filter((name) => !(name in fixed)));
      return domains;
    }
    if (Array.isArray(spec)) {
      for (const name of spec) {
        const why = this.domain(name, domains);
        if (why) return why;
      }
      return domains;
    }
    if (spec !== null && typeof spec === 'object') {
      for (const [name, values] of Object.entries(spec)) {
        if (Array.isArray(values)) domains[name] = values;
        else {
          const why = this.domain(name, domains);
          if (why) return why;
        }
      }
      return domains;
    }
    return 'for is all, a list of variable names, or a map of names to the values to try';
  }

  /** Adds the domains of variables found to be read. A variable with no values to try stays at its default. */
  private wider(domains: Record<string, unknown[]>, names: string[]): string[] {
    const added: string[] = [];
    for (const name of names) {
      if (name in domains) continue;
      const domain = this.variables.declared.get(name)?.domain;
      if (domain && domain.length > 1) {
        domains[name] = domain;
        added.push(name);
      }
    }
    return added;
  }

  private domain(name: string, domains: Record<string, unknown[]>): string | undefined {
    const variable = this.variables.declared.get(name);
    if (!variable) return `for: "${name}" is not a variable of $vars`;
    const domain = variable.domain;
    if (!domain) return `for: nothing says which values "${name}" takes; give it values: [...] in $vars, or list them under for`;
    domains[name] = domain;
  }

  /** The failing case as a line of `$tests`, with what the checked keys are in it. */
  private counterexample(fixed: Record<string, unknown>, names: string[], values: unknown[]): string[] {
    const vars: Record<string, unknown> = { ...fixed };
    names.forEach((name, at) => {
      const variable = this.variables.declared.get(name);
      const value = values[at];
      if (variable?.default !== value && !(variable?.default === undefined && (value === '' || value === null))) vars[name] = value;
    });
    const expect: Record<string, unknown> = { ...(this.spec.expect ?? {}) };
    const holds = this.spec['holds!'];
    if (holds !== undefined) {
      const resolution = this.resolve(vars);
      for (const ref of LazyFormula.of(String(holds)).refs) {
        if (ref.head === 'vars' || ref.call || ref.name in expect) continue;
        try {
          expect[ref.name] = resolution.probe(ref.name);
        } catch {
          // A name that is no key of the file, such as a builtin: not shown.
        }
      }
    }
    const line = stringify([{ about: this.spec.about ?? '…', vars, expect }], { collectionStyle: 'flow', lineWidth: 0 }).trim();
    return [`smallest failing case:`, `  - ${line.replace(/^\[\s*|\s*\]$/g, '')}`];
  }

  /** Every combination, in order of how many values differ from the first of their domain. */
  private static cases(domains: unknown[][]): unknown[][] {
    let all: number[][] = [[]];
    for (const domain of domains) all = all.flatMap((prefix) => domain.map((_, at) => [...prefix, at]));
    const changes = (indexes: number[]) => indexes.filter((at) => at > 0).length;
    return all.sort((a, b) => changes(a) - changes(b)).map((indexes) => indexes.map((at, which) => domains[which]![at]));
  }

  /** Equal as FEEL's `=` says: a map in any key order; a number is not its text. */
  static same(actual: unknown, expected: unknown): boolean {
    return evaluate('actual = expected', { actual, expected }).value === true;
  }
}
