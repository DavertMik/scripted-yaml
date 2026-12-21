import { Hint } from './hint.js';
import { type Entry, MapNode, ScalarNode } from './node.js';
import type { Problems } from './problem.js';
import type { Source } from './source.js';

/**
 * Checks the form of `$state`, `$actions` and `$invariants`. An unknown key is an error here, not a
 * warning: a guard or a rule under a misspelt name would be a rule that is never checked.
 */
export class ModelChecker {
  private static readonly fields = ['type', 'default', 'values', 'min', 'max', 'about'];
  private static readonly types = ['text', 'number', 'integer', 'boolean', 'list'];
  private static readonly action = ['when', 'set', 'about', 'source'];
  private static readonly invariant = ['holds', 'rule', 'about', 'source'];

  constructor(
    private readonly source: Source,
    private readonly problems: Problems,
  ) {}

  run(): void {
    const root = this.source.root;
    const state = root.get('$state');
    for (const keyword of ['$actions', '$invariants']) {
      const entry = root.get(keyword);
      if (entry && !state) this.problems.error(entry, `${keyword} needs $state: the fields it reads and changes`);
    }
    if (!state) return;
    const taken = this.source.data.find((entry) => entry.name === 'state');
    if (taken) this.problems.error(taken, 'the key "state" has the name formulas read $state by; rename it');
    for (const entry of this.items(state)) this.field(entry);
    for (const entry of this.items(root.get('$actions'))) this.actionOf(entry);
    for (const entry of this.items(root.get('$invariants'))) this.invariantOf(entry);
  }

  /** The entries of a keyword, each a map under its name. */
  private items(keyword: Entry | undefined): Entry[] {
    if (!keyword) return [];
    if (!(keyword.value instanceof MapNode)) {
      this.problems.error(keyword, `${keyword.name} must be a map of names`);
      return [];
    }
    return keyword.value.entries.filter((entry) => {
      const fine = entry.key.kind === 'plain' && !entry.key.keyword && entry.value instanceof MapNode;
      if (!fine) this.problems.error(entry, `"${entry.key.raw}" of ${keyword.name} must be a name with a map under it`);
      return fine;
    });
  }

  private field(entry: Entry): void {
    this.keys(entry, ModelChecker.fields);
    const map = entry.value as MapNode;
    if (!map.get('default')) {
      this.problems.error(entry, 'needs a default: the state the model starts in');
      return;
    }
    const type = map.scalar('type');
    if (type !== undefined && !ModelChecker.types.includes(String(type))) this.problems.error(map.get('type')!, `unknown type "${type}"; one of: ${ModelChecker.types.join(', ')}`);
    const wrong = this.source.state.declared.get(entry.name)?.mismatch(map.get('default')!.value.toData());
    if (wrong) this.problems.error(entry, wrong);
  }

  private actionOf(entry: Entry): void {
    this.keys(entry, ModelChecker.action);
    const set = (entry.value as MapNode).get('set');
    if (!set) return;
    if (set.key.kind !== 'plain' || !(set.value instanceof MapNode)) return this.problems.error(set, 'set is a map: field: value, or field!: formula');
    for (const change of set.value.entries) {
      const field = this.source.state.declared.get(change.name);
      if (!field) this.problems.error(change, `"${change.name}" is not a field of $state${Hint.for(change.name, [...this.source.state.declared.keys()])}`);
      else if (change.key.kind === 'plain' && !(change.value instanceof ScalarNode && String(change.value.value).includes('{{'))) {
        const wrong = field.mismatch(change.value.toData());
        if (wrong) this.problems.error(change, wrong);
      }
    }
  }

  private invariantOf(entry: Entry): void {
    this.keys(entry, ModelChecker.invariant);
    const holds = (entry.value as MapNode).get('holds');
    if (holds?.key.kind !== 'formula') this.problems.error(entry, 'needs holds!: a formula that is true in every state');
  }

  private keys(entry: Entry, known: string[]): void {
    for (const child of (entry.value as MapNode).entries) {
      if (!known.includes(child.name)) this.problems.error(child, `unknown key "${child.key.raw}"; one of: ${known.join(', ')}${Hint.for(child.name, known)}`);
      else if (child.name === 'when' && child.key.kind !== 'formula') this.problems.error(child, 'when is a formula: write "when!"');
    }
  }
}
