// Builds the site into _site/: `bun run site`.
// Every case is two real files, site/cases/<id>.yml (or an example of the repo) and site/cases/<id>.ts.
// The build fails when a YAML file has a problem, a TypeScript snippet does not type-check, or the demo does not bundle.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScriptedYaml } from '../src/index.ts';

const root = join(import.meta.dir, '..');
const here = import.meta.dir;
const out = join(root, '_site');

interface Case {
  id: string;
  /** The label in the header's section list. */
  nav: string;
  title: string;
  /** What can change in the file without touching the code. HTML. */
  live: string;
  /** The YAML, from the repo root: a file of site/cases/ or an example. */
  yaml: string;
  /** The name the YAML goes by in the app, shown over it. */
  file: string;
  demo?: boolean;
  /** The label over the TypeScript, when it is not the code that applies the rules. */
  tsLabel?: string;
}

const cases: Case[] = [
  {
    id: 'rate-limits',
    nav: 'Rate limits',
    title: 'Rate limits per plan and route',
    live: 'Limits per plan, which routes get a smaller share, bucket names. Tune them under load in one file.',
    yaml: 'site/cases/rate-limits.yml',
    file: 'rules/rate-limits.yml',
  },
  {
    id: 'validation',
    nav: 'Forms',
    title: 'A form and its validation, from one file',
    live: 'Fields, labels, tooltips, which fields a plan needs, limits, the messages. The server checks with the same file the client draws the form from.',
    yaml: 'site/cases/validation.yml',
    file: 'rules/forms/signup.yml',
  },
  {
    id: 'notifications',
    nav: 'Notifications',
    title: 'Which channels a notification takes, and its texts',
    live: 'Who gets an SMS, the threshold for a large invoice, the subject and the SMS text.',
    yaml: 'site/cases/notifications.yml',
    file: 'rules/notifications/invoice-paid.yml',
  },
  {
    id: 'authorization',
    nav: 'Authorization',
    title: 'Authorization policies',
    live: 'Who may update, publish or delete, and the message a denied user sees. Anything but <code>true</code> denies.',
    yaml: 'site/cases/authorization.yml',
    file: 'rules/policies/posts.yml',
  },
  {
    id: 'order-states',
    nav: 'Order states',
    title: 'Order processing as a state machine',
    live: 'Events, the states they start from and lead to, their guards, and the jobs on an event or on entering a state. One call gives the state to save, the events allowed now and the jobs to dispatch.',
    yaml: 'examples/order-states.yml',
    file: 'rules/order-states.yml',
    demo: true,
  },
  {
    id: 'order-spec',
    nav: 'Order spec',
    title: 'The same order, as a formal spec',
    live: 'What must never break, whatever the order of clicks: nothing ships unpaid, money goes back at most once. <code>scripted-yaml test</code> checks it in every state the actions reach, and a test follows every path on the state machine above.',
    yaml: 'examples/order-spec.yml',
    file: 'rules/order-spec.yml',
    tsLabel: 'The state machine, tested against the spec',
  },
  {
    id: 'pricing',
    nav: 'Pricing',
    title: 'Pricing, discounts and shipping options',
    live: 'Who counts as VIP, discount rates and thresholds, the free-shipping limit, which options a customer sees, the message.',
    yaml: 'examples/discounts.yml',
    file: 'rules/shop/discounts.yml',
  },
  {
    id: 'navigation',
    nav: 'Navigation',
    title: 'A navigation menu for each user',
    live: 'Menu items, who sees them, which feature flag shows a section. The bundled <code>navigation-ui</code> template gives the active item and the breadcrumbs.',
    yaml: 'site/cases/navigation.yml',
    file: 'rules/ui/navigation.yml',
  },
];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// 1. Every YAML file validates.
const scripted = new ScriptedYaml();
for (const item of cases) {
  const problems = scripted.validate(join(root, item.yaml));
  if (problems.length > 0) fail(`${item.yaml} has problems:\n${problems.map(String).join('\n')}`);
}

// 2. Every TypeScript snippet type-checks against the library.
const tsc = Bun.spawnSync(['bunx', 'tsc', '-p', join(here, 'tsconfig.json'), '--noEmit'], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
if (tsc.exitCode !== 0) fail(`the snippets do not type-check:\n${tsc.stdout.toString()}${tsc.stderr.toString()}`);

/** Runs the CLI on a file of this text, in a folder of its own, as `scripted-yaml <command> <name>`. */
function run(name: string, text: string, ...command: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'sy-site-'));
  writeFileSync(join(dir, name), `${text}\n`);
  const result = Bun.spawnSync(['bun', join(root, 'src/cli.ts'), ...(command.length ? command : ['test']), name], { cwd: dir, stdout: 'pipe', stderr: 'pipe' });
  rmSync(dir, { recursive: true, force: true });
  return { code: result.exitCode, out: result.stdout.toString().trimEnd() };
}

