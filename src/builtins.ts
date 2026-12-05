import slugify from '@sindresorhus/slugify';
import { camelCase, capitalCase, kebabCase, pascalCase, snakeCase } from 'change-case';
import { evaluate } from 'feelin';
import pluralize from 'pluralize';

type TextFunction = (text: unknown) => string | null;

/**
 * The text functions scripted-yaml adds to FEEL's. Each name is one word: FEEL's own `lower case` reads badly in a formula.
 * Each takes one text and gives null for anything else, as FEEL's built-ins do.
 */
export class TextFunctions {
  private static readonly conversions: Record<string, (text: string) => string> = {
    trim: (text) => text.trim(),
    lowercase: (text) => text.toLowerCase(),
    uppercase: (text) => text.toUpperCase(),
    capitalize: (text) => text.charAt(0).toUpperCase() + text.slice(1),
    slug: (text) => slugify(text, { decamelize: false }),
    snakecase: (text) => snakeCase(text),
    kebabcase: (text) => kebabCase(text),
    camelcase: (text) => camelCase(text),
    pascalcase: (text) => pascalCase(text),
    titlecase: (text) => capitalCase(text),
  };

  private static readonly table = new Map<string, TextFunction>(
    Object.entries(TextFunctions.conversions).map(([name, convert]) => [name, (text: unknown) => (typeof text === 'string' ? convert(text) : null)]),
  );

  static get names(): string[] {
    return [...TextFunctions.table.keys()];
  }

  static get(name: string): TextFunction | undefined {
    return TextFunctions.table.get(name);
  }
}

/**
 * The map functions scripted-yaml adds to FEEL's, each a one-word name for one of FEEL's own.
 * `dig(map, key)` is `get value(map, key)`: the value under a key known only when the formula runs.
 */
export class MapFunctions {
  private static readonly table = new Map<string, (...args: unknown[]) => unknown>([['dig', (map, key) => MapFunctions.dig(map, key)]]);

  static get names(): string[] {
    return [...MapFunctions.table.keys()];
  }

  static get(name: string): ((...args: unknown[]) => unknown) | undefined {
    return MapFunctions.table.get(name);
  }

  /**
   * As FEEL's `get value`: the entry of a map under a text key, else null. The value itself is given,
   * not a copy, so `list contains` and `=` still find it among the values it came from.
   */
  private static dig(map: unknown, key: unknown): unknown {
    if (typeof key !== 'string' || typeof map !== 'object' || map === null || Array.isArray(map)) return null;
    const prototype = Object.getPrototypeOf(map);
    if (prototype !== Object.prototype && prototype !== null) return null;
    return Object.hasOwn(map, key) ? ((map as Record<string, unknown>)[key] ?? null) : null;
  }
}

/**
 * The display functions scripted-yaml adds to FEEL's: the words around a number or a list that a message shows,
 * so that a file does not spell `if n = 1 then … else …` out for every count. Each gives null for a value of the wrong type.
 */
export class DisplayFunctions {
  private static readonly table = new Map<string, { params: string; call: (...args: unknown[]) => string | null }>([
    ['plural', { params: 'count, word', call: (count, word, plural) => DisplayFunctions.plural(count, word, plural) }],
    ['sentence', { params: 'list', call: (list, word) => DisplayFunctions.sentence(list, word) }],
    ['truncate', { params: 'text, length', call: (text, length) => DisplayFunctions.truncate(text, length) }],
    ['fixed', { params: 'number, digits', call: (number, digits) => DisplayFunctions.fixed(number, digits) }],
    ['grouped', { params: 'number, digits', call: (number, digits) => DisplayFunctions.grouped(number, digits) }],
    ['ordinal', { params: 'number', call: (number) => DisplayFunctions.ordinal(number) }],
    ['relative', { params: 'when', call: (when, from) => DisplayFunctions.relative(when, from) }],
  ]);

  static get names(): string[] {
    return [...DisplayFunctions.table.keys()];
  }

  static get(name: string): ((...args: unknown[]) => string | null) | undefined {
    return DisplayFunctions.table.get(name)?.call;
  }

  static params(name: string): string | undefined {
    return DisplayFunctions.table.get(name)?.params;
  }

