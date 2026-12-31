/**
 * app.js — Main UI controller, startup sweep animation, page routing,
 * modals, calculators, repairs/damages, and total spend tracking.
 */

import {
  loadData,
  saveData,
  resetData,
  exportBackup,
  restoreBackupFile,
  validateOdometerReading,
  getHighestOdometer
} from './store.js';

import {
  todayISO,
  formatDateNice,
  formatCurrency,
  getOdometerTimeline,
  computeDashboardMetrics
} from './calculations.js';

import {
  renderMonthlySpendChart,
  renderKmHistoryChart,
  renderMileageTrendChart,
  renderGearSpeedChart,
  renderSparkline
} from './charts.js';

import {
  startEngineSound,
  updateEngineRpm,
  playGearShiftSound,
  stopEngineSound
} from './audio.js';

let appData = null;
let activePage = 'home';
let modalMode = 'fill';
let lastRenderedDay = todayISO();

async function persistAndRender(toastMsg = '') {
  try {
    appData = await saveData(appData);
    renderAll();
    if (toastMsg) showToast(toastMsg);
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
  }
}

const ARC_LEN = 402.12; // pi * 128

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICON_SOUND_ON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
const ICON_SOUND_OFF = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2600);
}

function switchPage(pageName) {
  activePage = pageName;
  document.querySelectorAll('.nav-tab[data-page]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === pageName);
  });
  document.querySelectorAll('.page').forEach(sec => {
    sec.classList.toggle('active', sec.id === `page-${pageName}`);
  });
  if (pageName !== 'gears') {
    gearState.accelerating = false;
    gearState.braking = false;
    stopEngineSound();
  } else {
    renderGearSimulator();
  }
  renderChartsForActivePage();
}

