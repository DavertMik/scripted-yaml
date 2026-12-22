import { evaluate, parseExpression } from 'feelin';
import { Text } from './expression.js';
import { FeelNode, Ref } from './lazy-formula.js';
import { type Entry, ListNode, MapNode, type Node, ScalarNode } from './node.js';
import { ExportFailed, type Located, Problems, ScriptedYamlError } from './problem.js';
import { Scope } from './scope.js';
import type { Source } from './source.js';
import type { Variable } from './variables.js';

type SyntaxNode = ReturnType<typeof parseExpression>['topNode'];
type Kind = 'number' | 'text' | 'boolean';

/** A model as a TLA+ specification: the module, and the configuration its model checker TLC reads beside it. */
export class TlaSpec {
  constructor(
    /** The name of the module. TLA+ wants the file to be named by it: NAME.tla, with NAME.cfg beside it. */
    readonly name: string,
    /** The text of NAME.tla. */
    readonly module: string,
    /** The text of NAME.cfg. */
    readonly config: string,
  ) {}

  /** Whether TLA+ takes a text as the name of a module. */
  static isName(name: string): boolean {
    return /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !/^[WS]F_/.test(name) && !Names.reserved.has(name);
  }
}

/** The names of one module. TLA+ takes letters, digits and underscores, and no name twice, not even as a parameter. */
class Names {
  static readonly reserved = new Set(
    (
      'ACTION ASSUME ASSUMPTION AXIOM BOOLEAN BY CASE CHOOSE CONSTANT CONSTANTS COROLLARY DEF DEFINE DEFS DOMAIN ELSE ENABLED EXCEPT EXTENDS FALSE HAVE HIDE IF IN INSTANCE ' +
      'LAMBDA LEMMA LET LOCAL MODULE NEW OBVIOUS OMITTED ONLY OTHER PICK PROOF PROPOSITION PROVE QED RECURSIVE STATE STRING SUBSET SUFFICES TAKE TEMPORAL THEN THEOREM TRUE ' +
      'UNCHANGED UNION USE VARIABLE VARIABLES WITH WITNESS Int Nat Integers Naturals Init Next Spec TypeOK vars ' +
      'ACTION_CONSTRAINT ACTION_CONSTRAINTS ALIAS CHECK_DEADLOCK CONSTRAINT CONSTRAINTS INIT INVARIANT INVARIANTS NEXT POSTCONDITION PROPERTIES PROPERTY SPECIFICATION SYMMETRY VIEW'
    ).split(' '),
  );
  private readonly taken = new Set<string>();
  private readonly parameters = new Set<string>();

  /** A name for a definition or a variable: as in the file, unless TLA+ or another one has it. */
  global(name: string): string {
    const free = this.free(name, (candidate) => this.taken.has(candidate) || this.parameters.has(candidate));
    this.taken.add(free);
    return free;
  }

  /** A name for a parameter: two functions may share it, a definition may not have it. */
  parameter(name: string): string {
    const free = this.free(name, (candidate) => this.taken.has(candidate));
    this.parameters.add(free);
    return free;
  }

  static clean(name: string): string {
    const text = name.replace(/[^A-Za-z0-9_]/g, '_');
    return /^[A-Za-z]/.test(text) && !/^[WS]F_/.test(text) ? text : `n_${text}`;
  }

  private free(name: string, taken: (candidate: string) => boolean): string {
    const clean = Names.clean(name);
    for (let count = 1; ; count++) {
      const candidate = count === 1 ? clean : `${clean}_${count}`;
      if (!Names.reserved.has(candidate) && !taken(candidate)) return candidate;
    }
  }
}

/** How tightly the outermost operator of a TLA+ text binds. */
const Level = { if: 0, logic: 3, not: 4, compare: 5, negative: 9, add: 10, subtract: 11, multiply: 13, atom: 20 } as const;

/** A formula in TLA+. */
class Term {
  constructor(
    readonly text: string,
    readonly kind: Kind,
    readonly level: number = Level.atom,
    /** The operator, where a chain of the same one needs no brackets. */
    private readonly operator?: string,
  ) {}

