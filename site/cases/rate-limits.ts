// src/middleware/rate-limit.ts
import type { NextFunction, Request, Response } from 'express';
import { ScriptedYaml } from 'scripted-yaml';

interface Limits {
  per_minute: number;
  per_day: number | null;
  bucket: string;
}

// load once: the file is checked here, and each request only resolves it
const rules = await new ScriptedYaml().load('rules/rate-limits.yml');

export function rateLimit(req: Request, res: Response, next: NextFunction) {
  const team = req.team;
  const vars = { plan: team.plan, route: req.routeGroup };
  const limits: Limits = rules.resolve({ vars });

  const used = counter.hit(`${limits.bucket}:team:${team.id}`);
  const overDay = limits.per_day !== null && used.day > limits.per_day;
  if (used.minute > limits.per_minute || overDay) {
    res.status(429).send('Too many requests');
    return;
  }
  next();
}
