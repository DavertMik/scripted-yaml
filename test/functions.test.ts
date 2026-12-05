// `$functions`: the short form (parameters in the key) and the long form (a whole FEEL function).
import { describe, expect, test } from 'bun:test';
import { stringify } from 'yaml';
import { MemoryFiles, ScriptedYaml } from '../src/index';

const scripted = new ScriptedYaml();
const resolve = async (text: string) => (await scripted.loadText(text, { file: 'x.yml' })).resolve({ vars: {} });

describe('$functions', () => {
  test('parameters in the key, the formula as the value', async () => {
    const result = await resolve(`
$functions:
  bonus(score)!: floor((score - 10) / 3)
  within(low, value, high)!: value >= low and value <= high
strong!: bonus(18)
in_range!: within(1, 5, 10)
`);
    expect(result).toEqual({ strong: 2, in_range: true });
  });

  test('a function with no parameters', async () => {
    expect(await resolve('$functions:\n  answer()!: 6 * 7\nx!: answer()\n')).toEqual({ x: 42 });
  });

  test('the long form still works, and both may be mixed', async () => {
    const result = await resolve(`
$functions:
  double!: function(n) n * 2
  triple(n)!: n * 3
x!: double(2) + triple(2)
`);
    expect(result).toEqual({ x: 10 });
  });

  test('a function reads keys of the file and other functions', async () => {
    const result = await resolve(`
$functions:
  inCart(wanted)!: items[category = wanted]
  countOf(wanted)!: count(inCart(wanted))
items:
  - { name: Dune, category: books }
  - { name: Lamp, category: home }
books!: countOf("books")
`);
    expect(result.books).toBe(1);
  });

  test('an unknown name in the body is a validation error on the function', async () => {
    const [problem] = await scripted.validateText('$functions:\n  bonus(score)!: floor((scor - 10) / 3)\nx!: bonus(1)\n', { file: 'x.yml' });
    expect(problem!.severity).toBe('error');
    expect(problem!.line).toBe(2);
    expect(problem!.message).toContain('scor');
  });

  test('a body that is not valid FEEL', async () => {
    const problems = await scripted.validateText('$functions:\n  bonus(score)!: floor((score -\nx!: bonus(1)\n', { file: 'x.yml' });
    expect(problems.filter((problem) => problem.severity === 'error').length).toBeGreaterThan(0);
  });

  test('a function may not take the name of a FEEL built-in', async () => {
    const [problem] = await scripted.validateText('$functions:\n  sum(items)!: 1\nx!: sum([1])\n', { file: 'x.yml' });
    expect(problem!.message).toContain('built-in');
  });
});

