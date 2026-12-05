import { Hono } from 'hono';
import { render } from '../views/layout.tsx';
import type { AppEnv } from './env.ts';

// The dashboard (unpaid proformas, active projects, upcoming recurring) arrives in M7.
export const homeRoutes = new Hono<AppEnv>().get('/', (c) =>
  render(
    c,
    'Dashboard',
    <>
      <h1>Dashboard</h1>
      <p>
        Start with <a href="/settings">Settings</a>: company details, bank account and proforma numbering.
      </p>
    </>,
  ),
);
