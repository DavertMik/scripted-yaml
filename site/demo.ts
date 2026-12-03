// The order state machine of the page, run by the library itself in the browser: `bun site/build.ts`
// bundles this file with scripted-yaml/core, the bundled template and examples/order-states.yml.
import machineText from '../examples/order-states.yml' with { type: 'text' };
import { Files, type FileText, ScriptedYaml } from '../src/core.ts';
import templateText from '../templates/state-machine.yml' with { type: 'text' };

/** The one file the example extends: the template, as the package ships it. */
class TemplateFiles extends Files {
  read(path: string): FileText | undefined {
    return path === 'scripted-yaml/state-machine' ? { file: path, text: templateText } : undefined;
  }
}

const machine = new ScriptedYaml({ files: new TemplateFiles() }).loadTextSync(machineText, { file: 'order-states.yml' });

// each declared function builds a job; here a job is its name
const functions = {
  sendReceipt: () => 'sendReceipt',
  refundPayment: () => 'refundPayment',
  audit: (_order: unknown, event: string) => `audit(${event})`,
};

interface Result {
  event: string | null;
  from: string;
  to: string;
  moved: boolean;
  allowed: string[];
  final: boolean;
  effects: string[];
  error: string | null;
  states: string[];
  events: Record<string, unknown>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let state = 'draft';
let last: Result | undefined;

function order() {
  return { total: $<HTMLInputElement>('sm-total').checked ? 50 : 0, in_stock: $<HTMLInputElement>('sm-stock').checked };
}

function resolve(event?: string): Result {
  return machine.resolve({ vars: { state, event, order: order() }, functions });
}

const show = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? `[${value.join(', ')}]` : String(value));
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function draw() {
  const now = resolve();
  const events = Object.keys(now.events).filter((name) => name !== '_any');
  $('sm-states').innerHTML = now.states.map((name) => `<span class="st${name === state ? ' on' : ''}">${name}</span>`).join('');
  $('sm-events').innerHTML =
    events.map((name) => `<button data-ev="${name}"${now.allowed.includes(name) ? '' : ' disabled'}>${name}</button>`).join('') +
    '<button data-ev="reset">Reset</button>';
  const result = last ?? now;
  const keys: (keyof Result)[] = ['event', 'from', 'to', 'moved', 'allowed', 'final', 'effects', 'error'];
  $('sm-out').innerHTML = keys.map((key) => `<div><b>${key}</b>: ${escape(show(result[key]))}</div>`).join('');
}

const root = $('sm');
if (root) {
  root.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-ev]');
    if (!button) return;
    const name = button.dataset.ev as string;
    if (name === 'reset') {
      state = 'draft';
      last = undefined;
    } else {
      last = resolve(name);
      state = last.to;
    }
    draw();
  });
  root.addEventListener('change', () => {
    last = undefined;
    draw();
  });
  draw();
}
