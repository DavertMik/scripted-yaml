import { MapNode } from './node.js';
import { Problem, ResolveFailed, ScriptedYamlError } from './problem.js';
import type { Resolution } from './resolution.js';
import type { Source } from './source.js';
import { type TlaSpec, TlaWriter } from './tla.js';

/** The fields of `$state`, by name. */
export type State = Record<string, unknown>;

/** An invariant that some reachable state breaks, and the shortest way to that state. */
export class Counterexample {
  constructor(
    /** The name of the invariant under `$invariants`. */
    readonly invariant: string,
    /** The actions that lead from the start to the state, in order. */
    readonly path: string[],
    readonly state: State,
    /** Why the invariant could not be computed; undefined when it was false. */
    readonly problem?: string,
  ) {}
}

/** What walking every reachable state of a model found. */
export class Exploration {
  /** How many different states the actions reach, with the start. */
  states = 0;
  /** At most one per invariant, the shortest. */
  readonly counterexamples: Counterexample[] = [];
  /** Actions that could not be computed, or lead out of what `$state` allows: the path, and why. */
  readonly errors: { path: string[]; message: string }[] = [];
  /** Actions no reachable state allows. */
  never: string[] = [];
  /**
   * Every action tried in every reachable state, as a path from the start; the last action of a path
   * may be one the state refuses. Following all of them on the application covers the whole model.
   */
  readonly paths: string[][] = [];
  /** False when the walk stopped at the limit: what was not found is then not proven. */
  complete = true;
}

/**
 * The formal part of a file: `$state`, `$actions` and `$invariants`. It keeps no state: each call
 * takes one and gives an answer, so a test can walk it beside the application.
 */
export class Model {
  /** More reachable states than this is a model without bounds, not a test. */
  static readonly limit = 10_000;

  constructor(
    private readonly source: Source,
    /** A resolution of the file in a state. */
    private readonly resolve: (state: State) => Resolution,
  ) {}

  /** The state the model starts in: the defaults of `$state`. */
  get start(): State {
    return this.source.start;
  }

  /** The names of the actions, as in the file. */
  get actions(): string[] {
    return this.map('$actions').entries.map((entry) => entry.name);
  }

  /** The names of the invariants, as in the file. */
  get invariants(): string[] {
    return this.map('$invariants').entries.map((entry) => entry.name);
  }

  /** Whether an action may happen in a state: its `when!` is true, or it has none. */
  can(state: State, action: string): boolean {
    const when = this.item('$actions', action).get('when');
    return !when || this.flag(state, `$actions.${action}.when!`, when.value);
  }

  /** The state after an action. Every formula of `set` reads the state before it. Throws when the action may not happen. */
  next(state: State, action: string): State {
    if (!this.can(state, action)) throw new Error(`Cannot ${action} in ${JSON.stringify(state)}`);
    const entry = this.item('$actions', action).get('set');
    const next = { ...state, ...((entry ? this.resolve(state).part(entry.value) : {}) as State) };
    const wrong = this.source.misfits(next);
    if (entry && wrong.length > 0) throw new ResolveFailed([new Problem(entry.file, entry.line, entry.column, entry.path(), wrong.join('; '))]);
    return next;
  }

  /** The names of the invariants a state breaks: none, for a good state. It may be the state of the application. */
  broken(state: State): string[] {
    return this.invariants.filter((name) => !this.holds(state, name));
  }

  /** Walks every state the actions reach from the start, nearest first, and checks each invariant in each. */
  explore(options: { limit?: number } = {}): Exploration {
    const limit = options.limit ?? Model.limit;
    const found = new Exploration();
    const queue: { state: State; path: string[] }[] = [{ state: this.start, path: [] }];
    const seen = new Set([this.key(this.start)]);
    const waiting = new Set(this.invariants);
    const never = new Set(this.actions);
    for (let at = 0; at < queue.length; at++) {
      const { state, path } = queue[at]!;
      let sound = true;
      for (const name of this.invariants) {
        const counterexample = this.check(name, state, path);
        if (!counterexample) continue;
        sound = false;
        if (waiting.delete(name)) found.counterexamples.push(counterexample);
      }
      for (const action of this.actions) {
        const way = [...path, action];
        found.paths.push(way);
        try {
          if (!this.can(state, action)) continue;
          never.delete(action);
          const next = this.next(state, action);
          const key = this.key(next);
          if (seen.has(key)) continue;
          if (seen.size >= limit) {
            found.complete = false;
            continue;
          }
          seen.add(key);
          queue.push({ state: next, path: way });
        } catch (error) {
          if (!(error instanceof ScriptedYamlError)) throw error;
          // Past a broken invariant, a field out of its range is the same mistake again.
          if (sound) found.errors.push({ path: way, message: error.message });
        }
      }
    }
    found.states = seen.size;
    if (found.complete) found.never = [...never];
    return found;
  }

  /**
   * The model in TLA+, for its own tools. `name` is the name of the module; the name of the file when left out.
   * The values of `vars` are written into it. Throws `ExportFailed` with every part TLA+ has no equal for.
   */
  tla(options: { name?: string } = {}): TlaSpec {
    const resolution = this.resolve(this.start);
    return new TlaWriter(this.source, (path) => resolution.probe(path)).write(options.name);
  }

  /** What an invariant says, for a report: its `rule`, or its name. */
  rule(invariant: string): string {
    return String(this.item('$invariants', invariant).scalar('rule') ?? invariant);
  }

  /** The formula of an invariant, as written. */
  formula(invariant: string): string {
    return String(this.item('$invariants', invariant).get('holds')!.value.toData());
  }

  private check(invariant: string, state: State, path: string[]): Counterexample | undefined {
    try {
      return this.holds(state, invariant) ? undefined : new Counterexample(invariant, path, state);
    } catch (error) {
      if (!(error instanceof ScriptedYamlError)) throw error;
      return new Counterexample(invariant, path, state, error.message);
    }
  }

  private holds(state: State, invariant: string): boolean {
    return this.flag(state, `$invariants.${invariant}.holds!`, this.item('$invariants', invariant).get('holds')!.value);
  }

  /** A formula that must be true or false: null, as from a misspelt comparison, is a mistake and not a no. */
  private flag(state: State, path: string, node: Parameters<Resolution['part']>[0]): boolean {
    const value = this.resolve(state).part(node);
    if (typeof value === 'boolean') return value;
    throw new ResolveFailed([new Problem(node.file, node.line, node.column, path, `must be true or false; it is ${JSON.stringify(value) ?? typeof value}`)]);
  }

  private item(keyword: string, name: string): MapNode {
    const node = this.map(keyword).get(name)?.value;
    if (node instanceof MapNode) return node;
    throw new Error(`there is no "${name}" under ${keyword}`);
  }

  private map(keyword: string): MapNode {
    const node = this.source.root.get(keyword)?.value;
    return node instanceof MapNode ? node : new MapNode(this.source.file, 0, 0);
  }

  /** One text per state, whatever the order of its fields. */
  private key(state: State): string {
    return JSON.stringify([...this.source.state.declared.keys()].map((name) => state[name]));
  }
}
