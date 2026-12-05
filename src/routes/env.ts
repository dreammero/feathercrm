import type { AppDeps, User } from '../ports/index.ts';

export interface AppEnv {
  Variables: { deps: AppDeps; user: User };
}
