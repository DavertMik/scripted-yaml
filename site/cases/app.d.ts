// The application around the snippets: just enough for `tsc` to check them. It is not shown on the site.

declare module 'express' {
  export interface Request {
    body: Record<string, unknown>;
    path: string;
    team: { id: number; plan: string; features: Features };
    routeGroup: string | null;
    user: User;
  }
  export interface Response {
    status(code: number): Response;
    send(body: string): void;
    json(body: unknown): void;
    end(): void;
    render(view: string, data: unknown): void;
  }
  export type NextFunction = () => void;
  type Handler = (req: Request, res: Response) => void | Promise<void>;
  interface Router {
    get(path: string, handler: Handler): void;
    post(path: string, handler: Handler): void;
  }
  const express: { Router(): Router };
  export default express;
}

interface User {
  id: number;
  email: string;
  phone: string | null;
  role: string;
  owner: boolean;
  sms_receipts: boolean;
}
interface Features {
  reports: boolean;
}
interface Invoice {
  number: string;
  amount: number;
  currency: string;
}
interface Post {
  user_id: number;
  status: string;
}
interface MenuItem {
  label: string;
  path?: string;
  items?: MenuItem[];
}
type OrderState = 'draft' | 'paid' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';
type OrderEvent = 'pay' | 'ship' | 'deliver' | 'cancel' | 'return';
interface Order {
  id: number;
  state: OrderState;
  total: number;
  in_stock: boolean;
  save(): Promise<void>;
}
interface Job {
  readonly name: string;
}
declare class SendReceipt implements Job {
  constructor(orderId: number);
  readonly name: string;
}
declare class RefundPayment implements Job {
  constructor(orderId: number);
  readonly name: string;
}
declare class WriteAudit implements Job {
  constructor(orderId: number, event: string);
  readonly name: string;
}
declare class Conflict extends Error {}

declare const counter: { hit(key: string): { minute: number; day: number } };
declare const accounts: { create(values: Record<string, unknown>): Promise<void> };
declare const mailer: { send(to: string, subject: string, data: unknown): Promise<void> };
declare const sms: { send(to: string, text: string): Promise<void> };
declare const queue: { dispatch(job: Job): Promise<void> };
declare const carts: { current(req: unknown): Promise<{ subtotal: number }> };
declare const customers: { of(user: User): Promise<{ orders: unknown[]; tags: string[] }> };
