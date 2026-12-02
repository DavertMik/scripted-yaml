// examples/order-states.yml is a state machine on the bundled template `scripted-yaml/state-machine`.
// Here an application drives it, and the schema is shown to catch a broken machine before it runs.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Document, ScriptedYaml } from '../src/index';

const path = join(import.meta.dir, '../examples/order-states.yml');
const text = readFileSync(path, 'utf8');

interface Order {
  total: number;
  in_stock: boolean;
}

/** A job of the application, as a declared function of the file builds it. The application dispatches it later. */
class Job {
  constructor(
    readonly name: string,
    readonly order: Order,
  ) {}
}

/** The functions the file declares under `$functions`: each builds a job and does nothing else. */
const functions = {
  sendReceipt: (order: Order) => new Job('sendReceipt', order),
  refundPayment: (order: Order) => new Job('refundPayment', order),
  audit: (order: Order, _event: string) => new Job('audit', order),
};

/** The application's side: it keeps the state, asks the file what an event does, stores the new state, then dispatches the jobs. */
class OrderMachine {
  private static readonly scripted = new ScriptedYaml();
  private static readonly document: Promise<Document> = OrderMachine.scripted.load(path);
  readonly ran: string[] = [];
  state = 'draft';

  constructor(readonly order: Order) {}

  async look(event?: string) {
    return (await OrderMachine.document).resolve({ vars: { state: this.state, event, order: this.order }, functions });
  }

  async send(event: string): Promise<string> {
    const result = await this.look(event);
    if (result.error !== null) throw new Error(result.error);
    this.state = result.next;
    for (const job of result.effects as Job[]) this.ran.push(job.name);
    return this.state;
  }
}

describe('a state machine in a file', () => {
  test('the file has no problems', async () => {
    expect(await new ScriptedYaml().validate(path)).toEqual([]);
  });

  test('what the README shows for a draft order of 50 and the event pay', async () => {
    const { states, on, ...result } = await new OrderMachine({ total: 50, in_stock: true }).look('pay');
    expect(Object.keys(states)).toEqual(['draft', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded']);
    expect(Object.keys(on)).toEqual(['paid', 'refunded', '_']);
    expect(on._).toEqual(new Job('audit', { total: 50, in_stock: true }));
    expect(result).toEqual({
      current: 'draft',
      here: { pay: 'paid', cancel: 'cancelled' },
      allowed: ['pay', 'cancel'],
      changed: true,
      next: 'paid',
      final: false,
      effects: [new Job('sendReceipt', { total: 50, in_stock: true }), new Job('audit', { total: 50, in_stock: true })],
      error: null,
    });
  });

  test('without a state the machine is in its first one', async () => {
    const result = (await new ScriptedYaml().load(path)).resolve({ vars: { order: { total: 50, in_stock: true } }, functions });
    expect(result).toMatchObject({ current: 'draft', allowed: ['pay', 'cancel'] });
  });

  test('an order walks from draft to delivered, and the effects of each step are handed over', async () => {
    const machine = new OrderMachine({ total: 50, in_stock: true });
    expect(await machine.send('pay')).toBe('paid');
    expect(await machine.send('ship')).toBe('shipped');
    expect(await machine.send('deliver')).toBe('delivered');
    expect(machine.ran).toEqual(['sendReceipt', 'audit', 'audit', 'audit']);
    const end = await machine.look();
    expect(end.final).toBe(true);
    expect(end.allowed).toEqual([]);
  });

  test('an event the state does not take is refused: the state stays and nothing runs', async () => {
    const machine = new OrderMachine({ total: 50, in_stock: true });
    await expect(machine.send('ship')).rejects.toThrow('Cannot ship from draft');
    expect(machine.state).toBe('draft');
    expect(machine.ran).toEqual([]);
  });

  test('a guard removes a transition: an empty order cannot be paid, a paid one out of stock cannot ship', async () => {
    const empty = new OrderMachine({ total: 0, in_stock: true });
    expect((await empty.look()).allowed).toEqual(['cancel']);
    await expect(empty.send('pay')).rejects.toThrow('Cannot pay from draft');

    const waiting = new OrderMachine({ total: 50, in_stock: false });
    await waiting.send('pay');
    expect((await waiting.look()).allowed).toEqual(['cancel']);
    await expect(waiting.send('ship')).rejects.toThrow('Cannot ship from paid');
  });

  test('cancelling refunds only what was paid', async () => {
    const draft = new OrderMachine({ total: 50, in_stock: true });
    expect(await draft.send('cancel')).toBe('cancelled');
    expect(draft.ran).toEqual(['audit']);

    const paid = new OrderMachine({ total: 50, in_stock: true });
    await paid.send('pay');
    expect(await paid.send('cancel')).toBe('refunded');
    expect(paid.ran).toContain('refundPayment');
  });

  test('without an event the file only tells what may happen', async () => {
    const result = await new OrderMachine({ total: 50, in_stock: true }).look();
    expect(result).toMatchObject({ allowed: ['pay', 'cancel'], changed: false, next: 'draft', error: null, effects: [] });
  });

  test('every state is reached from the first one', async () => {
    const { states } = await new OrderMachine({ total: 50, in_stock: true }).look();
    const reached = new Set<string>(['draft', ...Object.values(states).flatMap((events) => Object.values(events ?? {}) as string[])]);
    expect([...reached].sort()).toEqual(Object.keys(states).sort());
  });
});

describe('validation of a state machine', () => {
  const scripted = new ScriptedYaml();
  const problems = async (changed: string) => (await scripted.validateText(changed, { file: 'order-states.yml' })).map((problem) => `${problem.severity} ${problem}`);

  test('an event that leads to a state that does not exist: resolve refuses the machine', async () => {
    const changed = text.replace('deliver: delivered', 'deliver: delivred');
    const document = await scripted.loadText(changed, { file: 'order-states.yml' });
    expect(() => document.resolve({ vars: { order: { total: 50, in_stock: true } }, functions })).toThrow('An event leads to a state that is not under states');
  });

  test('a state without its events is final, not an error', async () => {
    const changed = text.replace('  shipped:\n    deliver: delivered\n    return: refunded\n', '  shipped:\n');
    expect(changed).not.toBe(text);
    expect(await problems(changed)).toEqual([]);
  });

  test('a guard that reads a name the file does not have', async () => {
    const [problem] = await problems(text.replace('if vars.order.in_stock', 'if in_stock'));
    expect(problem).toContain('unknown name "in_stock"');
  });

  test('a guard that gives a state that does not exist: validate cannot know, resolve refuses', async () => {
    const changed = text.replace('then "shipped"', 'then "shiped"');
    expect(await problems(changed)).toEqual([]);
    const document = await scripted.loadText(changed, { file: 'order-states.yml' });
    expect(() => document.resolve({ vars: { state: 'paid', order: { total: 50, in_stock: true } }, functions })).toThrow('An event leads to a state that is not under states');
    expect(document.resolve({ vars: { state: 'paid', order: { total: 50, in_stock: false } }, functions })).toMatchObject({ allowed: ['cancel'] });
  });
});