function buildGaugeTicks() {
  const ticksGroup = document.getElementById('gauge-ticks');
  if (!ticksGroup || ticksGroup.childElementCount > 0) return;
  const cx = 160;
  const cy = 168;
  const rInner = 104;
  const rOuter = 115;
  const rLabel = 87;
  let html = '';
  for (let i = 0; i <= 16; i++) {
    const angleDeg = -180 + (i / 16) * 180;
    const rad = (angleDeg * Math.PI) / 180;
    const isMajor = i % 4 === 0;
    const x1 = cx + (isMajor ? rInner - 3 : rInner) * Math.cos(rad);
    const y1 = cy + (isMajor ? rInner - 3 : rInner) * Math.sin(rad);
    const x2 = cx + rOuter * Math.cos(rad);
    const y2 = cy + rOuter * Math.sin(rad);
    html += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${isMajor ? '#e2e8f0' : 'rgba(255,255,255,0.22)'}" stroke-width="${isMajor ? 2 : 1.2}" />`;
    if (isMajor) {
      const val = i * 5;
      const lx = cx + rLabel * Math.cos(rad);
      const ly = cy + rLabel * Math.sin(rad) + 3;
      html += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="#64748b" font-size="10" font-family="JetBrains Mono, monospace" font-weight="500">${val}</text>`;
    }
  }
  ticksGroup.innerHTML = html;
}

function setGaugeDisplay(kmpl, animated = false) {
  const maxGaugeKmpl = 80;
  const clamped = Math.max(0, Math.min(maxGaugeKmpl, kmpl));
  const ratio = clamped / maxGaugeKmpl;
  const targetAngle = -90 + ratio * 180;
  const targetOffset = ARC_LEN * (1 - ratio);

  const needle = document.getElementById('gauge-needle');
  const arc = document.getElementById('gauge-active-arc');

  if (animated) {
    needle.style.transition = 'transform 0.5s cubic-bezier(0.22, 1, 0.36, 1)';
    arc.style.transition = 'stroke-dashoffset 0.5s cubic-bezier(0.22, 1, 0.36, 1)';
  }
  needle.setAttribute('transform', `rotate(${targetAngle.toFixed(1)} 160 168)`);
  arc.style.strokeDashoffset = targetOffset.toFixed(1);
}

function animateNumber(el, fromVal, toVal, durationMs, formatter) {
  const start = performance.now();
  function step(now) {
    const t = Math.min(1, (now - start) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    const current = fromVal + (toVal - fromVal) * eased;
    el.textContent = formatter(current);
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function updateTelltales(metrics) {
  const ecoLed = document.getElementById('led-eco');
  const resLed = document.getElementById('led-reserve');
  const srvLed = document.getElementById('led-service');

  ecoLed.className = `telltale ${metrics.isEcoActive ? 'lit-eco' : ''}`;
  resLed.className = `telltale ${metrics.tank.isReserve ? 'lit-danger' : ''}`;

  const hasOverdueSrv = metrics.services.some(s => s.state === 'overdue');
  const hasDueSoonSrv = metrics.services.some(s => s.state === 'due-soon');
  srvLed.className = `telltale ${hasOverdueSrv ? 'lit-danger' : hasDueSoonSrv ? 'lit-warn' : ''}`;
}

function runIgnitionSequence() {
  const metrics = computeDashboardMetrics(appData);

  const needle = document.getElementById('gauge-needle');
  const arc = document.getElementById('gauge-active-arc');
  const odoEl = document.getElementById('cluster-odo-digits');
  const gaugeValEl = document.getElementById('gauge-mileage-val');

  const leds = [
    document.getElementById('led-eco'),
    document.getElementById('led-reserve'),
    document.getElementById('led-service')
  ];
  leds.forEach(l => l.classList.add('lit-cyan'));

  needle.style.transition = 'transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
  arc.style.transition = 'stroke-dashoffset 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
  needle.setAttribute('transform', 'rotate(90 160 168)');
  arc.style.strokeDashoffset = '0';

  animateNumber(odoEl, 0, metrics.odometer, 800, v => String(Math.round(v)).padStart(6, '0'));
  animateNumber(gaugeValEl, 0, metrics.mileage.kmpl, 800, v => v.toFixed(1));

  setTimeout(() => {
    setGaugeDisplay(metrics.mileage.kmpl, true);
    leds.forEach(l => l.classList.remove('lit-cyan'));
    updateTelltales(metrics);
  }, 480);
}

// ==========================================================================
// Rendering
// ==========================================================================

function renderAll() {
  const m = computeDashboardMetrics(appData);
  lastRenderedDay = m.today;

  document.getElementById('btn-sound-toggle').innerHTML = appData.bike.soundEnabled ? ICON_SOUND_ON : ICON_SOUND_OFF;
  document.getElementById('cluster-date-badge').textContent = `Today: ${formatDateNice(m.today)}`;

  // Cluster Hero
  document.getElementById('gauge-mileage-val').textContent = m.mileage.kmpl.toFixed(1);
  document.getElementById('gauge-mileage-unit').textContent = `KM/L · ${m.mileage.label.toUpperCase()}`;
  setGaugeDisplay(m.mileage.kmpl, true);
  updateTelltales(m);

  document.getElementById('cluster-odo-digits').textContent = String(Math.round(m.odometer)).padStart(6, '0');
  document.getElementById('cluster-odo-sub').textContent = `${m.odometer.toLocaleString('en-IN')} km · ${m.avgKmPerDay.toFixed(1)} km/day`;
  document.getElementById('cluster-days-owned').textContent = `${m.daysOwned} d`;
  document.getElementById('cluster-cost-km').textContent = formatCurrency(m.costPerKm);
  document.getElementById('cluster-total-cost').textContent = formatCurrency(m.runningCost);

  // Fuel Bar
  document.getElementById('fuel-est-litres').textContent = `~${m.tank.estimatedLitres.toFixed(1)} L`;
  const segs = document.querySelectorAll('#fuel-segments .fuel-seg');
  segs.forEach((seg, idx) => {
    const active = idx < m.tank.segmentsActive;
    seg.classList.toggle('active', active);
    seg.classList.toggle('reserve', active && idx < 2 && m.tank.isReserve);
  });
  document.getElementById('fuel-next-refill-note').textContent = m.nextRefill
    ? `Next refill: ~${m.nextRefill.nextRefillKm.toLocaleString('en-IN')} km (approx)`
    : 'Next refill: Add a fill to estimate';

  // Home Summary Cards (non-duplicated telemetry + sparklines)
  document.getElementById('home-petrol-cost').textContent = formatCurrency(m.totalPetrolCost);
  document.getElementById('home-litres-bought').textContent = `${m.totalLitres.toFixed(2)} L bought across ${appData.fills.length} fills`;
  renderSparkline(document.getElementById('spark-petrol'), appData.fills.map(f => Number(f.amount || 0)), '#38bdf8');
  renderSparkline(document.getElementById('spark-km'), getOdometerTimeline(appData).map(p => p.km), '#f59e0b');

  if (m.nextRefill) {
    document.getElementById('home-next-refill').textContent = `~${m.nextRefill.nextRefillKm.toLocaleString('en-IN')} km`;
    document.getElementById('home-next-refill-rem').textContent = `~${m.nextRefill.remainingKm.toLocaleString('en-IN')} km remaining (approx)`;
  }

  if (m.nextService) {
    document.getElementById('home-next-service-title').textContent = m.nextService.label;
    document.getElementById('home-next-service-detail').textContent =
      `${m.nextService.kmMin.toLocaleString('en-IN')}–${m.nextService.kmMax.toLocaleString('en-IN')} km or ${formatDateNice(m.nextService.dueDateMin)} – ${formatDateNice(m.nextService.dueDateMax)}`;
    const srvBadge = document.getElementById('home-service-badge');
    srvBadge.textContent = m.nextService.stateLabel;
    srvBadge.className = `badge ${
      m.nextService.state === 'overdue' ? 'badge-red' : m.nextService.state === 'due-soon' ? 'badge-amber' : 'badge-cyan'
    }`;
    const srvPct = m.nextService.kmMax > 0 ? Math.min(100, Math.round((m.odometer / m.nextService.kmMax) * 100)) : 0;
    const srvBar = document.getElementById('home-service-progress');
    if (srvBar) srvBar.style.width = `${srvPct}%`;
  }

  document.getElementById('home-grand-total').textContent = formatCurrency(m.grandTotalCost);
  document.getElementById('home-grand-total-sub').textContent =
    m.bikePurchasePrice > 0
      ? `Bike: ${formatCurrency(m.bikePurchasePrice)} · Running: ${formatCurrency(m.runningCost)}`
      : `Running: ${formatCurrency(m.runningCost)} (tap to add bike price)`;

  const hTotal = Math.max(1, m.grandTotalCost);
  const hp = document.getElementById('home-seg-purchase');
  const hpe = document.getElementById('home-seg-petrol');
  const hs = document.getElementById('home-seg-service');
  const hr = document.getElementById('home-seg-repair');
  if (hp) hp.style.width = `${((m.bikePurchasePrice / hTotal) * 100).toFixed(1)}%`;
  if (hpe) hpe.style.width = `${((m.totalPetrolCost / hTotal) * 100).toFixed(1)}%`;
  if (hs) hs.style.width = `${((m.totalServiceCost / hTotal) * 100).toFixed(1)}%`;
  if (hr) hr.style.width = `${((m.totalRepairCost / hTotal) * 100).toFixed(1)}%`;

  renderPetrolPage(m);
  renderKilometresPage(m);
  renderServicePage(m);
  renderTotalSpendPage(m);
  renderChartsForActivePage();
}

function renderChartsForActivePage() {
  const m = computeDashboardMetrics(appData);
  if (activePage === 'petrol') {
    renderMonthlySpendChart(document.getElementById('chart-monthly-spend'), appData.fills);
  } else if (activePage === 'kilometres') {
    renderKmHistoryChart(document.getElementById('chart-km-history'), getOdometerTimeline(appData));
    renderMileageTrendChart(document.getElementById('chart-mileage-trend'), m.mileage);
  } else if (activePage === 'gears') {
    const g = SP125_GEARS.find(x => x.gear === gearState.gear) || SP125_GEARS[0];
    const isRedline = gearState.speed >= g.topSpeed - 0.1;
    renderGearSpeedChart(document.getElementById('chart-gear-speeds'), SP125_GEARS, gearState.gear, isRedline);
  }
}

function renderPetrolPage(m) {
  document.getElementById('petrol-total-spent').textContent = formatCurrency(m.totalPetrolCost);
  document.getElementById('petrol-fill-count').textContent = `${appData.fills.length} fills recorded`;
  document.getElementById('petrol-month-spent').textContent = formatCurrency(m.thisMonthSpend);
  document.getElementById('petrol-budget-status').textContent = `Budget: ${formatCurrency(appData.bike.monthlyBudget)}`;
  document.getElementById('petrol-total-litres').textContent = `${m.totalLitres.toFixed(2)} L`;
  document.getElementById('petrol-avg-price').textContent = `Default: ${formatCurrency(appData.bike.defaultPetrolPrice)}/L`;
  document.getElementById('petrol-avg-fill').textContent = formatCurrency(m.avgFillAmount);
  document.getElementById('petrol-forecast-sub').textContent = `Next month forecast: ~${formatCurrency(m.nextMonthForecast)}`;

  const budgetInput = document.getElementById('input-monthly-budget');
  if (document.activeElement !== budgetInput) budgetInput.value = appData.bike.monthlyBudget;
  const priceInput = document.getElementById('input-default-price');
  if (document.activeElement !== priceInput) priceInput.value = appData.bike.defaultPetrolPrice;

  const pct = appData.bike.monthlyBudget > 0 ? Math.round((m.thisMonthSpend / appData.bike.monthlyBudget) * 100) : 0;
  document.getElementById('budget-pct-badge').textContent = `${pct}%`;
  const bar = document.getElementById('budget-progress-bar');
  bar.style.width = `${Math.min(100, pct)}%`;
  bar.classList.toggle('over', pct > 100);

  document.getElementById('petrol-forecast-detail').innerHTML =
    `Next month estimated spend: <strong style="color:var(--accent);">${formatCurrency(m.nextMonthForecast)}</strong> (based on ${m.avgKmPerDay.toFixed(1)} km/day &amp; ${m.mileage.kmpl.toFixed(1)} km/L).`;

  const tbody = document.getElementById('petrol-history-tbody');
  const rows = [...appData.fills].reverse().map(f => `
    <tr>
      <td>${f.date ? escapeHtml(formatDateNice(f.date)) : '<span class="badge badge-amber">Unknown</span>'}</td>
      <td class="mono">${escapeHtml(formatCurrency(f.amount))}</td>
      <td class="mono">${escapeHtml(formatCurrency(f.pricePerLitre))}</td>
      <td class="mono">${Number(f.litres).toFixed(2)} L</td>
      <td class="mono">${typeof f.odometer === 'number' ? `${f.odometer.toLocaleString('en-IN')} km` : '<span class="text-muted">Blank</span>'}</td>
      <td>${f.fullTank ? '<span class="badge badge-green">Full</span>' : '<span class="badge">Partial</span>'}</td>
      <td>
        <div class="row-actions">
          <button class="btn btn-sm" data-edit-fill="${escapeHtml(f.id)}">Edit</button>
          <button class="btn btn-sm btn-danger" data-delete-fill="${escapeHtml(f.id)}">Delete</button>
        </div>
      </td>
    </tr>
  `).join('');
  tbody.innerHTML = rows || `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">No fills recorded yet.</td></tr>`;
}

function renderKilometresPage(m) {
  document.getElementById('km-odo').textContent = `${m.odometer.toLocaleString('en-IN')} km`;
  document.getElementById('km-since-purchase').textContent = `${m.odometer.toLocaleString('en-IN')} km`;
  document.getElementById('km-avg-day').textContent = `Avg ${m.avgKmPerDay.toFixed(1)} km / day`;

  if (m.nextRefill) {
    document.getElementById('km-next-refill').textContent = `~${m.nextRefill.nextRefillKm.toLocaleString('en-IN')} km`;
    document.getElementById('km-next-refill-sub').textContent =
      m.nextRefill.usedFallbackOdo
        ? `Approx (~${m.nextRefill.rangeKm} km from latest fill)`
        : `~${m.nextRefill.remainingKm} km remaining`;
  }

  document.getElementById('km-week-cost').textContent = `${formatCurrency(Math.round(m.weekEstCost))} / wk`;
  document.getElementById('km-month-cost').textContent = `~${formatCurrency(Math.round(m.monthEstCost))} / month (approx)`;

  const tripInput = document.getElementById('calc-trip-km');
  if (document.activeElement !== tripInput) tripInput.value = appData.calculators.tripDistanceKm;
  const commuteInput = document.getElementById('calc-commute-oneway');
  if (document.activeElement !== commuteInput) commuteInput.value = appData.calculators.commuteOneWayKm;

  updateCalculators(m);
}

function updateCalculators(m = computeDashboardMetrics(appData)) {
  const price = Number(appData.bike.defaultPetrolPrice || 113.53);
  const kmpl = m.mileage.kmpl > 0 ? m.mileage.kmpl : 50;

  const tripKm = Math.max(0, Number(appData.calculators.tripDistanceKm || 0));
  const tripLitres = tripKm / kmpl;
  const tripCost = tripLitres * price;
  document.getElementById('calc-trip-litres').textContent = `${tripLitres.toFixed(2)} L`;
  document.getElementById('calc-trip-cost').textContent = formatCurrency(tripCost);

  const oneWay = Math.max(0, Number(appData.calculators.commuteOneWayKm || 0));
  const weeklyKm = oneWay * 2 * 5;
  const monthlyKm = oneWay * 2 * 22;
  const weeklyCost = (weeklyKm / kmpl) * price;
  const monthlyLitres = monthlyKm / kmpl;
  const monthlyCost = monthlyLitres * price;

  document.getElementById('calc-commute-week').textContent = `${weeklyKm.toFixed(0)} km · ${formatCurrency(Math.round(weeklyCost))}`;
  document.getElementById('calc-commute-month').textContent = `${monthlyKm.toFixed(0)} km · ${formatCurrency(Math.round(monthlyCost))}`;
  document.getElementById('calc-commute-litres').textContent = `${monthlyLitres.toFixed(1)} L`;
}

function renderServicePage(m) {
  document.getElementById('service-total-cost-badge').textContent = `Service Spend: ${formatCurrency(m.totalServiceCost)}`;
  document.getElementById('repair-total-cost-badge').textContent = `Damage / Repair Spend: ${formatCurrency(m.totalRepairCost)}`;

  const srvBody = document.getElementById('service-tbody');
  srvBody.innerHTML = m.services.map(s => {
    const badgeClass =
      s.state === 'done' ? 'badge-green' :
      s.state === 'overdue' ? 'badge-red' :
      s.state === 'due-soon' ? 'badge-amber' : 'badge-cyan';

    const dueText = `${s.kmMin.toLocaleString('en-IN')}–${s.kmMax.toLocaleString('en-IN')} km<br><span class="card-sub">${escapeHtml(formatDateNice(s.dueDateMin))} – ${escapeHtml(formatDateNice(s.dueDateMax))}</span>`;
    const completedText = s.status === 'done'
      ? `${escapeHtml(formatDateNice(s.completedDate))}<br><span class="mono card-sub">${s.completedKm !== null ? `${Number(s.completedKm)} km` : ''}</span>`
      : '—';

    return `
      <tr>
        <td><strong>${escapeHtml(s.label)}</strong>${s.notes ? `<div class="card-sub mt-4">${escapeHtml(s.notes)}</div>` : ''}</td>
        <td>${dueText}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(s.stateLabel)}</span></td>
        <td>${completedText}</td>
        <td class="mono">${s.cost !== null && s.cost !== undefined ? escapeHtml(formatCurrency(s.cost)) : '—'}</td>
        <td>
          ${s.status === 'done'
            ? `<button class="btn btn-sm" data-mark-service="${escapeHtml(s.id)}">Edit</button>`
            : `<button class="btn btn-primary btn-sm" data-mark-service="${escapeHtml(s.id)}">Mark Done</button>`}
        </td>
      </tr>
    `;
  }).join('');

  // Repairs & Damages table
  const repBody = document.getElementById('repairs-tbody');
  const repairs = [...(appData.repairs || [])].reverse();
  repBody.innerHTML = repairs.length
    ? repairs.map(r => `
      <tr>
        <td>${escapeHtml(formatDateNice(r.date))}</td>
        <td><strong>${escapeHtml(r.description)}</strong></td>
        <td class="mono">${typeof r.odometer === 'number' ? `${r.odometer.toLocaleString('en-IN')} km` : '—'}</td>
        <td class="mono text-red">${escapeHtml(formatCurrency(r.cost))}</td>
        <td class="text-muted">${escapeHtml(r.notes || '—')}</td>
        <td>
          <div class="row-actions">
            <button class="btn btn-sm" data-edit-repair="${escapeHtml(r.id)}">Edit</button>
            <button class="btn btn-sm btn-danger" data-delete-repair="${escapeHtml(r.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `).join('')
    : `<tr><td colspan="6" class="text-muted">No repairs or damages logged.</td></tr>`;
}

function renderTotalSpendPage(m) {
  document.getElementById('total-grand-amount').textContent = formatCurrency(m.grandTotalCost);
  document.getElementById('total-running-amount').textContent = formatCurrency(m.runningCost);
  document.getElementById('total-running-per-km').textContent = `${formatCurrency(m.totalCostPerKm)} / km (excluding bike price)`;
  document.getElementById('total-petrol-service').textContent = formatCurrency(m.totalPetrolCost + m.totalServiceCost);
  document.getElementById('total-petrol-service-sub').textContent =
    `Petrol: ${formatCurrency(m.totalPetrolCost)} · Service: ${formatCurrency(m.totalServiceCost)}`;
  document.getElementById('total-repairs-amount').textContent = formatCurrency(m.totalRepairCost);
  document.getElementById('total-repairs-count').textContent = `${(appData.repairs || []).length} incidents logged`;

  const priceInput = document.getElementById('input-bike-price');
  if (document.activeElement !== priceInput) {
    priceInput.value = m.bikePurchasePrice > 0 ? m.bikePurchasePrice : '';
  }

  // Stacked breakdown bar
  const total = Math.max(1, m.grandTotalCost);
  const pPurchase = (m.bikePurchasePrice / total) * 100;
  const pPetrol = (m.totalPetrolCost / total) * 100;
  const pService = (m.totalServiceCost / total) * 100;
  const pRepair = (m.totalRepairCost / total) * 100;

  document.getElementById('seg-purchase').style.width = `${pPurchase.toFixed(1)}%`;
  document.getElementById('seg-petrol').style.width = `${pPetrol.toFixed(1)}%`;
  document.getElementById('seg-service').style.width = `${pService.toFixed(1)}%`;
  document.getElementById('seg-repair').style.width = `${pRepair.toFixed(1)}%`;

  document.getElementById('spend-legend').innerHTML = `
    <span class="legend-item"><span class="legend-dot spend-seg-purchase"></span> Bike Price: ${formatCurrency(m.bikePurchasePrice)}</span>
    <span class="legend-item"><span class="legend-dot spend-seg-petrol"></span> Petrol: ${formatCurrency(m.totalPetrolCost)}</span>
    <span class="legend-item"><span class="legend-dot spend-seg-service"></span> Services: ${formatCurrency(m.totalServiceCost)}</span>
    <span class="legend-item"><span class="legend-dot spend-seg-repair"></span> Repairs/Damages: ${formatCurrency(m.totalRepairCost)}</span>
  `;
}

// ==========================================================================
// Modals: Petrol / Odometer
// ==========================================================================

function setModalMode(mode) {
  modalMode = mode;
  document.querySelectorAll('#modal-mode-tabs .nav-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  document.querySelectorAll('.fill-only').forEach(el => {
    el.style.display = mode === 'fill' ? '' : 'none';
  });
  document.getElementById('modal-petrol-title').textContent =
    document.getElementById('petrol-edit-id').value
      ? 'Edit Petrol Fill'
      : mode === 'fill' ? 'Add Petrol Fill' : 'Update Odometer Only';
}

function updateLiveLitres() {
  const amt = Number(document.getElementById('petrol-amount').value || 0);
  const price = Number(document.getElementById('petrol-price').value || 0);
  const litres = price > 0 ? amt / price : 0;
  document.getElementById('petrol-calc-litres').textContent = `${litres.toFixed(2)} L`;
}

function openPetrolModal(mode = 'fill', editFillId = null) {
  const errEl = document.getElementById('modal-petrol-error');
  errEl.classList.remove('visible');
  errEl.textContent = '';

  const editIdInput = document.getElementById('petrol-edit-id');
  const dateInput = document.getElementById('petrol-date');
  const odoInput = document.getElementById('petrol-odo');
  const amtInput = document.getElementById('petrol-amount');
  const priceInput = document.getElementById('petrol-price');
  const fullInput = document.getElementById('petrol-full-tank');
  const noteInput = document.getElementById('petrol-note');

  if (editFillId) {
    const fill = appData.fills.find(f => f.id === editFillId);
    if (!fill) return;
    editIdInput.value = fill.id;
    dateInput.value = fill.date || '';
    odoInput.value = typeof fill.odometer === 'number' ? fill.odometer : '';
    amtInput.value = fill.amount;
    priceInput.value = fill.pricePerLitre;
    fullInput.checked = Boolean(fill.fullTank);
    noteInput.value = fill.note || '';
    document.getElementById('modal-mode-tabs').style.display = 'none';
    setModalMode('fill');
  } else {
    editIdInput.value = '';
    dateInput.value = todayISO();
    odoInput.value = '';
    odoInput.placeholder = `Current: ${getHighestOdometer(appData)} km`;
    amtInput.value = '';
    priceInput.value = appData.bike.defaultPetrolPrice;
    fullInput.checked = false;
    noteInput.value = '';
    document.getElementById('modal-mode-tabs').style.display = 'flex';
    setModalMode(mode);
  }

  updateLiveLitres();
  document.getElementById('modal-petrol').classList.add('open');
}

function closePetrolModal() {
  document.getElementById('modal-petrol').classList.remove('open');
}

async function handlePetrolFormSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById('modal-petrol-error');
  const editId = document.getElementById('petrol-edit-id').value;
  const dateVal = document.getElementById('petrol-date').value;
  const odoRaw = document.getElementById('petrol-odo').value.trim();
  const odoNum = odoRaw === '' ? null : Number(odoRaw);
  const noteVal = document.getElementById('petrol-note').value.trim();

  if (modalMode === 'km' && odoNum === null) {
    errEl.textContent = 'Please enter an odometer reading in km.';
    errEl.classList.add('visible');
    return;
  }

  const check = validateOdometerReading(appData, odoNum, dateVal, { excludeFillId: editId || null });
  if (!check.valid) {
    errEl.textContent = check.message;
    errEl.classList.add('visible');
    return;
  }

  if (modalMode === 'km') {
    appData.odometerLogs.push({
      id: `odo-${Date.now()}`,
      date: dateVal || todayISO(),
      km: odoNum,
      source: 'manual',
      note: noteVal || 'Odometer update'
    });
    closePetrolModal();
    await persistAndRender(`Odometer updated to ${odoNum} km`);
    return;
  }

  const amt = Number(document.getElementById('petrol-amount').value);
  const price = Number(document.getElementById('petrol-price').value);
  const fullTank = document.getElementById('petrol-full-tank').checked;

  if (!amt || amt <= 0 || !price || price <= 0) {
    errEl.textContent = 'Please enter valid amount and price per litre.';
    errEl.classList.add('visible');
    return;
  }

  const litres = Number((amt / price).toFixed(4));
  appData.bike.defaultPetrolPrice = price;

  let msg = '';
  if (editId) {
    const idx = appData.fills.findIndex(f => f.id === editId);
    if (idx !== -1) {
      appData.fills[idx] = {
        ...appData.fills[idx],
        date: dateVal,
        amount: amt,
        pricePerLitre: price,
        litres,
        odometer: odoNum,
        fullTank,
        note: noteVal
      };
    }
    msg = 'Petrol fill updated';
  } else {
    appData.fills.push({
      id: `fill-${Date.now()}`,
      date: dateVal || todayISO(),
      amount: amt,
      pricePerLitre: price,
      litres,
      odometer: odoNum,
      fullTank,
      note: noteVal
    });
    msg = `Added ${formatCurrency(amt)} (${litres.toFixed(2)} L)`;
  }

  closePetrolModal();
  await persistAndRender(msg);
}