  /** The text as a part of a formula around it, in brackets where TLA+ needs them. */
  in(level: number, operator?: string): string {
    return this.level > level || (operator !== undefined && this.operator === operator) ? this.text : `(${this.text})`;
  }
}

/** Something TLA+ or TLC has no equal for. */
class Unsupported extends Error {
  constructor(
    message: string,
    readonly at: Located,
  ) {
    super(message);
  }
}

/** Where a formula is written, and what the parameters around it stand for. */
interface Place {
  reader: Node;
  source: string;
  parameters: Map<string, Term>;
}

/**
 * Writes a model as TLA+. A formula is translated from its syntax tree, with the kind of every value known,
 * so the module means what the file means. What cannot be translated is a problem, never left out.
 */
export class TlaWriter {
  private readonly problems = new Problems();
  private readonly names = new Names();
  private readonly scope: Scope;
  private readonly fields = new Map<string, Term>();
  /** Keys and functions the formulas read, as definitions, each after those it reads. */
  private readonly definitions: string[] = [];
  private readonly keys = new Map<Entry, Term>();
  private readonly functions = new Map<Entry, string>();
  private readonly calls = new Map<string, Kind>();
  private readonly open = new Set<Entry>();

  constructor(
    private readonly source: Source,
    /** The value of a path into the variables, such as `vars.limit`. */
    private readonly variable: (path: string) => unknown,
  ) {
    this.scope = new Scope(source);
  }

  write(given?: string): TlaSpec {
    const file = this.source.file.replace(/^.*[\\/]/, '');
    if (given !== undefined && !TlaSpec.isName(given)) throw new Error(`"${given}" cannot name a TLA+ module: use letters, digits and _, starting with a letter`);
    const name = given ?? this.moduleName(file);
    this.names.global(name);
    const state = this.source.root.get('$state')!;
    const declared = [...this.source.state.declared.values()];
    if (declared.length === 0) this.problems.error(state, 'a TLA+ module needs at least one field in $state');
    const types: string[] = [];
    const starts: string[] = [];
    for (const field of declared) {
      const at = (state.value as MapNode).get(field.name)!;
      this.attempt(at, () => {
        const start = this.literal(field.default, at);
        const variable = new Term(this.names.global(field.name), start.kind);
        this.fields.set(field.name, variable);
        types.push(...this.type(field, variable, at));
        starts.push(`${variable.text} = ${start.in(Level.compare)}`);
      });
    }
    // Every name of the file is taken before a formula is read, so that no parameter gets one.
    const named = (keyword: string) => this.entries(keyword).map((entry) => ({ entry, name: this.names.global(entry.name) }));
    const [actions, invariants] = [named('$actions'), named('$invariants')];
    const steps = actions.map(({ entry, name }) => this.definition(entry, name, 'about', () => this.action(entry)));
    const rules = invariants.map(({ entry, name }) => this.definition(entry, name, 'rule', () => [this.condition((entry.value as MapNode).get('holds')!).text]));
    if (this.problems.failed) {
      this.problems.sort();
      throw new ExportFailed(this.problems.list);
    }
    const variables = [...this.fields.values()].map((field) => field.text);
    const next = actions.length > 0 ? actions.map((action) => action.name) : ['UNCHANGED vars'];
    const module = [
      `---- MODULE ${name} ----`,
      `\\* Written by scripted-yaml from ${TlaWriter.line(file)}. Change that file, not this one.`,
      'EXTENDS Integers',
      `VARIABLES ${variables.join(', ')}`,
      `vars == <<${variables.join(', ')}>>`,
      '',
      ...this.definitions.flatMap((definition) => [definition, '']),
      this.block('TypeOK', types),
      '',
      this.block('Init', starts),
      '',
      ...steps.flatMap((step) => [step, '']),
      `Next == ${next.join(' \\/ ')}`,
      'Spec == Init /\\ [][Next]_vars',
      '',
      ...rules.flatMap((rule) => [rule, '']),
      '====',
      '',
    ].join('\n');
    const config = ['SPECIFICATION Spec', 'INVARIANT TypeOK', ...invariants.map((invariant) => `INVARIANT ${invariant.name}`), '\\* A state with no next action, such as the last one, is not a mistake.', 'CHECK_DEADLOCK FALSE', ''].join('\n');
    return new TlaSpec(name, module, config);
  }

