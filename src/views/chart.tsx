// Dashboard chart: issued and paid amounts per month as paired columns on one NPR axis, drawn as inline SVG.
// One legend (two series), a hover/focus tooltip per month (src/client/chart.ts), and the same numbers as a table.
import { compactAmount, niceTicks, type MonthPoint } from '../domain/chart.ts';
import { formatPaisa } from '../domain/money.ts';

// Drawn at about the dashboard's width, so the SVG scales near 1:1 and its text stays legible.
const W = 1000;
const H = 300;
const PAD = { top: 16, right: 8, bottom: 44, left: 60 };
const BAR = 24;
const GAP = 2;

/** A column with a 4px rounded top, square at the baseline. */
function column(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  const b = y + h;
  return `M${x},${b}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${b}Z`;
}

export function MonthlyChart(p: { points: MonthPoint[]; indian: boolean }) {
  const max = Math.max(0, ...p.points.flatMap((m) => [m.issuedPaisa, m.paidPaisa]));
  const ticks = niceTicks(max);
  const top = ticks.at(-1) ?? 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / p.points.length;
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const money = (v: number) => formatPaisa(v, p.indian);
  const empty = max === 0;
  return (
    <section class="card chart-card" data-chart>
      <header class="chart-head">
        <div>
          <h2>Issued and paid, last 12 months</h2>
          <p>NPR per month. Issued counts every numbered proforma except cancelled ones, by invoice date.</p>
        </div>
        <ul class="legend" aria-label="Legend">
          <li>
            <span class="swatch swatch-issued" aria-hidden="true"></span>Issued
          </li>
          <li>
            <span class="swatch swatch-paid" aria-hidden="true"></span>Paid
          </li>
        </ul>
      </header>
      <div class="chart-plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Issued and paid amounts per month, ${p.points[0]?.label} ${p.points[0]?.year} to ${p.points.at(-1)?.label} ${p.points.at(-1)?.year}. The table below lists the values.`}
        >
          {ticks.map((t) => (
            <g class="tick">
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 10} y={y(t)} dy="0.32em" text-anchor="end">
                {empty ? '' : compactAmount(t, p.indian)}
              </text>
            </g>
          ))}
          {p.points.map((m, i) => {
            const cx = PAD.left + band * i + band / 2;
            const left = cx - BAR - GAP / 2;
            const right = cx + GAP / 2;
            return (
              <g
                class="month"
                tabindex="0"
                data-month={`${m.label} ${m.year}`}
                data-issued={money(m.issuedPaisa)}
                data-paid={money(m.paidPaisa)}
                aria-label={`${m.label} ${m.year}: issued ${money(m.issuedPaisa)}, paid ${money(m.paidPaisa)}`}
              >
                <rect class="hit" x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} />
                {m.issuedPaisa > 0 && (
                  <path class="bar bar-issued" d={column(left, y(m.issuedPaisa), BAR, y(0) - y(m.issuedPaisa))} />
                )}
                {m.paidPaisa > 0 && <path class="bar bar-paid" d={column(right, y(m.paidPaisa), BAR, y(0) - y(m.paidPaisa))} />}
                <text class="axis-label" x={cx} y={H - PAD.bottom + 20} text-anchor="middle">
                  {m.label}
                </text>
                {(i === 0 || m.label === 'Jan') && (
                  <text class="axis-year" x={cx} y={H - PAD.bottom + 37} text-anchor="middle">
                    {m.year}
                  </text>
                )}
              </g>
            );
          })}
          <line class="baseline" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        </svg>
        <div class="chart-tip" data-chart-tip hidden></div>
        {empty && <p class="chart-empty">No proformas issued or paid in the last 12 months.</p>}
      </div>
      <details class="chart-table">
        <summary>Show as a table</summary>
        <div class="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th class="num">Issued (NPR)</th>
                <th class="num">Paid (NPR)</th>
              </tr>
            </thead>
            <tbody>
              {p.points.map((m) => (
                <tr>
                  <td>
                    {m.label} {m.year}
                  </td>
                  <td class="num">{money(m.issuedPaisa)}</td>
                  <td class="num">{money(m.paidPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