describe('$functions the application passes', () => {
  const text = `
$functions:
  fileCount(mask):
    about: How many files match the mask.
  many(mask)!: fileCount(mask) > 2
specs!: fileCount("*.spec.ts")
crowded!: many("*.ts")
`;
  const fileCount = (mask: string) => (mask === '*.ts' ? 5 : 1);

  test('a declared function is called with what the formula gives it, also from a $functions formula', async () => {
    const document = await scripted.loadText(text, { file: 'x.yml' });
    expect(document.resolve({ functions: { fileCount } })).toEqual({ specs: 1, crowded: true });
    expect(document.functions.map((fn) => [fn.name, fn.parameters, fn.about])).toEqual([['fileCount', ['mask'], 'How many files match the mask.']]);
  });

  test('it validates with no import, and needs no value', async () => {
    expect(await scripted.validateText(text, { file: 'x.yml' })).toEqual([]);
    expect(await scripted.validateText('$functions:\n  clock():\nx!: clock()\n', { file: 'x.yml' })).toEqual([]);
  });

  test('a declared function that is not passed, or is not a function, fails the resolve', async () => {
    const document = await scripted.loadText(text, { file: 'x.yml' });
    expect(() => document.resolve()).toThrow('the function "fileCount" is declared in $functions for the application to pass; it was not passed');
    expect(() => document.resolve({ functions: { fileCount: 3 } })).toThrow('the function "fileCount" must be passed as a function');
    expect(() => document.resolve({ functions: { fileCount: async () => 1 } })).toThrow('is async');
  });

  test('a passed function that returns a promise is an error', async () => {
    const document = await scripted.loadText(text, { file: 'x.yml' });
    expect(() => document.resolve({ functions: { fileCount: () => Promise.resolve(1) } })).toThrow('returned a promise');
  });

  test('a function nobody declared is still unknown', async () => {
    const [problem] = await scripted.validateText('x!: fileCount("*")\n', { file: 'x.yml' });
    expect(problem!.message).toContain('unknown function "fileCount"');
  });

  test('a declared function is text, not a formula: its value is a map or nothing', async () => {
    const [problem] = await scripted.validateText('$functions:\n  f(x): floor(x)\ny!: f(1)\n', { file: 'x.yml' });
    expect(problem!.message).toContain('write "f(x)!"');
  });

  test('its name may not be a built-in, a formula of $functions, an import or a key', async () => {
    const messages = async (yaml: string) => (await scripted.validateText(yaml, { file: 'x.yml' })).map((problem) => problem.message).join('\n');
    expect(await messages('$functions:\n  sum(items):\nx!: sum([1])\n')).toContain('built-in');
    expect(await messages('$functions:\n  f(a)!: a\n  f(b):\nx!: f(1)\n')).toContain('declared twice');
    expect(await messages('$functions:\n  f(a):\n  f(b)!: b\nx!: f(1)\n')).toContain('declared twice');
    expect(await messages('$functions:\n  f(a):\nf: 1\n')).toContain('the key "f" has the name of a function');
  });

  test('$tests get the functions from the application', async () => {
    const document = await scripted.loadText(`${text}$tests:\n  - { about: counts, expect: { specs: 1, crowded: true } }\n`, { file: 'x.yml' });
    expect(document.test({ functions: { fileCount } })[0]!.passed).toBe(true);
    expect(document.test()[0]!.failures[0]).toContain('was not passed');
  });

  test('an imported scripted-yaml file gets them too', async () => {
    const files = new MemoryFiles({ 'counts.yml': '$functions:\n  fileCount(mask):\nspecs!: fileCount("*.ts")\n' });
    const document = new ScriptedYaml({ files }).loadTextSync('$import:\n  counts.yml: counts\nx!: counts.specs\n', { file: 'x.yml' });
    expect(document.resolve({ functions: { fileCount } })).toEqual({ x: 5 });
  });

  test('a patch can turn a declared function into a formula, and the merged form keeps it', async () => {
    const files = new MemoryFiles({ 'base.yml': text });
    const local = new ScriptedYaml({ files });
    const document = local.loadTextSync('$extends: base.yml\n$functions:\n  fileCount(mask)!: 3\n', { file: 'patch.yml' });
    expect(document.functions).toEqual([]);
    expect(document.resolve()).toEqual({ specs: 3, crowded: true });
    const again = local.loadTextSync(stringify(document.merged()), { file: 'merged.yml' });
    expect(again.resolve()).toEqual({ specs: 3, crowded: true });
  });
});