  private moduleName(file: string): string {
    const clean = Names.clean(file.replace(/\.[^.]*$/, ''));
    return TlaSpec.isName(clean) ? clean : `${clean}_spec`;
  }

  private entries(keyword: string): Entry[] {
    const node = this.source.root.get(keyword)?.value;
    return node instanceof MapNode ? node.entries : [];
  }

  // ── parts of the module ──

  /** An action or an invariant, under a comment with its words in the file. */
  private definition(entry: Entry, name: string, words: string, body: () => string[]): string {
    const comment = (entry.value as MapNode).scalar(words);
    const lines = this.attempt(entry, body) ?? [];
    return `${comment === undefined || comment === null ? '' : `\\* ${TlaWriter.line(String(comment))}\n`}${this.block(name, lines)}`;
  }

  /** `name == a`, or its lines as a list of conditions that all hold. */
  private block(name: string, lines: string[]): string {
    if (lines.length < 2) return `${name} == ${lines[0] ?? 'TRUE'}`;
    const start = `${name} == `;
    return start + lines.map((line) => `/\\ ${line}`).join(`\n${' '.repeat(start.length)}`);
  }

  private static line(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }

  private action(entry: Entry): string[] {
    const map = entry.value as MapNode;
    const lines: string[] = [];
    const when = map.get('when');
    if (when) lines.push(this.condition(when).text);
    const set = map.get('set')?.value;
    const changes = set instanceof MapNode ? set.entries : [];
    for (const change of changes) {
      this.attempt(change, () => {
        const field = this.fields.get(change.name);
        if (!field) return; // Its own problem is already there.
        const value = this.value(change);
        if (value.kind !== field.kind) throw new Unsupported(`"${change.name}" starts as a ${field.kind} and is set to a ${value.kind}; in TLA+ a field keeps its kind`, change);
        lines.push(`${field.text}' = ${value.in(Level.compare)}`);
      });
    }
    const kept = [...this.fields].filter(([name]) => !changes.some((change) => change.name === name)).map(([, field]) => field.text);
    if (kept.length > 0) lines.push(`UNCHANGED ${kept.length === 1 ? kept[0] : `<<${kept.join(', ')}>>`}`);
    return lines;
  }

  /** What `$state` allows a field to be. */
  private type(field: Variable, variable: Term, at: Entry): string[] {
    const sets: Record<Kind, string> = { number: 'Int', text: 'STRING', boolean: 'BOOLEAN' };
    const name = variable.text;
    const low = field.min === undefined ? undefined : this.literal(Math.ceil(field.min), at).text;
    const high = field.max === undefined ? undefined : this.literal(Math.floor(field.max), at).text;
    if (field.values) {
      const values = field.values.map((value) => this.literal(value, at));
      if (values.some((value) => value.kind !== variable.kind)) throw new Unsupported('its values and its default are of different kinds; TLC cannot compare them', at);
      const bounds = variable.kind !== 'number' ? [] : [...(low === undefined ? [] : [`${name} >= ${low}`]), ...(high === undefined ? [] : [`${name} <= ${high}`])];
      return [`${name} \\in {${values.map((value) => value.text).join(', ')}}`, ...bounds];
    }
    if (variable.kind !== 'number') return [`${name} \\in ${sets[variable.kind]}`];
    if (low !== undefined && high !== undefined) return [`${name} \\in ${low}..${high}`];
    return [`${name} \\in Int`, ...(low === undefined ? [] : [`${name} >= ${low}`]), ...(high === undefined ? [] : [`${name} <= ${high}`])];
  }

