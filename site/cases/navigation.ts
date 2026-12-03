// src/ui/navigation.ts
import { ScriptedYaml } from 'scripted-yaml';

interface Navigation {
  menu: MenuItem[];
  active: string[];
  breadcrumbs: { label: string; path: string | null }[];
}

const navigation = await new ScriptedYaml().load('rules/ui/navigation.yml');

// the props of every page: the menu filtered for the user, the active item, the breadcrumbs
export function navigationProps(path: string, user: User, features: Features): Navigation {
  const nav: Navigation = navigation.resolve({ vars: { path, user, features } });
  const { menu, active, breadcrumbs } = nav;
  return { menu, active, breadcrumbs };
}
// at /admin/users an admin gets the breadcrumbs Admin › Users