// ==========================================================================
// Modals: Service & Repairs
// ==========================================================================

function openServiceModal(serviceId) {
  const m = computeDashboardMetrics(appData);
  const srv = m.services.find(s => s.id === serviceId);
  if (!srv) return;

  document.getElementById('modal-service-error').classList.remove('visible');
  document.getElementById('service-edit-id').value = srv.id;
  document.getElementById('modal-service-title').textContent = `Complete ${srv.label}`;
  document.getElementById('service-date').value = srv.completedDate || todayISO();
  document.getElementById('service-km').value = srv.completedKm ?? m.odometer;
  document.getElementById('service-cost').value = srv.cost ?? 0;
  document.getElementById('service-notes').value = srv.notes || '';
  document.getElementById('modal-service').classList.add('open');
}

async function handleServiceSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('service-edit-id').value;
  const dateVal = document.getElementById('service-date').value;
  const kmVal = Number(document.getElementById('service-km').value);
  const costVal = Number(document.getElementById('service-cost').value || 0);
  const notesVal = document.getElementById('service-notes').value.trim();

  const check = validateOdometerReading(appData, kmVal, dateVal);
  if (!check.valid) {
    const errEl = document.getElementById('modal-service-error');
    errEl.textContent = check.message;
    errEl.classList.add('visible');
    return;
  }

  let existing = appData.services.find(s => s.id === id);
  if (!existing) {
    const m = computeDashboardMetrics(appData);
    const dyn = m.services.find(s => s.id === id);
    if (dyn) {
      existing = { ...dyn };
      delete existing.isDynamic;
      appData.services.push(existing);
    }
  }

  if (existing) {
    existing.status = 'done';
    existing.completedDate = dateVal;
    existing.completedKm = kmVal;
    existing.cost = costVal;
    existing.notes = notesVal;
  }

  document.getElementById('modal-service').classList.remove('open');
  await persistAndRender('Service record saved');
}