  /** Runs one part, and keeps its problem, so that one export shows all of them. */
  private attempt<T>(at: Located, part: () => T): T | undefined {
    try {
      return part();
    } catch (error) {
      if (error instanceof Unsupported) {
        const known = this.problems.list.some((problem) => problem.line === error.at.line && problem.key === error.at.path() && problem.message === error.message);
        if (!known) this.problems.error(error.at, error.message);
      } else if (error instanceof ScriptedYamlError) {
        this.problems.error(at, error.message);
      } else throw error;
      return undefined;
    }
  }

  // ── values ──

  private literal(value: unknown, at: Located): Term {
    if (typeof value === 'boolean') return new Term(value ? 'TRUE' : 'FALSE', 'boolean');
    if (typeof value === 'number') {
      if (!Number.isInteger(value)) throw new Unsupported(`${value} is not a whole number, and TLC has no others; count in a smaller unit, such as cents`, at);
      if (Math.abs(value) > 2 ** 31 - 1) throw new Unsupported(`${value} is too large for TLC: at most 2147483647`, at);
      return new Term(String(value), 'number', value < 0 ? Level.negative : Level.atom);
    }
    if (typeof value === 'string') {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters TLA+ text cannot hold
      if (/[^\x20-\x7e\n\t]/.test(value)) throw new Unsupported(`the text ${JSON.stringify(value)} has characters TLA+ text cannot be relied on to hold; use plain ASCII`, at);
      return new Term(JSON.stringify(value), 'text');
    }
    if (value === null || value === undefined) throw new Unsupported('null has no equal in TLA+; use a value of its own, such as "none"', at);
    throw new Unsupported('a list or a map cannot be exported to TLA+ yet', at);
  }

  /** The value of a key: a formula, or plain data. */
  private value(entry: Entry): Term {
    const node = entry.value;
    if (entry.key.kind === 'marked') throw new Unsupported(`the value of the marker "${entry.key.marker}" comes from the application, so TLA+ cannot have it`, entry);
    if (node.expression instanceof Text) throw new Unsupported('text with {{ }} cannot be exported to TLA+', entry);
    if (node.expression) return this.formula(node, node.expression.source, new Map());
    return this.literal(node instanceof ScalarNode ? node.value : node.toData(), entry);
  }

  private condition(entry: Entry): Term {
    const term = this.value(entry);
    if (term.kind !== 'boolean') throw new Unsupported(`must be true or false; it is a ${term.kind}`, entry);
    return term;
  }

  // ── formulas ──

  private formula(reader: Node, source: string, parameters: Map<string, Term>): Term {
    return this.term(parseExpression(source, {}, undefined).topNode, { reader, source, parameters });
  }

  private term(node: SyntaxNode, place: Place): Term {
    const parts = TlaWriter.children(node);
    const text = place.source.slice(node.from, node.to);
    switch (node.name) {
      case 'Expression':
      case FeelNode.ParenthesizedExpression:
        return this.term(parts.find((part) => part.name !== '(' && part.name !== ')')!, place);
      case FeelNode.NumericLiteral:
      case FeelNode.StringLiteral:
      case FeelNode.BooleanLiteral:
        return this.literal(evaluate(text, {}).value, this.at(place));
      case 'null':
        return this.literal(null, this.at(place));
      case FeelNode.VariableName:
      case FeelNode.PathExpression:
        return this.name(node, place);
      case FeelNode.Conjunction:
        return this.logic('/\\', parts, place);
      case FeelNode.Disjunction:
        return this.logic('\\/', parts, place);
      case FeelNode.Comparison:
        return this.comparison(parts, place, text);
      case FeelNode.ArithmeticExpression:
        return this.arithmetic(parts, place, text);
      case FeelNode.IfExpression:
        return this.choice(parts, place, text);
      case FeelNode.FunctionInvocation:
        return this.call(parts, place, text);
      default:
        throw this.unsupported(text, place);
    }
  }

