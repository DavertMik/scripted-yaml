// test/order-states.test.ts
import { expect, test } from 'bun:test';
import { ScriptedYaml } from 'scripted-yaml';

const scripted = new ScriptedYaml();
const spec = (await scripted.load('rules/order-spec.yml')).model();
const machine = await scripted.load('rules/order-states.yml');

// the jobs, as names: the test reads which ones the machine asks for
const functions = { sendReceipt: () => 'receipt', refundPayment: () => 'refund', audit: () => null };
const order = { total: 100, in_stock: true };

// fires the events on the state machine and on the spec, and compares them after each
function follow(events: string[]) {
  const app = { status: 'draft', charged: false, refunds: 0 };
  let state = spec.start;
  for (const event of events) {
    const fired = machine.resolve({ vars: { state: app.status, event, order }, functions });
    expect(fired.moved, `${events.join(' -> ')}: may ${event} happen?`).toBe(spec.can(state, event));
    if (fired.moved) {
      app.status = fired.to;
      app.charged ||= event === 'pay';
      app.refunds += fired.effects.filter((job: string) => job === 'refund').length;
      state = spec.next(state, event);
    }
    expect(state).toEqual(app);
  }
}

test('the state machine follows the spec: every event in every state', () => {
  for (const path of spec.explore().paths) follow(path);
});