  /** `plural(3, "commit")` is "3 commits", `plural(1, "commit")` "1 commit". English forms come from `pluralize`; a third argument gives the plural form for any other. */
  private static plural(count: unknown, word: unknown, plural: unknown): string | null {
    if (typeof count !== 'number' || !Number.isFinite(count) || typeof word !== 'string') return null;
    if (plural !== null && plural !== undefined && typeof plural !== 'string') return null;
    const form = count === 1 ? word : ((plural as string | null | undefined) ?? pluralize.plural(word));
    return `${count} ${form}`;
  }

  /** `sentence(["a", "b", "c"])` is "a, b and c"; a second argument replaces "and": `sentence(list, "or")`. */
  private static sentence(list: unknown, word: unknown): string | null {
    if (!Array.isArray(list) || list.some((item) => typeof item !== 'string' && typeof item !== 'number')) return null;
    if (word !== null && word !== undefined && typeof word !== 'string') return null;
    const items = list.map(String);
    if (items.length < 2) return items.join('');
    return `${items.slice(0, -1).join(', ')} ${(word as string | null | undefined) ?? 'and'} ${items.at(-1)}`;
  }

  /** `truncate(text, 10)` keeps a text of at most 10 characters; a longer one is cut to 9 and ends in "…". */
  private static truncate(text: unknown, length: unknown): string | null {
    if (typeof text !== 'string' || !Number.isInteger(length) || (length as number) < 1) return null;
    const characters = [...text];
    if (characters.length <= (length as number)) return text;
    return `${characters
      .slice(0, (length as number) - 1)
      .join('')
      .trimEnd()}…`;
  }

  /** `fixed(12.5, 2)` is "12.50": a number as text with exactly that many digits after the point. */
  private static fixed(number: unknown, digits: unknown): string | null {
    if (typeof number !== 'number' || !Number.isFinite(number) || !Number.isInteger(digits) || (digits as number) < 0 || (digits as number) > 20) return null;
    return number.toFixed(digits as number);
  }

  /** `grouped(1234567.5, 2)` is "1,234,567.50": thousands set apart by commas; without digits, the decimals the number has. */
  private static grouped(number: unknown, digits: unknown): string | null {
    if (typeof number !== 'number' || !Number.isFinite(number)) return null;
    if (digits === null || digits === undefined) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 }).format(number);
    if (!Number.isInteger(digits) || (digits as number) < 0 || (digits as number) > 20) return null;
    return new Intl.NumberFormat('en-US', { minimumFractionDigits: digits as number, maximumFractionDigits: digits as number }).format(number);
  }

  private static readonly suffixes: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

  /** `ordinal(3)` is "3rd", `ordinal(11)` "11th", `ordinal(22)` "22nd". */
  private static ordinal(number: unknown): string | null {
    if (!Number.isInteger(number)) return null;
    const rule = new Intl.PluralRules('en-US', { type: 'ordinal' }).select(number as number);
    return `${number}${DisplayFunctions.suffixes[rule] ?? 'th'}`;
  }

  /** The largest unit a span of seconds reads in, and the span at which the next unit takes over. */
  private static readonly units: [Intl.RelativeTimeFormatUnit, number, number][] = [
    ['second', 1, 45],
    ['minute', 60, 45 * 60],
    ['hour', 3600, 22 * 3600],
    ['day', 86400, 26 * 86400],
    ['month', 30.436875 * 86400, 320 * 86400],
    ['year', 365.2425 * 86400, Number.POSITIVE_INFINITY],
  ];

  /**
   * `relative(when)` is when a moment is, seen from now: "5 minutes ago", "yesterday", "in 3 days". A second argument
   * replaces now. A date counts in whole days; a date and time without a zone is read in the zone of the other side, else the system's.
   */
  private static relative(when: unknown, from: unknown): string | null {
    const target = Moment.of(when);
    const origin = from === null || from === undefined ? Moment.now() : Moment.of(from);
    if (!target || !origin) return null;
    const format = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' });
    const dateOnly = target.dateOnly || origin.dateOnly;
    const seconds = dateOnly ? target.daysSince(origin) * 86400 : target.secondsSince(origin);
    const [unit, size] = DisplayFunctions.units.find(([name, , limit]) => (!dateOnly || name === 'day' || name === 'month' || name === 'year') && Math.abs(seconds) < limit)!;
    return format.format(unit === 'second' ? 0 : Math.round(seconds / size), unit);
  }
}