  private logic(operator: string, parts: SyntaxNode[], place: Place): Term {
    const [left, right] = [this.expect('boolean', parts[0]!, place), this.expect('boolean', parts[2]!, place)];
    return new Term(`${left.in(Level.logic, operator)} ${operator} ${right.in(Level.logic, operator)}`, 'boolean', Level.logic, operator);
  }

  private comparison(parts: SyntaxNode[], place: Place, text: string): Term {
    const operator = place.source.slice(parts[1]!.from, parts[1]!.to);
    if (operator === 'in') return this.membership(this.term(parts[0]!, place), parts.slice(2), place, text);
    if (operator === 'between') {
      const [value, low, high] = [parts[0]!, parts[2]!, parts[4]!].map((part) => this.expect('number', part, place).in(Level.compare));
      return TlaWriter.range(value!, [low!, '<='], [high!, '<=']);
    }
    const written: Record<string, string> = { '=': '=', '!=': '/=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' };
    if (!written[operator]) throw this.unsupported(text, place);
    const equality = operator === '=' || operator === '!=';
    const left = equality ? this.term(parts[0]!, place) : this.expect('number', parts[0]!, place);
    const right = equality ? this.term(parts[2]!, place) : this.expect('number', parts[2]!, place);
    if (left.kind !== right.kind) throw new Unsupported(`"${text}" compares a ${left.kind} with a ${right.kind}; TLC stops at that`, this.at(place));
    return new Term(`${left.in(Level.compare)} ${written[operator]} ${right.in(Level.compare)}`, 'boolean', Level.compare);
  }

  /** `x in [a, b]`, `x in (a, b)` and `x in [1..5]`. */
  private membership(value: Term, rest: SyntaxNode[], place: Place, text: string): Term {
    const left = value.in(Level.compare);
    const tests = rest.flatMap((part) => (part.name === FeelNode.PositiveUnaryTests ? TlaWriter.children(part) : part.name === FeelNode.PositiveUnaryTest ? [part] : []));
    const only = tests.map((test) => {
      const [inner] = TlaWriter.children(test);
      return inner?.name === FeelNode.SimplePositiveUnaryTest ? TlaWriter.children(inner)[0]! : inner!;
    });
    if (only.length === 1 && only[0]!.name === FeelNode.Interval) {
      const [open, low, , high, close] = TlaWriter.children(only[0]!);
      if (value.kind !== 'number' || !low || !high) throw this.unsupported(text, place);
      const [from, to] = [low, high].map((part) => this.expect('number', part, place).in(Level.compare));
      return TlaWriter.range(left, [from!, open!.name === '[' ? '<=' : '<'], [to!, close!.name === ']' ? '<=' : '<']);
    }
    const list = only.length === 1 && only[0]!.name === FeelNode.List;
    const items = list ? TlaWriter.children(only[0]!).filter((part) => part.name !== '[' && part.name !== ']') : only;
    const literal: string[] = [FeelNode.NumericLiteral, FeelNode.StringLiteral, FeelNode.BooleanLiteral, FeelNode.PathExpression, FeelNode.VariableName];
    // FEEL reads "x in (test)" with a boolean as the answer itself, so only a list of booleans is plain membership.
    if (items.some((item) => !literal.includes(item.name)) || (!list && value.kind === 'boolean')) throw this.unsupported(text, place);
    const terms = items.map((item) => this.expect(value.kind, item, place).text);
    return new Term(`${left} \\in {${terms.join(', ')}}`, 'boolean', Level.compare);
  }

  private arithmetic(parts: SyntaxNode[], place: Place, text: string): Term {
    if (parts.length === 2) return new Term(`-${this.expect('number', parts[1]!, place).in(Level.multiply)}`, 'number', Level.negative);
    const operator = place.source.slice(parts[1]!.from, parts[1]!.to);
    if (operator === '/') throw new Unsupported(`"${text}" divides, which may not give a whole number, and TLC has no others`, this.at(place));
    const level = ({ '+': Level.add, '-': Level.subtract, '*': Level.multiply } as Record<string, number>)[operator];
    if (level === undefined) throw this.unsupported(text, place);
    const [left, right] = [this.expect('number', parts[0]!, place), this.expect('number', parts[2]!, place)];
    return new Term(`${left.in(level, operator)} ${operator} ${right.in(level)}`, 'number', level, operator);
  }

