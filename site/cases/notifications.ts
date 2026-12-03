// src/notifications/invoice-paid.ts
import { ScriptedYaml } from 'scripted-yaml';

interface InvoiceRules {
  channels: { name: 'mail' | 'sms' }[];
  subject: string;
  sms: string;
}

const invoicePaid = await new ScriptedYaml().load('rules/notifications/invoice-paid.yml');

export async function notifyInvoicePaid(user: User, invoice: Invoice) {
  const rules: InvoiceRules = invoicePaid.resolve({ vars: { user, invoice } });
  for (const channel of rules.channels) {
    if (channel.name === 'mail') await mailer.send(user.email, rules.subject, { invoice });
    if (channel.name === 'sms' && user.phone) await sms.send(user.phone, rules.sms);
  }
}