/**
 * A point in time as `relative` reads it: a FEEL date or date and time, an ISO text, or a JS Date the application passes.
 * A date is a calendar day. A date and time without a zone is read in the zone of the other side, else the system's.
 */
class Moment {
  private static readonly system = Intl.DateTimeFormat().resolvedOptions().timeZone;

  private constructor(
    /** The calendar day, for a date. */
    readonly date: string | null,
    /** The epoch milliseconds in a zone, for a moment. */
    private readonly epochIn: ((zone: string) => number) | null,
    /** The zone a moment carries, or null when it is read in another's. */
    readonly zone: string | null,
  ) {}

  static now(): Moment {
    const epoch = Date.now();
    return new Moment(null, () => epoch, Moment.system);
  }

  static of(input: unknown): Moment | null {
    if (input instanceof Date) {
      const epoch = input.getTime();
      return Number.isNaN(epoch) ? null : new Moment(null, () => epoch, 'UTC');
    }
    if (typeof input === 'string') return Moment.text(input);
    if (typeof input !== 'object' || input === null) return null;
    const { value, zone } = input as { value?: { toString(): string; toZonedDateTime?(zone: string): { epochMilliseconds: number } }; zone?: string | null };
    if (!value?.toZonedDateTime) return null;
    if (input.constructor?.name === 'FeelDate') return new Moment(value.toString(), null, null);
    if (input.constructor?.name !== 'FeelDateTime') return null;
    return new Moment(null, (other) => value.toZonedDateTime!(zone ?? other).epochMilliseconds, zone ?? null);
  }

  private static text(text: string): Moment | null {
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Number.isNaN(Moment.dayNumber(text)) || Moment.dayOf(Moment.dayNumber(text) * 86400000, 'UTC') !== text ? null : new Moment(text, null, null);
    const epoch = Date.parse(text);
    return Number.isNaN(epoch) ? null : new Moment(null, () => epoch, 'UTC');
  }

  /** Days since 1970-01-01 of a calendar day. */
  private static dayNumber(date: string): number {
    return Date.parse(`${date}T00:00:00Z`) / 86400000;
  }

  private static dayOf(epoch: number, zone: string): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(epoch);
  }

  get dateOnly(): boolean {
    return this.date !== null;
  }

  /** Seconds from another moment to this one: negative when this one is earlier. */
  secondsSince(other: Moment): number {
    const zone = (moment: Moment) => moment.zone ?? Moment.system;
    return (this.epochIn!(other.zone ?? zone(this)) - other.epochIn!(this.zone ?? zone(other))) / 1000;
  }

  /** Whole calendar days from another moment to this one. */
  daysSince(other: Moment): number {
    const zone = this.zone ?? other.zone ?? Moment.system;
    return Moment.dayNumber(this.day(zone)) - Moment.dayNumber(other.day(zone));
  }

  private day(zone: string): string {
    return this.date ?? Moment.dayOf(this.epochIn!(this.zone ?? zone), this.zone ?? zone);
  }
}

/**
 * Functions for values that may be missing or typed by a person: `presence(a, b, …)` is the first value that is there,
 * `positive(typed, 200)` a count of at least 1 with a default, and `number` replaces FEEL's own with one that also finds the number in text such as "12 tests".
 */
export class ValueFunctions {
  private static readonly table = new Map<string, { params?: string; call: (...args: unknown[]) => unknown }>([
    ['presence', { params: 'a, b', call: (...values) => ValueFunctions.presence(values) }],
    ['positive', { params: 'value, default', call: (value, fallback) => ValueFunctions.positive(value, fallback) }],
    ['number', { call: ValueFunctions.withParams((from, grouping, decimal) => ValueFunctions.number(from, grouping, decimal), ['from', 'grouping separator', 'decimal separator']) }],
  ]);

  static get names(): string[] {
    return [...ValueFunctions.table.keys()];
  }

  static get(name: string): ((...args: unknown[]) => unknown) | undefined {
    return ValueFunctions.table.get(name)?.call;
  }

  static params(name: string): string | undefined {
    return ValueFunctions.table.get(name)?.params;
  }

  /** `feelin` reads the parameter names of a JS function from `$args`, for a call with named arguments. */
  private static withParams<T extends (...args: never[]) => unknown>(fn: T, names: string[]): T {
    return Object.assign(fn, { $args: names });
  }

