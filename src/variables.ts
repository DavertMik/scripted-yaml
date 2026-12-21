import { MapNode, type Node } from './node.js';
import type { Located, Problems } from './problem.js';

/** One variable a file declares under `$vars`. */
export class Variable {
  readonly optional: boolean;
  readonly secret: boolean;
  readonly host: boolean;
  readonly type: string | undefined;
  readonly about: string | undefined;
  readonly default: unknown;
  /** The values it may take, when `values` lists them. A property of `$tests` tries each. */
  readonly values: unknown[] | undefined;
  /** The least and the greatest number it may be. */
  readonly min: number | undefined;
  readonly max: number | undefined;

  constructor(
    readonly name: string,
    settings: Record<string, unknown>,
    /** What a problem calls it: a variable of `$vars`, or a field of `$state`. */
    private readonly noun = 'variable',
  ) {
    this.optional = settings.optional === true;
    this.secret = settings.secret === true;
    this.host = settings.host === true;
    this.type = typeof settings.type === 'string' ? settings.type : undefined;
    this.about = typeof settings.about === 'string' ? settings.about : undefined;
    this.default = settings.default;
    this.values = Array.isArray(settings.values) ? settings.values : undefined;
    this.min = typeof settings.min === 'number' ? settings.min : undefined;
    this.max = typeof settings.max === 'number' ? settings.max : undefined;
  }

  /**
   * The values a property of `$tests` tries, the default first: `values` when listed, true and false
   * for a boolean, empty and one word for text, 0 and 1 for a number, or its `min` to `max`. Undefined when nothing tells.
   */
  get domain(): unknown[] | undefined {
    const first = this.default === undefined ? [] : [this.default];
    const kind = this.type ?? (this.default === undefined ? undefined : typeof this.default === 'string' ? 'text' : typeof this.default);
    let more: unknown[] | undefined;
    if (this.values) more = this.values;
    else if (kind === 'boolean') more = [false, true];
    else if (kind === 'text') more = ['', this.name];
    else if (kind === 'number' || kind === 'integer') more = this.numbers(kind);
    if (!more) return undefined;
    const domain: unknown[] = [];
    for (const value of [...first, ...more]) if (!domain.some((known) => known === value || (known === '' && value === null) || (known === null && value === ''))) domain.push(value);
    return domain;
  }

  /** 0 and 1, or what `min` and `max` allow: each integer of a short range, else the ends of it. */
  private numbers(kind: string): number[] {
    const low = this.min ?? Math.min(0, (this.max ?? 1) - 1);
    const high = this.max ?? Math.max(1, low + 1);
    if (this.min === undefined && this.max === undefined) return [0, 1];
    if (kind === 'integer' && high - low <= 100) return Array.from({ length: high - low + 1 }, (_, at) => low + at);
    return [low, high];
  }

  /** The application must pass it: it has no default and is not optional. */
  get required(): boolean {
    return !this.optional && this.default === undefined;
  }

  /** Why a value does not fit the declared type; undefined when it fits or the type is not one we know. */
  mismatch(value: unknown): string | undefined {
    const fits: Record<string, boolean> = {
      text: typeof value === 'string',
      number: typeof value === 'number',
      integer: Number.isInteger(value),
      boolean: typeof value === 'boolean',
      list: Array.isArray(value),
    };
    if (value === null) return undefined;
    if (this.values && !this.values.includes(value)) return `${this.noun} "${this.name}" is one of ${this.values.map((known) => JSON.stringify(known)).join(', ')}; it is ${JSON.stringify(value)}`;
    if (this.type !== undefined && fits[this.type] === false) return `${this.noun} "${this.name}" must be ${this.type === 'integer' ? 'an' : 'a'} ${this.type}; ${this.noun}s are not converted`;
    if (typeof value !== 'number') return undefined;
    if (this.min !== undefined && value < this.min) return `${this.noun} "${this.name}" is at least ${this.min}; it is ${value}`;
    if (this.max !== undefined && value > this.max) return `${this.noun} "${this.name}" is at most ${this.max}; it is ${value}`;
    return undefined;
  }
}

/** The inputs of a file: what `$vars` declares, and the names a DSL makes known. */
export class Variables {
  readonly declared = new Map<string, Variable>();
  private readonly patterns: RegExp[] = [];
  private readonly known = new Set<string>();

  constructor(
    private readonly keyword = '$vars',
    private readonly noun = 'variable',
  ) {}

  /** Reads a `$vars` map. With `forChecking`, the names only become known: a DSL gives no value and asks for none. */
  add(node: Node | undefined, problems: Problems, forChecking = false): this {
    if (!node) return this;
    if (!(node instanceof MapNode)) {
      problems.error(node, `${this.keyword} must be a map of ${this.noun} names`);
      return this;
    }
    for (const entry of node.entries) {
      const name = entry.key.raw;
      if (name.length > 2 && name.startsWith('/') && name.endsWith('/')) this.pattern(name.slice(1, -1), entry, problems);
      else if (forChecking) this.known.add(name);
      else this.declare(name, entry.value, problems);
    }
    return this;
  }

  /** True when `vars.NAME` is no typo: declared, matched by a pattern, or known from a DSL. */
  knows(name: string): boolean {
    return this.declared.has(name) || this.known.has(name) || this.patterns.some((pattern) => pattern.test(name));
  }

  /** The values formulas see: defaults filled in, empty text turned into null. */
  values(input: Record<string, unknown>): { values: Record<string, unknown>; missing: string[]; mismatches: string[] } {
    const values: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(input)) values[name] = value === '' || value === undefined ? null : value;
    const missing: string[] = [];
    const mismatches: string[] = [];
    for (const variable of this.declared.values()) {
      values[variable.name] ??= variable.default ?? null;
      if (values[variable.name] === null && variable.required) missing.push(variable.name);
      const mismatch = variable.mismatch(values[variable.name]);
      if (mismatch) mismatches.push(mismatch);
    }
    return { values, missing, mismatches };
  }

  private declare(name: string, node: Node, problems: Problems): void {
    const settings = node.toData();
    if (settings !== null && !(node instanceof MapNode)) {
      problems.error(node, `${this.noun} "${name}" is declared with a map: { default: …, optional: true }`);
      return;
    }
    this.declared.set(name, new Variable(name, (settings ?? {}) as Record<string, unknown>, this.noun));
  }

  private pattern(body: string, at: Located, problems: Problems): void {
    try {
      this.patterns.push(new RegExp(`^(?:${body})$`));
    } catch (error) {
      problems.error(at, `not a regular expression: ${(error as Error).message}`);
    }
  }
}
