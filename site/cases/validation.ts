// src/routes/signup.ts
import express from 'express';
import { ScriptedYaml } from 'scripted-yaml';

const signup = await new ScriptedYaml().load('rules/forms/signup.yml');
export const router = express.Router();

// the empty form: fields, labels and tooltips for the client to draw
router.get('/signup/form', (_req, res) => {
  res.json(signup.resolve({ vars: {} }));
});

// the same file checks what was sent: one error per field at most, then the rules across fields
router.post('/signup', async (req, res) => {
  const form = signup.resolve({ vars: { values: req.body } });
  if (!form.valid) {
    res.status(422).json({ errors: form.errors });
    return;
  }
  await accounts.create(req.body);
  res.status(201).end();
});
