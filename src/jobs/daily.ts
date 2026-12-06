// The daily job (cron 06:00 NPT on Workers; system cron when self-hosted): creates due recurring drafts and
// emails the approver one list of links; removes expired sessions and sign-in links. Bounded per run (PLAN.md §10): Workers Free allows 50 D1 queries
// per invocation, so the job stops before QUERY_BUDGET and the next run continues where it left off.
import { loadSettings } from '../db/repo/settings.ts';
import { createScheduledDraft, draftQueryCount, dueSchedules } from '../db/repo/schedules.ts';
import { expiredAuthRows } from '../db/repo/users.ts';
import { todayNpt } from '../domain/clock.ts';
import { periodText } from '../domain/format.ts';
import { escapeHtml } from '../domain/mail.ts';
import { formatPaisa } from '../domain/money.ts';
import { isDue } from '../domain/recurring.ts';
import type { AppDeps } from '../ports/index.ts';

export const QUERY_BUDGET = 45;
const MAX_SCHEDULES_PER_RUN = 20;
export const CRON_ACTOR = 'cron';

export interface CreatedDraft {
  invoiceId: string;
  clientName: string;
  scheduleName: string;
  periodStart: string;
  periodEnd: string;
  totalPaisa: number;
}

export interface DailyResult {
  created: CreatedDraft[];
  emailed: boolean;
  /** D1 statements this run used, kept under QUERY_BUDGET. */
  queries: number;
}

export async function runDailyJobs(deps: AppDeps): Promise<DailyResult> {
  const today = todayNpt(deps.clock.now());
  const settings = await loadSettings(deps);
  const due = await dueSchedules(deps.db, today, MAX_SCHEDULES_PER_RUN);
  await deps.db.batch(expiredAuthRows(deps.db, deps.clock.now()));
  let queries = 4;
  const created: CreatedDraft[] = [];
  const defaults = { vatBps: settings.defaultVatBps, noteText: settings.defaultNote };

  run: for (const s of due) {
    const cost = draftQueryCount(s);
    // Catch-up: every missed period in order, while it is due and the budget allows.
    for (let current = s.nextPeriodStart; isDue(current, s.leadDays, today);) {
      if (queries + cost > QUERY_BUDGET) break run;
      queries += cost;
      const r = await createScheduledDraft(deps, { ...s, nextPeriodStart: current }, defaults, CRON_ACTOR);
      if (r.invoiceId)
        created.push({
          invoiceId: r.invoiceId,
          clientName: s.clientName,
          scheduleName: s.name,
          periodStart: r.periodStart,
          periodEnd: r.periodEnd,
          totalPaisa: r.totalPaisa,
        });
      if (!r.advanced) break; // another run moved this schedule on
      current = r.next;
    }
  }

  let emailed = false;
  if (created.length && settings.approverEmail && settings.mailFromEmail) {
    try {
      await deps.mailer.send({
        to: [settings.approverEmail],
        from: { email: settings.mailFromEmail, name: settings.mailFromName || settings.companyName },
        replyTo: settings.replyTo ?? undefined,
        ...approvalEmail(created, deps.config.appUrl, settings.indianGrouping),
      });
      emailed = true;
    } catch (e) {
      console.error('approval email failed; the drafts exist and are listed on /invoices?status=draft', e);
    }
  }
  return { created, emailed, queries };
}

function approvalEmail(drafts: CreatedDraft[], appUrl: string, indian: boolean) {
  const n = drafts.length;
  const lines = drafts.map((d) => ({
    title: `${d.clientName} · ${d.scheduleName} · ${periodText(d.periodStart, d.periodEnd, null)} · NPR ${formatPaisa(d.totalPaisa, indian)}`,
    url: `${appUrl}/invoices/${d.invoiceId}`,
  }));
  const intro = 'These drafts were created from recurring schedules. Please review and issue them:';
  return {
    subject: `${n} recurring proforma draft${n === 1 ? '' : 's'} to review`,
    text: `${intro}\n\n${lines.map((l) => `- ${l.title}\n  ${l.url}`).join('\n\n')}\n\nFeather CRM`,
    html:
      `<p>${escapeHtml(intro)}</p><ul>` +
      lines.map((l) => `<li><a href="${escapeHtml(l.url)}">${escapeHtml(l.title)}</a></li>`).join('') +
      '</ul><p>Feather CRM</p>',
  };
}