function openRepairModal(repairId = null) {
  const editId = document.getElementById('repair-edit-id');
  const dateEl = document.getElementById('repair-date');
  const kmEl = document.getElementById('repair-km');
  const descEl = document.getElementById('repair-desc');
  const costEl = document.getElementById('repair-cost');
  const notesEl = document.getElementById('repair-notes');

  if (repairId) {
    const r = (appData.repairs || []).find(x => x.id === repairId);
    if (!r) return;
    document.getElementById('modal-repair-title').textContent = 'Edit Repair / Damage';
    editId.value = r.id;
    dateEl.value = r.date;
    kmEl.value = typeof r.odometer === 'number' ? r.odometer : '';
    descEl.value = r.description;
    costEl.value = r.cost;
    notesEl.value = r.notes || '';
  } else {
    document.getElementById('modal-repair-title').textContent = 'Log Repair / Damage';
    editId.value = '';
    dateEl.value = todayISO();
    kmEl.value = '';
    descEl.value = '';
    costEl.value = '';
    notesEl.value = '';
  }
  document.getElementById('modal-repair').classList.add('open');
}

async function handleRepairSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('repair-edit-id').value;
  const kmRaw = document.getElementById('repair-km').value.trim();
  const payload = {
    id: id || `rep-${Date.now()}`,
    date: document.getElementById('repair-date').value || todayISO(),
    odometer: kmRaw === '' ? null : Number(kmRaw),
    description: document.getElementById('repair-desc').value.trim(),
    cost: Number(document.getElementById('repair-cost').value || 0),
    notes: document.getElementById('repair-notes').value.trim()
  };

  if (!Array.isArray(appData.repairs)) appData.repairs = [];
  let msg = '';
  if (id) {
    const idx = appData.repairs.findIndex(r => r.id === id);
    if (idx !== -1) appData.repairs[idx] = payload;
    msg = 'Repair entry updated';
  } else {
    appData.repairs.push(payload);
    msg = `Logged repair: ${formatCurrency(payload.cost)}`;
  }

  document.getElementById('modal-repair').classList.remove('open');
  await persistAndRender(msg);
}