describe('built-in display functions', () => {
  test('a count and its noun, without spelling out the one and the many', async () => {
    const document = await scripted.loadText(
      '$vars:\n  ahead: {}\nbutton!: if vars.ahead > 0 then "Push " + plural(vars.ahead, "commit") else "Push"\nsummary: Ahead by {{ plural(vars.ahead, "commit") }}\n',
      { file: 'x.yml' },
    );
    expect(document.resolve({ vars: { ahead: 0 } })).toEqual({ button: 'Push', summary: 'Ahead by 0 commits' });
    expect(document.resolve({ vars: { ahead: 1 } })).toEqual({ button: 'Push 1 commit', summary: 'Ahead by 1 commit' });
    expect(document.resolve({ vars: { ahead: 3 } })).toEqual({ button: 'Push 3 commits', summary: 'Ahead by 3 commits' });
  });

  test('a value of the wrong type gives null', async () => {
    expect(await resolve('a!: plural("3", "commit")\nb!: plural(3, 5)\nc!: sentence("a")\nd!: sentence(["a", null])\ne!: truncate("abc", 0)\nf!: fixed(null, 2)\ng!: fixed(1, 1.5)\nh!: grouped("1000")\ni!: ordinal(1.5)\nj!: relative("soon")\nk!: relative(5)\nl!: relative("2026-02-30")\n')).toEqual({
      a: null,
      b: null,
      c: null,
      d: null,
      e: null,
      f: null,
      g: null,
      h: null,
      i: null,
      j: null,
      k: null,
      l: null,
    });
  });

  test('relative reads a JS Date the application passes, measured from now', async () => {
    const document = await scripted.loadText('$vars:\n  pushed_at: {}\nwhen: Pushed {{ relative(vars.pushed_at) }}\n', { file: 'x.yml' });
    expect(document.resolve({ vars: { pushed_at: new Date(Date.now() - 3 * 86400000) } })).toEqual({ when: 'Pushed 3 days ago' });
    expect(document.resolve({ vars: { pushed_at: new Date(Date.now() - 5 * 60000) } })).toEqual({ when: 'Pushed 5 minutes ago' });
    expect(document.resolve({ vars: { pushed_at: new Date(Date.now() + 2 * 3600000) } })).toEqual({ when: 'Pushed in 2 hours' });
  });

  test('relative compares a moment with an offset with one in another, and reads ISO text', async () => {
    expect(await resolve('x!: relative(date and time("2026-11-25T14:30:00+02:00"), "2026-11-25T14:30:00Z")\ny!: relative("2026-11-25T14:00:00.000Z", "2026-11-25T14:30:00Z")\n')).toEqual({ x: '2 hours ago', y: '30 minutes ago' });
  });

  test('truncate counts characters, not code units, and drops the space before the ellipsis', async () => {
    expect(await resolve('a!: truncate("😀😀😀😀", 3)\nb!: truncate("one two three", 5)\n')).toEqual({ a: '😀😀…', b: 'one…' });
  });

  test('$functions may not take the name of one', async () => {
    const [problem] = await scripted.validateText('$functions:\n  plural(n)!: n\nx!: plural(1)\n', { file: 'x.yml' });
    expect(problem!.message).toBe('the function "plural" has the name of a built-in function; remove it and call plural(count, word), which is built in, or give it another name');
  });
});

describe('presence and the lenient number', () => {
  test('a count typed by a person, with a default and a floor', async () => {
    const document = await scripted.loadText('$vars:\n  LIMIT: { optional: true }\nlimit!: max(1, floor(presence(number(vars.LIMIT), 200)))\n', { file: 'x.yml' });
    const limit = (LIMIT?: unknown) => document.resolve({ vars: LIMIT === undefined ? {} : { LIMIT } }).limit;
    expect([limit(), limit(''), limit('50'), limit('50 issues'), limit('0'), limit('none'), limit(30)]).toEqual([200, 200, 50, 50, 1, 200, 30]);
  });

  test('number takes its parameters by name, as FEEL names them', async () => {
    expect(await resolve(`a!: 'number(from: "1.000,5", grouping separator: ".", decimal separator: ",")'\nb!: 'number(from: "12 tests")'\n`)).toEqual({ a: 1000.5, b: 12 });
  });

  test('presence keeps the value itself; a wrong separator, or the same for both, gives null', async () => {
    expect(await resolve(`a!: 'presence({}, { x: 1 }).x'\nb!: number("12", 5)\nc!: presence()\nd!: number("1,000.21", ".", ".")\n`)).toEqual({ a: 1, b: null, c: null, d: null });
  });

  test('$functions may not take the name of either', async () => {
    const [problem] = await scripted.validateText('$functions:\n  presence(a)!: a\nx!: presence(1)\n', { file: 'x.yml' });
    expect(problem!.message).toBe('the function "presence" has the name of a built-in function; remove it and call presence(a, b), which is built in, or give it another name');
    expect((await scripted.validateText('$functions:\n  number(a)!: a\nx!: number(1)\n', { file: 'x.yml' }))[0]!.message).toContain('built-in');
  });
});

