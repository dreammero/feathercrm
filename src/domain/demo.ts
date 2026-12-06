// Demo requests from the public landing page (PLAN.md §17): limits and the email to the company address.
import type { SentMail } from '../ports/index.ts';

/** Requests one sender address (by IP hash) may make in an hour, and all senders together. */
export const DEMO_PER_SENDER_PER_HOUR = 3;
export const DEMO_PER_HOUR = 30;
export const DEMO_MESSAGE_MAX = 1000;

export interface DemoRequestText {
  email: string;
  name: string | null;
  company: string | null;
  message: string | null;
}

export function demoMail(opts: { to: string; request: DemoRequestText; appUrl: string; from: SentMail['from'] }): SentMail {
  const r = opts.request;
  const lines = [
    `${r.email} asked for a demo of Feather CRM.`,
    '',
    `Name: ${r.name ?? '(not given)'}`,
    `Company: ${r.company ?? '(not given)'}`,
    '',
    r.message ? `Message:\n${r.message}` : 'No message.',
    '',
    `Reply to this email to answer them. All requests: ${opts.appUrl}/demo-requests`,
  ];
  return {
    to: [opts.to],
    from: opts.from,
    replyTo: r.email,
    subject: `Demo request from ${r.email}`,
    text: lines.join('\n'),
  };
}