// ==========================================================================
// Event Listeners & Daily Date Auto-Refresh
// ==========================================================================

function bindEvents() {
  document.querySelectorAll('.nav-tab[data-page]').forEach(btn => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });

  document.querySelectorAll('.card.clickable[data-goto]').forEach(card => {
    card.addEventListener('click', () => switchPage(card.dataset.goto));
  });

  document.getElementById('btn-open-add-petrol').addEventListener('click', () => openPetrolModal('fill'));
  document.getElementById('btn-cluster-add-petrol').addEventListener('click', () => openPetrolModal('fill'));
  document.getElementById('btn-petrol-page-add').addEventListener('click', () => openPetrolModal('fill'));
  document.getElementById('btn-cluster-update-km').addEventListener('click', () => openPetrolModal('km'));
  document.getElementById('btn-km-page-update').addEventListener('click', () => openPetrolModal('km'));

  document.getElementById('btn-replay-ignition').addEventListener('click', runIgnitionSequence);
  document.getElementById('btn-sound-toggle').addEventListener('click', async () => {
    appData.bike.soundEnabled = !appData.bike.soundEnabled;
    await persistAndRender(appData.bike.soundEnabled ? 'Sound enabled' : 'Sound muted');
  });

  // Petrol Modal
  document.querySelectorAll('#modal-mode-tabs .nav-tab').forEach(tab => {
    tab.addEventListener('click', () => setModalMode(tab.dataset.mode));
  });
  document.getElementById('petrol-amount').addEventListener('input', updateLiveLitres);
  document.getElementById('petrol-price').addEventListener('input', updateLiveLitres);
  document.getElementById('btn-close-petrol-modal').addEventListener('click', closePetrolModal);
  document.getElementById('btn-cancel-petrol').addEventListener('click', closePetrolModal);
  document.getElementById('form-petrol').addEventListener('submit', handlePetrolFormSubmit);

  document.getElementById('petrol-history-tbody').addEventListener('click', async (e) => {
    const editId = e.target.dataset.editFill;
    const delId = e.target.dataset.deleteFill;
    if (editId) openPetrolModal('fill', editId);
    if (delId && confirm('Delete this petrol fill?')) {
      appData.fills = appData.fills.filter(f => f.id !== delId);
      await persistAndRender('Fill deleted');
    }
  });

  // Budget, Default Price, Bike Purchase Price
  document.getElementById('input-monthly-budget').addEventListener('change', async (e) => {
    const val = Number(e.target.value);
    if (val > 0) {
      appData.bike.monthlyBudget = val;
      await persistAndRender();
    }
  });
  document.getElementById('input-default-price').addEventListener('change', async (e) => {
    const val = Number(e.target.value);
    if (val > 0) {
      appData.bike.defaultPetrolPrice = val;
      await persistAndRender();
    }
  });
  let bikePriceTimer = null;
  document.getElementById('input-bike-price').addEventListener('input', (e) => {
    const val = Math.max(0, Number(e.target.value || 0));
    appData.bike.purchasePrice = val;
    renderAll();
    clearTimeout(bikePriceTimer);
    bikePriceTimer = setTimeout(() => persistAndRender(), 350);
  });

  // Calculators
  let calcTimer = null;
  document.getElementById('calc-trip-km').addEventListener('input', (e) => {
    appData.calculators.tripDistanceKm = Number(e.target.value || 0);
    updateCalculators();
    clearTimeout(calcTimer);
    calcTimer = setTimeout(() => saveData(appData).catch(() => {}), 400);
  });
  document.getElementById('calc-commute-oneway').addEventListener('input', (e) => {
    appData.calculators.commuteOneWayKm = Number(e.target.value || 0);
    updateCalculators();
    clearTimeout(calcTimer);
    calcTimer = setTimeout(() => saveData(appData).catch(() => {}), 400);
  });

  // Service Modal & Table
  document.getElementById('service-tbody').addEventListener('click', (e) => {
    const id = e.target.dataset.markService;
    if (id) openServiceModal(id);
  });
  document.getElementById('btn-close-service-modal').addEventListener('click', () => {
    document.getElementById('modal-service').classList.remove('open');
  });
  document.getElementById('btn-cancel-service').addEventListener('click', () => {
    document.getElementById('modal-service').classList.remove('open');
  });
  document.getElementById('form-service').addEventListener('submit', handleServiceSubmit);

  // Repairs & Damages Modal & Table
  document.getElementById('btn-add-repair').addEventListener('click', () => openRepairModal());
  document.getElementById('btn-close-repair-modal').addEventListener('click', () => {
    document.getElementById('modal-repair').classList.remove('open');
  });
  document.getElementById('btn-cancel-repair').addEventListener('click', () => {
    document.getElementById('modal-repair').classList.remove('open');
  });
  document.getElementById('form-repair').addEventListener('submit', handleRepairSubmit);

  document.getElementById('repairs-tbody').addEventListener('click', async (e) => {
    const editId = e.target.dataset.editRepair;
    const delId = e.target.dataset.deleteRepair;
    if (editId) openRepairModal(editId);
    if (delId && confirm('Delete this repair/damage entry?')) {
      appData.repairs = (appData.repairs || []).filter(r => r.id !== delId);
      await persistAndRender('Repair entry deleted');
    }
  });

  // Backup Export / Import / Reset
  document.getElementById('btn-export-backup').addEventListener('click', () => {
    exportBackup();
    showToast('Backup file exported');
  });

  document.getElementById('input-import-backup').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        appData = await restoreBackupFile(String(reader.result));
        renderAll();
        showToast('Backup restored to SQLite backend');
      } catch (err) {
        alert(`Import failed: ${err.message}`);
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-reset-data').addEventListener('click', async () => {
    if (confirm('Reset all data back to your initial starting data?')) {
      appData = await resetData();
      renderAll();
      runIgnitionSequence();
      showToast('Data reset to initial values');
    }
  });
}

