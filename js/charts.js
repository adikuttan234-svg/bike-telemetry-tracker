/**
 * charts.js — Interactive, glowing custom SVG charts with hover tooltips + sparklines.
 * Zero external dependencies, strict CSP & XSS safe (tooltips use textContent).
 */

import { formatCurrency, formatDateNice } from './calculations.js';

function attachChartTooltips(container) {
  if (!container) return;
  let tooltip = container.querySelector('.chart-tooltip');
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    container.appendChild(tooltip);
  }

  const targets = container.querySelectorAll('[data-tip]');
  targets.forEach(el => {
    el.addEventListener('mouseenter', () => {
      tooltip.textContent = el.getAttribute('data-tip') || '';
      tooltip.classList.add('visible');
    });
    el.addEventListener('mousemove', (e) => {
      const rect = container.getBoundingClientRect();
      const x = Math.min(rect.width - 140, Math.max(8, e.clientX - rect.left + 12));
      const y = Math.max(8, e.clientY - rect.top - 34);
      tooltip.style.left = `${x}px`;
      tooltip.style.top = `${y}px`;
    });
    el.addEventListener('mouseleave', () => {
      tooltip.classList.remove('visible');
    });
  });
}

export function renderSparkline(container, values, color = '#38bdf8') {
  if (!container) return;
  if (!values || values.length < 2) {
    container.innerHTML = '';
    return;
  }
  const w = 140;
  const h = 28;
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  container.innerHTML = `
    <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  `;
}

