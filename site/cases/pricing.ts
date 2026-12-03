// src/routes/checkout.ts
import express from 'express';
import { ScriptedYaml } from 'scripted-yaml';

interface Checkout {
  is_vip: boolean;
  discount: { $value: number; note: string };
  to_pay: number;
  shipping: { name: string; price: number }[];
  message: string;
}

const discounts = await new ScriptedYaml().load('rules/shop/discounts.yml');
export const router = express.Router();

router.get('/checkout', async (req, res) => {
  const cart = await carts.current(req);
  const customer = await customers.of(req.user);

  const price: Checkout = discounts.resolve({ vars: { cart, customer } });
  // a cart of 240 for a vip customer: to_pay 225, Standard free, Express offered
  res.render('checkout', price);
});