  private choice(parts: SyntaxNode[], place: Place, text: string): Term {
    const condition = this.expect('boolean', parts[1]!, place);
    const [yes, no] = [this.term(parts[3]!, place), this.term(parts[5]!, place)];
    if (yes.kind !== no.kind) throw new Unsupported(`"${text}" gives a ${yes.kind} or a ${no.kind}; in TLA+ use one kind`, this.at(place));
    return new Term(`IF ${condition.text} THEN ${yes.in(Level.if)} ELSE ${no.in(Level.if)}`, yes.kind, Level.if);
  }

  private call(parts: SyntaxNode[], place: Place, text: string): Term {
    const name = place.source.slice(parts[0]!.from, parts[0]!.to);
    if (parts[0]!.name !== FeelNode.VariableName || parts.some((part) => part.name === 'NamedParameters')) throw this.unsupported(text, place);
    const target = this.scope.resolve(place.reader, new Ref(name, [], true, false));
    const given = parts.filter((part) => part.name === FeelNode.PositionalParameters).flatMap((part) => TlaWriter.children(part));
    if (target.kind === 'builtin' && name === 'not' && given.length === 1) return new Term(`~${this.expect('boolean', given[0]!, place).in(Level.multiply)}`, 'boolean', Level.not);
    if (target.kind !== 'function') {
      const why = target.kind === 'builtin' ? 'is built into FEEL and has no equal here' : 'is JavaScript';
      throw new Unsupported(`the function "${name}" ${why}, so it cannot be exported to TLA+`, this.at(place));
    }
    const args = given.map((part) => this.term(part, place));
    const kind = this.function(target.entry, args.map((arg) => arg.kind));
    return new Term(`${this.functions.get(target.entry)}${args.length > 0 ? `(${args.map((arg) => arg.text).join(', ')})` : ''}`, kind);
  }