export function renderMonthlySpendChart(container, fills) {
  if (!container) return;
  const currentMonth = new Date().toISOString().slice(0, 7);
  const byMonth = new Map();

  for (const f of fills) {
    const key = f.date ? f.date.slice(0, 7) : currentMonth;
    byMonth.set(key, (byMonth.get(key) || 0) + Number(f.amount || 0));
  }

  const entries = Array.from(byMonth.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  if (!entries.length) {
    container.innerHTML = `<div class="card-sub">No petrol spend data yet.</div>`;
    return;
  }

  const width = 560;
  const height = 210;
  const padL = 48;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(500, ...entries.map(e => e[1])) * 1.15;
  const barStep = plotW / entries.length;
  const barW = Math.min(54, barStep * 0.56);

  const bars = entries.map(([month, total], idx) => {
    const barH = Math.max(4, (total / maxVal) * plotH);
    const x = padL + idx * barStep + (barStep - barW) / 2;
    const y = padT + plotH - barH;
    const [yr, mo] = month.split('-');
    const label = new Date(Number(yr), Number(mo) - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
    return `
      <g class="chart-hover-target" data-tip="${label} · ${formatCurrency(total)}">
        <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="6" fill="url(#cyanBarGrad)">
          <animate attributeName="height" from="0" to="${barH}" dur="0.55s" fill="freeze" />
          <animate attributeName="y" from="${padT + plotH}" to="${y}" dur="0.55s" fill="freeze" />
        </rect>
        <text x="${x + barW / 2}" y="${y - 7}" text-anchor="middle" fill="#38bdf8" font-size="11" font-family="JetBrains Mono, monospace">${formatCurrency(total)}</text>
        <text x="${x + barW / 2}" y="${height - 10}" text-anchor="middle" fill="#8ea4c4" font-size="11">${label}</text>
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="cyanBarGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#0284c7" stop-opacity="0.35"/>
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.12)" />
      ${bars}
    </svg>
  `;
  attachChartTooltips(container);
}

export function renderKmHistoryChart(container, timeline) {
  if (!container) return;
  if (!timeline.length) {
    container.innerHTML = `<div class="card-sub">No odometer readings yet.</div>`;
    return;
  }

  const width = 560;
  const height = 210;
  const padL = 46;
  const padR = 22;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxKm = Math.max(100, ...timeline.map(p => p.km)) * 1.15;

  const coords = timeline.map((pt, idx) => {
    const x = timeline.length === 1 ? padL + plotW / 2 : padL + (idx / (timeline.length - 1)) * plotW;
    const y = padT + plotH - (pt.km / maxKm) * plotH;
    return { x, y, pt };
  });

  const linePoints = coords.map(c => `${c.x},${c.y}`).join(' ');
  const areaPoints = `${coords[0].x},${padT + plotH} ${linePoints} ${coords[coords.length - 1].x},${padT + plotH}`;

  const dots = coords.map(({ x, y, pt }) => {
    const dateNice = pt.date ? formatDateNice(pt.date) : 'Undated';
    return `
      <g class="chart-hover-target" data-tip="${dateNice} · ${pt.km.toLocaleString('en-IN')} km">
        <circle cx="${x}" cy="${y}" r="11" fill="transparent" />
        <circle cx="${x}" cy="${y}" r="5" fill="#07080a" stroke="#38bdf8" stroke-width="2.5" />
        <text x="${x}" y="${y - 11}" text-anchor="middle" fill="#f8fafc" font-size="11" font-family="JetBrains Mono, monospace">${pt.km} km</text>
        <text x="${x}" y="${height - 10}" text-anchor="middle" fill="#8ea4c4" font-size="10.5">${pt.date ? formatDateNice(pt.date).replace(/ 20\d\d/, '') : 'Undated'}</text>
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="kmAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.12)" />
      <polygon points="${areaPoints}" fill="url(#kmAreaGrad)" />
      <polyline points="${linePoints}" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
    </svg>
  `;
  attachChartTooltips(container);
}

export function renderMileageTrendChart(container, mileageResult) {
  if (!container) return;
  const segments = mileageResult.segments || [];

  if (!segments.length) {
    container.innerHTML = `
      <div class="chart-empty-state">
        <div class="badge badge-amber mb-12">Estimate mode</div>
        <div class="card-value cyan mb-12">${mileageResult.kmpl.toFixed(1)} km/L</div>
        <div class="card-sub">
          Log two <strong>Full tank</strong> fills with odometer readings to unlock the accurate mileage trend chart.
        </div>
      </div>
    `;
    return;
  }

  const width = 560;
  const height = 210;
  const padL = 44;
  const padR = 22;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(70, ...segments.map(s => s.kmpl)) * 1.15;

  const coords = segments.map((seg, idx) => {
    const x = segments.length === 1 ? padL + plotW / 2 : padL + (idx / (segments.length - 1)) * plotW;
    const y = padT + plotH - (seg.kmpl / maxVal) * plotH;
    return { x, y, seg };
  });

  const linePoints = coords.map(c => `${c.x},${c.y}`).join(' ');
  const dots = coords.map(({ x, y, seg }) => `
    <g class="chart-hover-target" data-tip="${seg.fromKm}–${seg.toKm} km · ${seg.kmpl.toFixed(1)} km/L">
      <circle cx="${x}" cy="${y}" r="11" fill="transparent" />
      <circle cx="${x}" cy="${y}" r="5" fill="#07080a" stroke="#10b981" stroke-width="2.5" />
      <text x="${x}" y="${y - 11}" text-anchor="middle" fill="#10b981" font-size="11" font-family="JetBrains Mono, monospace">${seg.kmpl.toFixed(1)}</text>
      <text x="${x}" y="${height - 10}" text-anchor="middle" fill="#8ea4c4" font-size="10.5">${seg.toKm} km</text>
    </g>
  `).join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
      <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.12)" />
      <polyline points="${linePoints}" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
    </svg>
  `;
  attachChartTooltips(container);
}

export function renderGearSpeedChart(container, gears, activeGearNumber, isRedline = false) {
  if (!container) return;
  const width = 560;
  const height = 220;
  const padL = 42;
  const padR = 20;
  const padT = 26;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxSpeed = 120;
  const step = plotW / gears.length;
  const barW = Math.min(62, step * 0.58);

  const bars = gears.map((g, idx) => {
    const barH = Math.max(8, (g.topSpeed / maxSpeed) * plotH);
    const x = padL + idx * step + (step - barW) / 2;
    const y = padT + plotH - barH;
    const isActive = g.gear === activeGearNumber;
    const fill = isActive
      ? (isRedline ? '#ff4d2d' : '#38bdf8')
      : 'rgba(148, 163, 184, 0.25)';
    const textFill = isActive ? (isRedline ? '#ffb4a6' : '#38bdf8') : '#94a3b8';

    return `
      <g class="chart-hover-target" data-tip="${g.label} · Top ${g.topSpeed} km/h (Best: ${g.bestSpeed})">
        <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="6" fill="${fill}" />
        <text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" fill="${textFill}" font-size="12" font-weight="600" font-family="JetBrains Mono, monospace">${g.topSpeed} km/h</text>
        <text x="${x + barW / 2}" y="${height - 10}" text-anchor="middle" fill="${isActive ? '#f8fafc' : '#64748b'}" font-size="12" font-weight="${isActive ? '600' : '500'}">${g.label}</text>
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
      <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.12)" />
      ${bars}
    </svg>
  `;
  attachChartTooltips(container);
}