  /** The first value that is present, as Rails' `presence`: not null, not blank text, not an empty list or map. False is present. */
  private static presence(values: unknown[]): unknown {
    return values.find((value) => !ValueFunctions.blank(value)) ?? null;
  }

  /** `positive(typed, 200)`: the whole number in what a person typed, at least 1, or the default when there is none. */
  private static positive(value: unknown, fallback: unknown): unknown {
    const found = ValueFunctions.number(value, null, null);
    return found === null ? (fallback ?? null) : Math.max(1, Math.floor(found));
  }

  private static blank(value: unknown): boolean {
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (Array.isArray(value)) return value.length === 0;
    if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.keys(value).length === 0;
    return false;
  }

  /**
   * FEEL's `number(from, grouping separator, decimal separator)`, made lenient: a number is itself, and text that is not
   * a number as a whole gives the first number in it: "12 tests" is 12, "~5" is 5, "-3 items" is -3. Text without one is null.
   */
  private static number(from: unknown, grouping: unknown, decimal: unknown): number | null {
    if (typeof from === 'number') return Number.isFinite(from) ? from : null;
    if (typeof from !== 'string') return null;
    if ((grouping != null && typeof grouping !== 'string') || (decimal != null && typeof decimal !== 'string')) return null;
    if (grouping && grouping === decimal) return null;
    let text = from;
    if (grouping) text = text.split(grouping).join('');
    if (decimal && decimal !== '.') text = text.split('.').join('#').split(decimal).join('.');
    if (text.trim() === '') return null;
    const whole = Number(text);
    if (Number.isFinite(whole)) return whole;
    const found = ValueFunctions.firstNumber(text);
    return found === null ? null : Number(found);
  }

  /** The first run of digits, with its decimals and a minus sign that starts a word: "issue-5" is 5, "-3 items" is -3. */
  private static firstNumber(text: string): string | null {
    const match = /\d+(?:\.\d+)?/.exec(text);
    if (!match) return null;
    const at = match.index;
    const signed = at > 0 && text[at - 1] === '-' && (at === 1 || !/[\p{L}\p{N}._-]/u.test(text[at - 2]!));
    return signed ? `-${match[0]}` : match[0];
  }
}

/** Tells whether a name is a built-in function: one FEEL ships, or one of `TextFunctions`, `DisplayFunctions`, `ValueFunctions` and `MapFunctions`. `feelin` does not export its list, so it is asked. */
export class Builtins {
  private static readonly known = new Map<string, boolean>();

  static has(name: string): boolean {
    let known = Builtins.known.get(name);
    if (known === undefined) Builtins.known.set(name, (known = Builtins.own(name) !== undefined || Builtins.ask(name)));
    return known;
  }

  /** Why a function or an import may not have this name. */
  static taken(what: string, name: string): string {
    const params = TextFunctions.get(name) ? 'text' : MapFunctions.get(name) ? 'map, key' : (DisplayFunctions.params(name) ?? ValueFunctions.params(name));
    const advice = params ? `remove it and call ${name}(${params}), which is built in, or give it another name` : 'give it another name';
    return `the ${what} "${name}" has the name of a built-in function; ${advice}`;
  }

  /** Why one formula may not both read a key and call the built-in of the same name. */
  static clash(name: string): string {
    return `"${name}" is read as a key and called as a built-in function in one formula; put the call in a key of its own`;
  }

  /** Puts into a context for `feelin` the function behind a built-in name that FEEL itself does not ship. */
  static provide(context: Record<string, unknown>, name: string): void {
    const own = Builtins.own(name);
    if (own) context[name] = own;
  }

  /** A function scripted-yaml adds to FEEL's, or puts in place of one: a one-word text, display, value or map function, and `number`. */
  private static own(name: string): ((...args: never[]) => unknown) | undefined {
    return TextFunctions.get(name) ?? DisplayFunctions.get(name) ?? ValueFunctions.get(name) ?? MapFunctions.get(name);
  }

  /** Calls `name()` with nothing: `feelin` warns NO_FUNCTION_FOUND for a name it does not ship. */
  private static ask(name: string): boolean {
    try {
      return !evaluate(`${name}()`, {}).warnings.some((warning) => warning.type === 'NO_FUNCTION_FOUND');
    } catch {
      return false;
    }
  }
}
