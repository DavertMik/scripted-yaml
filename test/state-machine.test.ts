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
    this.state = result.to;
    for (const job of result.effects as Job[]) this.ran.push(job.name);
    return this.state;
  }
}

describe('a state machine in a file', () => {
  const order = { total: 50, in_stock: true };

  test('the file has no problems', async () => {
    expect(await new ScriptedYaml().validate(path)).toEqual([]);
  });

  test('what the README shows for a draft order of 50 and the event pay', async () => {
    const result = await new OrderMachine(order).look('pay');
    expect(result.states).toEqual(['draft', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded']);
    expect(Object.keys(result.events)).toEqual(['pay', 'ship', 'deliver', 'cancel', 'return', '_any']);
    expect(result).toMatchObject({
      event: 'pay',
      from: 'draft',
      to: 'paid',
      moved: true,
      allowed: ['pay', 'cancel'],
      final: false,
      effects: [new Job('audit', order), new Job('sendReceipt', order)],
      error: null,
    });
  });

  test('without a state the machine is in its first one', async () => {
    const result = (await new ScriptedYaml().load(path)).resolve({ vars: { order }, functions });
    expect(result).toMatchObject({ from: 'draft', to: 'draft', allowed: ['pay', 'cancel'] });
  });

  test('an order walks from draft to delivered, and the jobs of each step are handed over', async () => {
    const machine = new OrderMachine(order);
    expect(await machine.send('pay')).toBe('paid');
    expect(await machine.send('ship')).toBe('shipped');
    expect(await machine.send('deliver')).toBe('delivered');
    expect(machine.ran).toEqual(['audit', 'sendReceipt', 'audit', 'audit']);
    const end = await machine.look();
    expect(end.final).toBe(true);
    expect(end.allowed).toEqual([]);
  });

  test('an event the state does not take is refused: the state stays and nothing runs', async () => {
    const machine = new OrderMachine(order);
    await expect(machine.send('ship')).rejects.toThrow('Cannot ship from draft');
    await expect(machine.send('teleport')).rejects.toThrow('Cannot teleport from draft');
    expect(machine.state).toBe('draft');
    expect(machine.ran).toEqual([]);
  });

  test('a guard removes an event: an empty order cannot be paid, a paid one out of stock cannot ship', async () => {
    const empty = new OrderMachine({ total: 0, in_stock: true });
    expect((await empty.look()).allowed).toEqual(['cancel']);
    await expect(empty.send('pay')).rejects.toThrow('Cannot pay from draft');

    const waiting = new OrderMachine({ total: 50, in_stock: false });
    await waiting.send('pay');
    expect((await waiting.look()).allowed).toEqual(['cancel']);
    await expect(waiting.send('ship')).rejects.toThrow('Cannot ship from paid');
  });

  test('a guard that gives null stops the event, as false does', async () => {
    const unknown = new OrderMachine({ total: 50, in_stock: null as unknown as boolean });
    await unknown.send('pay');
    await expect(unknown.send('ship')).rejects.toThrow('Cannot ship from paid');
  });

  test('one event leads to different states from different states: cancelling refunds only what was paid', async () => {
    const draft = new OrderMachine(order);
    expect(await draft.send('cancel')).toBe('cancelled');
    expect(draft.ran).toEqual(['audit']);

    const paid = new OrderMachine(order);
    await paid.send('pay');
    expect(await paid.send('cancel')).toBe('refunded');
    expect(paid.ran).toEqual(['audit', 'sendReceipt', 'audit', 'refundPayment']);
  });

  test('without an event the file only tells what may happen', async () => {
    const result = await new OrderMachine(order).look();
    expect(result).toMatchObject({ event: null, allowed: ['pay', 'cancel'], moved: false, to: 'draft', error: null, effects: [] });
  });
});

describe('enter, exit, from(*) and an event to the same state', () => {
  const scripted = new ScriptedYaml();
  const machine = `$extends: scripted-yaml/state-machine
states: [draft, open, merged, closed]
events:
  submit:
    from(draft): open
  comment:
    from(open): open
    do!: '"commented"'
  merge:
    from(open): merged
  close:
    from(*): closed
  reopen:
    from(closed): open
  _any:
    do!: if event = null then null else "saw " + event
enter:
  open!: '"enter " + to'
  _any!: '"entered"'
exit:
  open!: '"exit " + from'
`;
  const resolve = async (state: string, event?: string) => (await scripted.loadText(machine, { file: 'pr.yml' })).resolve({ vars: { state, event } });

  test('the file has no problems', async () => {
    expect(await scripted.validateText(machine, { file: 'pr.yml' })).toEqual([]);
  });

  test('the jobs come as: exit the old state, the event, every event, enter the new state', async () => {
    expect((await resolve('open', 'close')).effects).toEqual(['exit open', 'saw close', 'entered']);
    expect((await resolve('closed', 'reopen')).effects).toEqual(['saw reopen', 'enter open', 'entered']);
  });

  test('an event from a state to itself runs only its own jobs: no exit, no enter', async () => {
    expect(await resolve('open', 'comment')).toMatchObject({ to: 'open', moved: true, effects: ['commented', 'saw comment'] });
  });

  test('from(*) covers every state that is not final, but the one the event leads to', async () => {
    expect((await resolve('draft')).allowed).toEqual(['submit', 'close']);
    expect((await resolve('closed')).allowed).toEqual(['reopen']);
    expect(await resolve('merged')).toMatchObject({ allowed: [], final: true });
    expect((await resolve('merged', 'close')).error).toBe('Cannot close from merged');
  });

  test('`_any` is not an event of its own', async () => {
    expect((await resolve('open', '_any')).error).toBe('Cannot _any from open');
  });

  test('a formula under events cannot read `to`: it is what decides `to`', async () => {
    const [problem] = await scripted.validateText(machine.replace(`do!: '"commented"'`, 'do!: to'), { file: 'pr.yml' });
    expect(String(problem)).toContain('reads itself');
  });
});

describe('an event that keeps the state: `_same`', () => {
  const scripted = new ScriptedYaml();
  const machine = `$extends: scripted-yaml/state-machine
states: [queued, running, passed, failed, deleted]
events:
  start:
    from(queued): running
  fail:
    from(queued, running): failed
  pass:
    from(running): passed
  delete:
    from(passed, failed): deleted
  edit:
    from(passed, failed): _same
    do!: '"edit"'
  save:
    from(*): _same
exit:
  _any!: '"exit " + from'
`;
  const resolve = async (state: string, event?: string) => (await scripted.loadText(machine, { file: 'runs.yml' })).resolve({ vars: { state, event } });

  test('the file has no problems', async () => {
    expect(await scripted.validateText(machine, { file: 'runs.yml' })).toEqual([]);
  });

  test('one line keeps each state it names: no exit, no enter', async () => {
    expect(await resolve('failed', 'edit')).toMatchObject({ to: 'failed', moved: true, effects: ['edit'], error: null });
    expect(await resolve('passed', 'edit')).toMatchObject({ to: 'passed', moved: true });
    expect((await resolve('running', 'edit')).error).toBe('Cannot edit from running');
  });

  test('from(*): _same keeps every state that is not final', async () => {
    for (const state of ['queued', 'running', 'passed', 'failed']) expect(await resolve(state, 'save')).toMatchObject({ to: state, moved: true });
    expect(await resolve('deleted')).toMatchObject({ allowed: [], final: true });
  });

  test('`from(passed, failed)!: from` keeps the state too, as a formula; `from(*)!: from` matches nothing', async () => {
    const formula = machine.replace('from(passed, failed): _same', 'from(passed, failed)!: from');
    const document = await scripted.loadText(formula, { file: 'runs.yml' });
    expect(document.resolve({ vars: { state: 'failed', event: 'edit' } })).toMatchObject({ to: 'failed', moved: true, effects: ['edit'] });
    const star = await scripted.loadText(machine.replace('from(*): _same', 'from(*)!: from'), { file: 'runs.yml' });
    expect(star.resolve({ vars: { state: 'queued', event: 'save' } }).error).toBe('Cannot save from queued');
  });

  test('a line that keeps the state does not make it a state to leave', async () => {
    const kept = machine.replace('  delete:\n    from(passed, failed): deleted\n', '');
    const document = await scripted.loadText(kept, { file: 'runs.yml' });
    expect(document.resolve({ vars: { state: 'passed' } })).toMatchObject({ allowed: ['edit'], final: true });
  });
});

describe('validation of a state machine', () => {
  const scripted = new ScriptedYaml();
  const vars = { order: { total: 50, in_stock: true } };
  const refused = async (changed: string, message: string) => {
    expect(changed).not.toBe(text);
    const document = await scripted.loadText(changed, { file: 'order-states.yml' });
    expect(() => document.resolve({ vars, functions })).toThrow(message);
  };

  test('an event that leads to a state that does not exist', async () => {
    await refused(text.replace('from(shipped): delivered', 'from(shipped): delivred'), 'An event leads to a state that is not under states');
  });

  test('an event that starts from a state that does not exist', async () => {
    await refused(text.replace('from(paid): shipped', 'from(payed): shipped'), 'An event starts from a state that is not under states');
  });

  test('enter names a state that does not exist', async () => {
    await refused(text.replace('  refunded!: refundPayment', '  refundd!: refundPayment'), 'enter and exit name a state that is not under states');
  });

  test('a guard that reads a name the file does not have', async () => {
    const [problem] = await scripted.validateText(text.replace('when!: vars.order.in_stock', 'when!: in_stock'), { file: 'order-states.yml' });
    expect(String(problem)).toContain('unknown name "in_stock"');
  });
});