// ==========================================================================
// Gear & Top Speed Simulator (SP 125 5-Speed)
// ==========================================================================

const SP125_GEARS = [
  { gear: 1, label: '1st Gear', topSpeed: 32, bestSpeed: '10 – 15 km/h', gearEffFactor: 0.65 },
  { gear: 2, label: '2nd Gear', topSpeed: 54, bestSpeed: '20 – 30 km/h', gearEffFactor: 0.80 },
  { gear: 3, label: '3rd Gear', topSpeed: 75, bestSpeed: '35 – 45 km/h', gearEffFactor: 0.92 },
  { gear: 4, label: '4th Gear', topSpeed: 92, bestSpeed: '45 – 55 km/h', gearEffFactor: 0.98 },
  { gear: 5, label: '5th Gear', topSpeed: 105, bestSpeed: '50 – 65 km/h', gearEffFactor: 1.00 }
];

const gearState = {
  gear: 1,
  speed: 0,
  rpm: 1400,
  accelerating: false,
  braking: false,
  autoRevToTop: false,
  rafId: null,
  lastTick: 0
};

function buildGearGaugeTicks() {
  const ticksGroup = document.getElementById('gear-gauge-ticks');
  if (!ticksGroup || ticksGroup.childElementCount > 0) return;
  const cx = 160;
  const cy = 168;
  const rInner = 104;
  const rOuter = 116;
  let html = '';
  for (let i = 0; i <= 12; i++) {
    const angleDeg = -180 + (i / 12) * 180;
    const rad = (angleDeg * Math.PI) / 180;
    const isMajor = i % 2 === 0;
    const x1 = cx + (isMajor ? rInner - 3 : rInner) * Math.cos(rad);
    const y1 = cy + (isMajor ? rInner - 3 : rInner) * Math.sin(rad);
    const x2 = cx + rOuter * Math.cos(rad);
    const y2 = cy + rOuter * Math.sin(rad);
    html += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${isMajor ? '#e2e8f0' : 'rgba(255,255,255,0.22)'}" stroke-width="${isMajor ? 2 : 1.2}" />`;
    if (isMajor) {
      const val = i * 10;
      const lx = cx + 87 * Math.cos(rad);
      const ly = cy + 87 * Math.sin(rad) + 3;
      html += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="#64748b" font-size="9.5" font-family="JetBrains Mono, monospace" font-weight="500">${val}</text>`;
    }
  }
  ticksGroup.innerHTML = html;
}

function renderGearSimulator() {
  buildGearGaugeTicks();
  const g = SP125_GEARS.find(x => x.gear === gearState.gear) || SP125_GEARS[0];
  const isRedline = gearState.speed >= g.topSpeed - 0.1;

  const ratio = Math.min(1, gearState.speed / 120);
  const angle = -90 + ratio * 180;
  const offset = ARC_LEN * (1 - ratio);

  const needle = document.getElementById('gear-speed-needle');
  const arc = document.getElementById('gear-speed-arc');
  if (needle && arc) {
    needle.setAttribute('transform', `rotate(${angle.toFixed(1)} 160 168)`);
    arc.style.strokeDashoffset = offset.toFixed(1);
    arc.setAttribute('stroke', isRedline ? '#ef4444' : '#38bdf8');
  }

  const speedValEl = document.getElementById('gear-speed-val');
  speedValEl.textContent = Math.round(gearState.speed);
  speedValEl.classList.toggle('redline-blink', isRedline);

  document.getElementById('gear-speed-unit').textContent = `KM/H · GEAR ${g.gear} TOP: ${g.topSpeed} KM/H`;
  document.getElementById('gear-current-num').textContent = g.gear;
  document.getElementById('gear-best-speed').textContent = g.bestSpeed;
  document.getElementById('gear-rpm-val').textContent = `${Math.round(gearState.rpm).toLocaleString('en-IN')} RPM`;

  const rpmPct = Math.max(10, Math.min(100, ((gearState.rpm - 1200) / (9500 - 1200)) * 100));
  document.getElementById('gear-rpm-bar').style.width = `${rpmPct.toFixed(1)}%`;

  // Live Petrol Waste & Efficiency Calculation
  const optimalKmpl = 60; // Best-case SP 125 efficiency in 4th/5th at 4,000-5,500 RPM
  const rpmPenalty = gearState.rpm <= 5500
    ? 1.0
    : Math.max(0.56, 1.0 - ((gearState.rpm - 5500) / 4000) * 0.44);
  const currentKmpl = Math.max(18, Math.round(optimalKmpl * g.gearEffFactor * rpmPenalty));
  const optimalLitresPer10Km = 10 / optimalKmpl;
  const currentLitresPer10Km = 10 / currentKmpl;
  const extraLitres10Km = Math.max(0, currentLitresPer10Km - optimalLitresPer10Km);
  const wastePct = Math.max(0, Math.round(((currentLitresPer10Km - optimalLitresPer10Km) / optimalLitresPer10Km) * 100));
  const price = Number(appData.bike.defaultPetrolPrice || 113.53);
  const wasteRupees10Km = extraLitres10Km * price;

  document.getElementById('gear-est-kmpl').textContent = `~${currentKmpl} km/L`;
  const wastePctEl = document.getElementById('gear-waste-pct');
  wastePctEl.textContent = wastePct > 0 ? `+${wastePct}%` : '0%';
  wastePctEl.style.color = wastePct > 60 ? 'var(--red)' : wastePct > 20 ? 'var(--amber)' : 'var(--green)';

  const wasteRsEl = document.getElementById('gear-waste-rupees');
  wasteRsEl.textContent = formatCurrency(wasteRupees10Km);
  wasteRsEl.style.color = wastePct > 60 ? 'var(--red)' : wastePct > 20 ? 'var(--amber)' : 'var(--green)';

  const effBadge = document.getElementById('gear-eff-badge');
  if (wastePct > 60) {
    effBadge.className = 'badge badge-red';
    effBadge.textContent = 'High Fuel Waste';
  } else if (wastePct > 20) {
    effBadge.className = 'badge badge-amber';
    effBadge.textContent = 'Moderate Waste';
  } else {
    effBadge.className = 'badge badge-green';
    effBadge.textContent = 'Optimal';
  }

  document.getElementById('gear-waste-note').textContent = isRedline
    ? `Redlining ${g.label} at ${g.topSpeed} km/h (~${Math.round(gearState.rpm)} RPM) drops mileage to ~${currentKmpl} km/L — wasting ${extraLitres10Km.toFixed(2)} L (${formatCurrency(wasteRupees10Km)}) every 10 km compared to cruising in the 4,000–5,500 RPM sweet spot.`
    : `Best speed for bike & mileage in ${g.label}: ${g.bestSpeed} (4,000–5,500 RPM sweet spot).`;

  const alertEl = document.getElementById('gear-redline-alert');
  alertEl.classList.toggle('blinking', isRedline);
  alertEl.textContent = isRedline
    ? (g.gear < 5 ? 'Redline · Shift up' : 'Top speed reached')
    : `Max: ${g.topSpeed} km/h`;

  const accelBtn = document.getElementById('btn-gear-accel');
  accelBtn.classList.toggle('active', gearState.accelerating || gearState.autoRevToTop);

  // Gear table
  const tbody = document.getElementById('gear-table-body');
  if (tbody) {
    tbody.innerHTML = SP125_GEARS.map(row => `
      <tr>
        <td><strong>${row.label}</strong></td>
        <td style="color:var(--green); font-weight:600;">${row.bestSpeed}</td>
        <td class="mono" style="color:${row.gear === gearState.gear ? 'var(--accent)' : 'var(--text-primary)'};">${row.topSpeed} km/h</td>
        <td>
          <button class="btn btn-sm ${row.gear === gearState.gear ? 'btn-primary' : ''}" data-select-gear="${row.gear}">
            ${row.gear === gearState.gear ? 'Active' : 'Select'}
          </button>
        </td>
      </tr>
    `).join('');
  }

  renderGearSpeedChart(document.getElementById('chart-gear-speeds'), SP125_GEARS, gearState.gear, isRedline);
}

function stepGearPhysics(ts) {
  if (activePage !== 'gears') {
    gearState.rafId = null;
    return;
  }
  const dt = gearState.lastTick ? Math.min(0.05, (ts - gearState.lastTick) / 1000) : 0.016;
  gearState.lastTick = ts;

  const g = SP125_GEARS.find(x => x.gear === gearState.gear) || SP125_GEARS[0];
  const isAccel = gearState.accelerating || gearState.autoRevToTop;

  if (gearState.braking) {
    gearState.autoRevToTop = false;
    gearState.speed = Math.max(0, gearState.speed - 45 * dt);
  } else if (isAccel) {
    // Lower gears accelerate quicker than higher gears
    const accelRate = Math.max(14, 34 - (gearState.gear - 1) * 4.5);
    gearState.speed = Math.min(g.topSpeed, gearState.speed + accelRate * dt);
  }

  // Calculate RPM from current speed vs current gear top speed
  gearState.rpm = 1400 + (gearState.speed / g.topSpeed) * 8100;
  if (gearState.speed >= g.topSpeed - 0.1 && isAccel) {
    // Subtle rev-limiter bounce
    gearState.rpm = 9400 + Math.sin(ts * 0.04) * 140;
  }

  updateEngineRpm(gearState.rpm, isAccel && gearState.speed < g.topSpeed, appData.bike.soundEnabled);
  renderGearSimulator();

  if (isAccel || gearState.braking) {
    gearState.rafId = requestAnimationFrame(stepGearPhysics);
  } else {
    gearState.rafId = null;
    gearState.lastTick = 0;
  }
}

function ensureGearLoop() {
  if (!gearState.rafId) {
    gearState.lastTick = 0;
    gearState.rafId = requestAnimationFrame(stepGearPhysics);
  }
}

function shiftGear(delta) {
  const nextGear = Math.max(1, Math.min(5, gearState.gear + delta));
  if (nextGear === gearState.gear) return;
  gearState.gear = nextGear;
  gearState.autoRevToTop = false;
  const g = SP125_GEARS.find(x => x.gear === gearState.gear);
  if (gearState.speed > g.topSpeed) {
    gearState.speed = g.topSpeed;
  }
  gearState.rpm = 1400 + (gearState.speed / g.topSpeed) * 8100;
  startEngineSound(appData.bike.soundEnabled);
  playGearShiftSound(appData.bike.soundEnabled);
  updateEngineRpm(gearState.rpm, false, appData.bike.soundEnabled);
  renderGearSimulator();
}

function bindGearEvents() {
  const accelBtn = document.getElementById('btn-gear-accel');
  const brakeBtn = document.getElementById('btn-gear-brake');

  const startAccel = () => {
    startEngineSound(appData.bike.soundEnabled);
    gearState.accelerating = true;
    gearState.autoRevToTop = true; // Clicking once revs smoothly to top speed and blinks red!
    gearState.braking = false;
    ensureGearLoop();
  };
  const stopAccelHold = () => {
    gearState.accelerating = false;
  };

  accelBtn.addEventListener('mousedown', startAccel);
  accelBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startAccel(); });
  window.addEventListener('mouseup', stopAccelHold);
  window.addEventListener('touchend', stopAccelHold);

  const startBrake = () => {
    startEngineSound(appData.bike.soundEnabled);
    gearState.braking = true;
    gearState.accelerating = false;
    gearState.autoRevToTop = false;
    ensureGearLoop();
  };
  const stopBrake = () => {
    gearState.braking = false;
    updateEngineRpm(gearState.rpm, false, appData.bike.soundEnabled);
  };

  brakeBtn.addEventListener('mousedown', startBrake);
  brakeBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startBrake(); });
  window.addEventListener('mouseup', stopBrake);
  window.addEventListener('touchend', stopBrake);

  document.getElementById('btn-gear-up').addEventListener('click', () => shiftGear(1));
  document.getElementById('btn-gear-down').addEventListener('click', () => shiftGear(-1));

  document.getElementById('gear-table-body').addEventListener('click', (e) => {
    const gNum = Number(e.target.dataset.selectGear);
    if (gNum >= 1 && gNum <= 5) {
      shiftGear(gNum - gearState.gear);
    }
  });

  // Keyboard controls when on Gears & Speed page
  window.addEventListener('keydown', (e) => {
    if (activePage !== 'gears') return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') {
      e.preventDefault();
      startAccel();
    } else if (k === 's' || e.key === 'ArrowDown') {
      e.preventDefault();
      startBrake();
    } else if (k === 'd' || k === 'e' || e.key === 'ArrowRight') {
      e.preventDefault();
      shiftGear(1);
    } else if (k === 'a' || k === 'q' || e.key === 'ArrowLeft') {
      e.preventDefault();
      shiftGear(-1);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (activePage !== 'gears') return;
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') stopAccelHold();
    if (k === 's' || e.key === 'ArrowDown') stopBrake();
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  buildGaugeTicks();
  try {
    appData = await loadData();
  } catch (err) {
    showToast(`Backend connection failed: ${err.message}`);
    return;
  }
  bindEvents();
  bindGearEvents();
  renderAll();
  runIgnitionSequence();

  // Auto-update date & days owned every day (if left open past midnight)
  setInterval(() => {
    const currentDay = todayISO();
    if (currentDay !== lastRenderedDay) {
      renderAll();
    }
  }, 60 * 1000);
});