// 3. The tests section: examples/access.yml as written and after a careless edit, and what
//    `scripted-yaml test` prints for each, run now. The edit must break a property and no example.
const testing = (() => {
  const yaml = readFileSync(join(root, 'examples/access.yml'), 'utf8').trimEnd();
  const careful = 'invite!: manager and vars.plan = "team"';
  if (!yaml.includes(careful)) fail('examples/access.yml lost the invite rule the tests section edits');
  const careless = yaml.replace(careful, 'invite!: vars.plan = "team"');
  const passing = run('access.yml', yaml);
  const failing = run('access.yml', careless);
  if (passing.code !== 0) fail(`examples/access.yml: its tests fail:\n${passing.out}`);
  const fails = failing.out.split('\n').filter((line) => line.startsWith('FAIL'));
  if (failing.code !== 1 || fails.length !== 1 || !fails[0]!.includes('cases)')) fail(`the careless edit should break one property and no example:\n${failing.out}`);
  return { yaml, careless, passing: passing.out, failing: failing.out };
})();

// 4. The formal specs section: examples/checkout.yml as written and with a careless guard, what
//    `scripted-yaml test` prints for each, and the file exported as TLA+. The guard must break an invariant.
const formal = (() => {
  const yaml = readFileSync(join(root, 'examples/checkout.yml'), 'utf8').trimEnd();
  const careful = '    when!: state.status = "pending"\n    set:\n      status: paid';
  if (!yaml.includes(careful)) fail('examples/checkout.yml lost the settle guard the formal specs section edits');
  const careless = yaml.replace(careful, careful.replace('= "pending"', '!= "refunded"'));
  const passing = run('checkout.yml', yaml);
  const failing = run('checkout.yml', careless);
  const tla = run('checkout.yml', yaml, 'export', 'tla');
  if (passing.code !== 0) fail(`examples/checkout.yml: its spec fails:\n${passing.out}`);
  if (failing.code !== 1 || !failing.out.includes('shortest way there: settle -> settle')) fail(`the careless guard should let a payment settle twice:\n${failing.out}`);
  if (tla.code !== 0 || !tla.out.startsWith('---- MODULE checkout ----')) fail(`examples/checkout.yml does not export to TLA+:\n${tla.out}`);
  return { yaml, careless, passing: passing.out, failing: failing.out, tla: tla.out };
})();

// 5. The page, the images and the demo.
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'images'), { recursive: true });
const data = cases.map((item) => ({
  id: item.id,
  nav: item.nav,
  title: item.title,
  live: item.live,
  file: item.file,
  tsFile: (readFileSync(join(here, 'cases', `${item.id}.ts`), 'utf8').match(/^\/\/ (\S+)/) ?? [])[1] ?? '',
  yaml: readFileSync(join(root, item.yaml), 'utf8').trimEnd(),
  ts: readFileSync(join(here, 'cases', `${item.id}.ts`), 'utf8').trimEnd(),
  demo: item.demo ?? false,
  tsLabel: item.tsLabel ?? null,
}));
const page = readFileSync(join(here, 'index.html'), 'utf8');
for (const marker of ['/*CASES*/[]', '/*TESTING*/null', '/*FORMAL*/null']) if (!page.includes(marker)) fail(`site/index.html lost its ${marker} marker`);
// `</` inside a script would end it: escape it in the data.
const script = (value: unknown) => JSON.stringify(value).replaceAll('</', '<\\/');
writeFileSync(join(out, 'index.html'), page.replace('/*CASES*/[]', () => script(data)).replace('/*TESTING*/null', () => script(testing)).replace('/*FORMAL*/null', () => script(formal)));
for (const image of ['spec-and-agent.svg', 'rules-define-code.svg', 'tests-inside-the-spec.svg']) cpSync(join(root, 'docs/images', image), join(out, 'images', image));
writeFileSync(join(out, '.nojekyll'), '');

const bundle = await Bun.build({ entrypoints: [join(here, 'demo.ts')], outdir: out, target: 'browser', minify: true, naming: 'demo.js' });
if (!bundle.success) fail(`the demo does not bundle:\n${bundle.logs.map(String).join('\n')}`);

console.log(`_site/: ${cases.length} cases, every YAML file valid, every snippet type-checked, the tests and formal specs sections run, demo bundled`);
