// Dashboard chart tooltip: one month's issued and paid amounts on hover or keyboard focus.

document.querySelectorAll<HTMLElement>('[data-chart]').forEach((chart) => {
  const plot = chart.querySelector<HTMLElement>('.chart-plot');
  const tip = chart.querySelector<HTMLElement>('[data-chart-tip]');
  if (!plot || !tip) return;

  function show(month: SVGGElement) {
    if (!plot || !tip) return;
    const { month: label, issued, paid } = month.dataset;
    tip.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = label ?? '';
    tip.append(title);
    for (const [kind, value] of [
      ['issued', issued],
      ['paid', paid],
    ] as const) {
      const row = document.createElement('span');
      row.className = 'tip-row';
      const swatch = document.createElement('i');
      swatch.className = `swatch swatch-${kind}`;
      const name = document.createElement('span');
      name.textContent = kind === 'issued' ? 'Issued' : 'Paid';
      const amount = document.createElement('b');
      amount.textContent = value ?? '';
      row.append(swatch, name, amount);
      tip.append(row);
    }
    tip.hidden = false;
    month.classList.add('is-active');
    const box = month.querySelector('.hit')?.getBoundingClientRect();
    const area = plot.getBoundingClientRect();
    if (!box) return;
    const x = box.left - area.left + box.width / 2;
    const left = Math.min(Math.max(x - tip.offsetWidth / 2, 0), area.width - tip.offsetWidth);
    tip.style.left = `${left}px`;
  }

  function hide(month: SVGGElement) {
    month.classList.remove('is-active');
    if (tip) tip.hidden = true;
  }

  chart.querySelectorAll<SVGGElement>('.month').forEach((month) => {
    month.addEventListener('pointerenter', () => show(month));
    month.addEventListener('pointerleave', () => hide(month));
    month.addEventListener('focus', () => show(month));
    month.addEventListener('blur', () => hide(month));
  });
});
