// src/orders/fire.ts
import { ScriptedYaml } from 'scripted-yaml';

interface Machine {
  to: OrderState; // the state to save; the state now when the event is refused
  allowed: OrderEvent[];
  error: string | null;
  effects: Job[]; // the jobs the declared functions built
}

const orderStates = await new ScriptedYaml().load('rules/order-states.yml');

// the functions the file declares: each builds a job and does nothing else
const functions = {
  sendReceipt: (order: Order) => new SendReceipt(order.id),
  refundPayment: (order: Order) => new RefundPayment(order.id),
  audit: (order: Order, event: string) => new WriteAudit(order.id, event),
};

export async function fire(order: Order, event: OrderEvent) {
  const vars = { state: order.state, event, order };
  const machine: Machine = orderStates.resolve({ vars, functions });
  if (machine.error) throw new Conflict(machine.error); // "Cannot ship from draft"
  order.state = machine.to;
  await order.save();
  for (const job of machine.effects) await queue.dispatch(job);
}

// the buttons on the order page: the same file, without an event
export function actions(order: Order): OrderEvent[] {
  const vars = { state: order.state, order };
  const machine: Machine = orderStates.resolve({ vars, functions });
  return machine.allowed;
}