  /** Defines a function of `$functions` once, and gives the kind of its value for arguments of these kinds. */
  private function(entry: Entry, kinds: Kind[]): Kind {
    const key = `${entry.path()} ${kinds.join()}`;
    const known = this.calls.get(key);
    if (known) return known;
    return this.once(entry, () => {
      const source = entry.value.expression!.source;
      const definition = parseExpression(source, {}, undefined).topNode.firstChild!;
      if (definition.name !== FeelNode.FunctionDefinition) throw new Unsupported('is not written as a function with parameters, so it cannot be exported to TLA+', entry);
      const wanted: string[] = [];
      definition.cursor().iterate((at) => {
        if (at.name === 'FunctionBody') return false;
        if (at.name === FeelNode.Name) wanted.push(source.slice(at.from, at.to));
        return undefined;
      });
      if (wanted.length !== kinds.length) throw new Unsupported(`takes ${wanted.length} parameters and is called with ${kinds.length}`, entry);
      const parameters = new Map(wanted.map((parameter, index) => [parameter, new Term(this.names.parameter(parameter), kinds[index]!)]));
      const body = this.term(definition.getChild('FunctionBody')!.firstChild!, { reader: entry.value, source, parameters });
      if (!this.functions.has(entry)) {
        const name = this.names.global(entry.name.replace(/\(.*/, ''));
        this.functions.set(entry, name);
        const brackets = parameters.size > 0 ? `(${[...parameters.values()].map((parameter) => parameter.text).join(', ')})` : '';
        this.definitions.push(`${name}${brackets} == ${body.text}`);
      }
      this.calls.set(key, body.kind);
      return body.kind;
    });
  }

  /** What a name stands for: a parameter, a field of the state, the value of a variable, or a key of the file. */
  private name(node: SyntaxNode, place: Place): Term {
    const text = place.source.slice(node.from, node.to);
    const path: string[] = [];
    let head = node;
    for (; head.name === FeelNode.PathExpression; head = head.firstChild!) path.unshift(place.source.slice(head.lastChild!.from, head.lastChild!.to));
    if (head.name !== FeelNode.VariableName) throw this.unsupported(text, place);
    const name = place.source.slice(head.from, head.to);
    const parameter = place.parameters.get(name);
    if (parameter && path.length === 0) return parameter;
    if (parameter) throw this.unsupported(text, place);
    const target = this.scope.resolve(place.reader, new Ref(name, path, false, false));
    if (target.kind === 'vars' && path.length > 0) return this.literal(this.variable([name, ...path].join('.')), this.at(place));
    if (target.kind === 'state' && path.length === 1) {
      const field = this.fields.get(path[0]!);
      if (field) return field;
      throw new Unsupported(`reads "${text}", which cannot be exported to TLA+`, this.at(place));
    }
    if (target.kind !== 'key') throw this.unsupported(text, place);
    const reach = this.scope.walk(target.entry, path);
    const entry = reach.entry;
    if (!entry || reach.missing || reach.rest.length > 0 || !(entry.value instanceof ScalarNode) || this.conditional(entry)) throw this.unsupported(text, place);
    return this.key(entry);
  }

  /** A key of the file as a definition of its own, so that the module reads as the file does. */
  private key(entry: Entry): Term {
    const known = this.keys.get(entry);
    if (known) return known;
    return this.once(entry, () => {
      const value = this.value(entry);
      const name = this.names.global(entry.path().replace(/!/g, ''));
      this.definitions.push(`${name} == ${value.text}`);
      const term = new Term(name, value.kind);
      this.keys.set(entry, term);
      return term;
    });
  }

  /** Whether a key may be absent or replaced, by `$if`, `$when` and the like around it. */
  private conditional(entry: Entry): boolean {
    return [entry.map, ...entry.map.ancestors()].some((node) => node instanceof ListNode || (node instanceof MapNode && ['$if', '$unless', '$when', '$each', '$value'].some((keyword) => node.get(keyword))));
  }

  private once<T>(entry: Entry, define: () => T): T {
    if (this.open.has(entry)) throw new Unsupported('reads itself, directly or through others', entry);
    this.open.add(entry);
    try {
      return define();
    } finally {
      this.open.delete(entry);
    }
  }

  private expect(kind: Kind, node: SyntaxNode, place: Place): Term {
    const term = this.term(node, place);
    if (term.kind === kind) return term;
    throw new Unsupported(`"${place.source.slice(node.from, node.to)}" is a ${term.kind} where a ${kind} is needed`, this.at(place));
  }

  private at(place: Place): Located {
    return place.reader.entry ?? place.reader;
  }

  private unsupported(text: string, place: Place): Unsupported {
    return new Unsupported(`"${text}" cannot be exported to TLA+`, this.at(place));
  }

  /** Within two bounds, each with its comparison. FEEL takes them in either order: `between 3 and 1` is 1 to 3. */
  private static range(value: string, one: [string, string], other: [string, string]): Term {
    const within = (low: [string, string], high: [string, string]) => `${low[0]} ${low[1]} ${value} /\\ ${value} ${high[1]} ${high[0]}`;
    const [first, second] = [Number(one[0]), Number(other[0])];
    if (Number.isNaN(first) || Number.isNaN(second)) return new Term(`(${within(one, other)}) \\/ (${within(other, one)})`, 'boolean', Level.logic, '\\/');
    return new Term(first <= second ? within(one, other) : within(other, one), 'boolean', Level.logic, '/\\');
  }

  private static children(node: SyntaxNode): SyntaxNode[] {
    const list: SyntaxNode[] = [];
    for (let child = node.firstChild; child; child = child.nextSibling) if (!child.name.endsWith('Comment')) list.push(child);
    return list;
  }
}