describe('built-in text functions', () => {
  test('each one, called from a formula and from {{ }}', async () => {
    const result = await resolve(`
title: "  Summer Sale: 50% off!  "
name: order line_items
trimmed!: trim(title)
slug!: slug(title)
snake!: snakecase(name)
kebab!: kebabcase(name)
camel!: camelcase(name)
pascal!: pascalcase(name)
titled!: titlecase(name)
capital!: capitalize(name)
lower!: lowercase("Order ID")
upper!: uppercase(name)
path: /pages/{{ slug(title) }}
`);
    expect(result).toMatchObject({
      trimmed: 'Summer Sale: 50% off!',
      slug: 'summer-sale-50-off',
      snake: 'order_line_items',
      kebab: 'order-line-items',
      camel: 'orderLineItems',
      pascal: 'OrderLineItems',
      titled: 'Order Line Items',
      capital: 'Order line_items',
      lower: 'order id',
      upper: 'ORDER LINE_ITEMS',
      path: '/pages/summer-sale-50-off',
    });
  });

  test('slug keeps a path readable: an issue URL becomes a branch name', async () => {
    const document = await scripted.loadText('$vars:\n  ISSUE_URL: {}\nbranch!: slug(replace(vars.ISSUE_URL, "^[a-z]+://[^/]*|[?#].*$", ""))\n', { file: 'x.yml' });
    expect(document.resolve({ vars: { ISSUE_URL: 'https://github.com/org/Repo/issues/42?x=1' } })).toEqual({ branch: 'org-repo-issues-42' });
  });

  test('anything that is not text gives null, as FEEL built-ins do', async () => {
    expect(await resolve('a!: slug(null)\nb!: snakecase(5)\nc!: trim(null) = null\n')).toEqual({ a: null, b: null, c: true });
  });

  test('a key may have the name of one; the call is still the function', async () => {
    expect(await resolve('title: Summer Sale\nslug!: slug(title)\ncopy!: slug\n')).toEqual({ title: 'Summer Sale', slug: 'summer-sale', copy: 'summer-sale' });
  });

  test('one formula may not read a key and call the built-in of its name', async () => {
    const [problem] = await scripted.validateText('title: Summer Sale\nslug: summer-sale\nok!: slug = slug(title)\n', { file: 'x.yml' });
    expect(problem!.message).toBe('"slug" is read as a key and called as a built-in function in one formula; put the call in a key of its own');
    const rule = '$schema:\n  required: [pages*:Page]\n  Page:\n    required: [slug, title]\n    rules:\n      - valid!: slug = slug(title)\n        message: bad slug\npages:\n  - slug: summer-sale\n    title: Summer Sale\n';
    expect((await scripted.validateText(rule, { file: 'x.yml' }))[0]!.message).toContain('put the call in a key of its own');
  });

  test('$functions and $import may not take the name of one', async () => {
    const [problem] = await scripted.validateText('$functions:\n  slug(text)!: lower case(text)\nx!: slug("A")\n', { file: 'x.yml' });
    expect(problem!.message).toBe('the function "slug" has the name of a built-in function; remove it and call slug(text), which is built in, or give it another name');
    const [spaced] = await scripted.validateText('$functions:\n  snakecase(text):\nx!: snakecase("A")\n', { file: 'x.yml' });
    expect(spaced!.message).toContain('built-in');
  });

  test('a rule of a $schema may call one', async () => {
    const text = (id: string) => `
$schema:
  required: [pages*:Page]
  Page:
    required: [id, title]
    rules:
      - valid!: id = slug(title)
        message: the id must be the slug of the title
pages:
  - id: ${id}
    title: Summer Sale
`;
    expect(await scripted.validateText(text('summer-sale'), { file: 'x.yml' })).toEqual([]);
    expect((await scripted.validateText(text('summer'), { file: 'x.yml' })).map((problem) => problem.message)).toEqual(['the id must be the slug of the title']);
  });
});
