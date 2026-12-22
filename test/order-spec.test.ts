// examples/order-states.yml follows the formal spec examples/order-spec.yml: every event in every state.
// The site shows the same test, in site/cases/order-spec.ts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ScriptedYaml } from '../src/index';

const root = join(import.meta.dir, '..');
const scripted = new ScriptedYaml();
const functions = { sendReceipt: () => 'receipt', refundPayment: () => 'refund', audit: () => null };
const order = { total: 100, in_stock: true };

async function check(machineText: string) {
  const spec = (await scripted.load(join(root, 'examples/order-spec.yml'))).model();
  const machine = await scripted.loadText(machineText, { file: join(root, 'examples/order-states.yml') });
  for (const events of spec.explore().paths) {
    const app = { status: 'draft', charged: false, refunds: 0 };
    let state = spec.start;
    for (const event of events) {
      const fired = machine.resolve({ vars: { state: app.status, event, order }, functions });
      if (fired.moved !== spec.can(state, event)) return `${events.join(' -> ')}: ${event} ${fired.moved ? 'happened' : 'was refused'}`;
      if (fired.moved) {
        app.status = fired.to;
        app.charged ||= event === 'pay';
        app.refunds += fired.effects.filter((job: string) => job === 'refund').length;
        state = spec.next(state, event);
      }
      expect(state).toEqual(app);
    }
  }
  return 'follows';
}

describe('examples/order-spec.yml', () => {
  const machine = readFileSync(join(root, 'examples/order-states.yml'), 'utf8');

  test('its own invariants hold in every reachable state', async () => {
    const results = (await scripted.load(join(root, 'examples/order-spec.yml'))).test();
    expect(results.map((result) => result.passed)).toEqual(results.map(() => true));
  });

  test('the state machine of order-states.yml follows it', async () => {
    expect(await check(machine)).toBe('follows');
  });

  test('a machine that cancels a shipped order does not', async () => {
    const careless = machine.replace('  cancel:\n    from(draft): cancelled', '  cancel:\n    from(draft): cancelled\n    from(shipped): refunded');
    expect(careless).not.toBe(machine);
    expect(await check(careless)).toBe('pay -> ship -> cancel: cancel happened');
  });

  test('the site shows this test', () => {
    const shown = readFileSync(join(root, 'site/cases/order-spec.ts'), 'utf8');
    expect(shown).toContain("app.refunds += fired.effects.filter((job: string) => job === 'refund').length;");
  });
});
