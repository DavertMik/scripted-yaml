// src/policies/posts.ts
import { ScriptedYaml } from 'scripted-yaml';

type Ability = 'update' | 'publish' | 'delete';

interface Rule {
  $value: boolean | null; // FEEL can give null: null denies
  message: string;
}
type Policies = { abilities: Record<string, Rule | undefined> };

const posts = await new ScriptedYaml().load('rules/policies/posts.yml');

export function authorize(user: User, post: Post, ability: Ability) {
  const { abilities }: Policies = posts.resolve({ vars: { user, post } });
  const rule = abilities[ability];
  if (!rule) return { allowed: false, message: 'No rule for this action.' };
  return { allowed: rule.$value === true, message: rule.message };
}

// in a route: anything but true denies
// const { allowed, message } = authorize(req.user, post, 'publish');
// if (!allowed) return res.status(403).send(message);
