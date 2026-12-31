/**
 * calculations.js — Mileage, refills, services, repairs, total spend, forecasts, and .ics export.
 */

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysBetween(startISO, endISO) {
  if (!startISO || !endISO) return 0;
  const start = new Date(`${startISO}T00:00:00`);
  const end = new Date(`${endISO}T00:00:00`);
  return Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
}

export function addDaysISO(dateISO, days) {
  const d = new Date(`${dateISO}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addMonthsISO(dateISO, months) {
  const d = new Date(`${dateISO}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateNice(dateISO) {
  if (!dateISO) return 'Unknown';
  const d = new Date(`${dateISO}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateISO;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatCurrency(amount) {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return '₹' + Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
}

export function getOdometerTimeline(data) {
  const points = [];
  for (const log of data.odometerLogs) {
    if (typeof log.km === 'number' && !Number.isNaN(log.km)) {
      points.push({
        id: log.id,
        date: log.date || '',
        km: log.km,
        note: log.note || 'Odometer update',
        source: log.source || 'manual'
      });
    }
  }
  for (const fill of data.fills) {
    if (typeof fill.odometer === 'number' && !Number.isNaN(fill.odometer)) {
      points.push({
        id: `fill-odo-${fill.id}`,
        date: fill.date || '',
        km: fill.odometer,
        note: `Petrol fill (${formatCurrency(fill.amount)})`,
        source: 'fill'
      });
    }
  }
  points.sort((a, b) => {
    if (a.date && b.date && a.date !== b.date) return a.date.localeCompare(b.date);
    return a.km - b.km;
  });
  return points;
}

export function getLatestOdometer(data) {
  let maxKm = 0;
  let latestDate = data.bike.purchaseDate;
  for (const pt of getOdometerTimeline(data)) {
    if (pt.km >= maxKm) {
      maxKm = pt.km;
      if (pt.date) latestDate = pt.date;
    }
  }
  return { km: maxKm, date: latestDate };
}

export function computeMileage(data) {
  const fills = data.fills;
  const { km: latestKm } = getLatestOdometer(data);

  const ordered = fills.map((f, idx) => ({ ...f, _idx: idx })).sort((a, b) => {
    if (a.date && b.date && a.date !== b.date) return a.date.localeCompare(b.date);
    if (typeof a.odometer === 'number' && typeof b.odometer === 'number') return a.odometer - b.odometer;
    return a._idx - b._idx;
  });

  const fullTankSegments = [];
  let lastFullIdx = -1;

  for (let i = 0; i < ordered.length; i++) {
    const f = ordered[i];
    if (f.fullTank && typeof f.odometer === 'number' && !Number.isNaN(f.odometer)) {
      if (lastFullIdx !== -1) {
        const prevFull = ordered[lastFullIdx];
        const kmTravelled = f.odometer - prevFull.odometer;
        let litresSum = 0;
        for (let j = lastFullIdx + 1; j <= i; j++) {
          litresSum += Number(ordered[j].litres || 0);
        }
        if (kmTravelled > 0 && litresSum > 0) {
          fullTankSegments.push({
            fromKm: prevFull.odometer,
            toKm: f.odometer,
            date: f.date || todayISO(),
            kmTravelled,
            litres: litresSum,
            kmpl: kmTravelled / litresSum
          });
        }
      }
      lastFullIdx = i;
    }
  }

  const totalLitres = fills.reduce((acc, f) => acc + Number(f.litres || 0), 0);
  const estimateKmpl = totalLitres > 0 && latestKm > 0 ? latestKm / totalLitres : 50;

  if (fullTankSegments.length > 0) {
    const latestSegment = fullTankSegments[fullTankSegments.length - 1];
    const totalSegKm = fullTankSegments.reduce((s, seg) => s + seg.kmTravelled, 0);
    const totalSegLitres = fullTankSegments.reduce((s, seg) => s + seg.litres, 0);
    return {
      kmpl: latestSegment.kmpl,
      averageAccurateKmpl: totalSegKm / totalSegLitres,
      isEstimate: false,
      label: 'accurate',
      segments: fullTankSegments
    };
  }

  return {
    kmpl: estimateKmpl,
    averageAccurateKmpl: null,
    isEstimate: true,
    label: 'estimate',
    segments: []
  };
}

export function computeNextRefill(data, mileageResult) {
  const fills = data.fills;
  if (!fills.length) return null;
  const latestFill = fills[fills.length - 1];
  const { km: latestOdo } = getLatestOdometer(data);
  const baseKm = typeof latestFill.odometer === 'number' && !Number.isNaN(latestFill.odometer)
    ? latestFill.odometer
    : latestOdo;
  const fillLitres = Number(latestFill.litres || 0);
  const rangeKm = fillLitres * mileageResult.kmpl;
  const nextRefillKm = Math.round(baseKm + rangeKm);
  const remainingKm = Math.max(0, nextRefillKm - latestOdo);

  return {
    nextRefillKm,
    rangeKm: Math.round(rangeKm),
    remainingKm,
    baseKm,
    usedFallbackOdo: !(typeof latestFill.odometer === 'number' && !Number.isNaN(latestFill.odometer)),
    isApproximate: true
  };
}

export function computeTankStatus(data, mileageResult) {
  const { km: latestOdo } = getLatestOdometer(data);
  const capacity = Number(data.bike.tankCapacityLitres || 11.2);
  const reserve = Number(data.bike.reserveLitres || 1.8);
  const totalLitresBought = data.fills.reduce((s, f) => s + Number(f.litres || 0), 0);
  const startingFuel = data.bike.startedOnReserve ? 1.4 : capacity * 0.5;
  const consumed = mileageResult.kmpl > 0 ? latestOdo / mileageResult.kmpl : 0;
  const estimatedLitres = Math.max(0, Math.min(capacity, startingFuel + totalLitresBought - consumed));
  const percent = Math.max(0, Math.min(100, (estimatedLitres / capacity) * 100));
  const isReserve = estimatedLitres <= reserve;

  return {
    estimatedLitres,
    capacity,
    reserve,
    percent,
    isReserve,
    segmentsActive: Math.max(1, Math.min(8, Math.round((percent / 100) * 8)))
  };
}

export function getServiceSchedule(data) {
  const today = todayISO();
  const { km: currentKm } = getLatestOdometer(data);
  const list = data.services.map(s => ({ ...s }));

  const lastService = list[list.length - 1];
  if (lastService && lastService.status === 'done') {
    const nextNum = lastService.number + 1;
    const baseKm = lastService.completedKm ?? lastService.kmMax;
    const baseDate = lastService.completedDate || lastService.dueDateMax;
    const dueDate = addMonthsISO(baseDate, 6);
    list.push({
      id: `srv-auto-${nextNum}`,
      number: nextNum,
      label: `${nextNum}th Service`,
      kmMin: baseKm + 5500,
      kmMax: baseKm + 6000,
      daysMin: null,
      daysMax: null,
      dueDateMin: addDaysISO(dueDate, -15),
      dueDateMax: dueDate,
      status: 'upcoming',
      completedDate: '',
      completedKm: null,
      cost: null,
      notes: 'Every 6,000 km or 6 months',
      isDynamic: true
    });
  }

  return list.map(srv => {
    if (srv.status === 'done') {
      return { ...srv, state: 'done', stateLabel: 'Completed' };
    }
    const isOverdueByKm = currentKm > srv.kmMax;
    const isOverdueByDate = srv.dueDateMax && today > srv.dueDateMax;
    const isDueSoonByKm = currentKm >= srv.kmMin && currentKm <= srv.kmMax;
    const daysToMax = srv.dueDateMax ? daysBetween(today, srv.dueDateMax) : 999;
    const isDueSoonByDate = (srv.dueDateMin && today >= srv.dueDateMin) || (daysToMax <= 21 && daysToMax >= 0);

    if (isOverdueByKm || isOverdueByDate) {
      return { ...srv, state: 'overdue', stateLabel: 'Overdue' };
    }
    if (isDueSoonByKm || isDueSoonByDate) {
      return { ...srv, state: 'due-soon', stateLabel: 'Due Soon' };
    }
    return { ...srv, state: 'upcoming', stateLabel: 'Scheduled' };
  });
}

export function evaluateReminders(data) {
  const today = todayISO();
  return (data.reminders || []).map(rem => {
    const daysLeft = daysBetween(today, rem.dueDate);
    let state = 'ok';
    let stateLabel = 'Valid';
    if (daysLeft < 0) {
      state = 'overdue';
      stateLabel = `Overdue by ${Math.abs(daysLeft)}d`;
    } else if (daysLeft <= 30) {
      state = 'due-soon';
      stateLabel = `Due in ${daysLeft}d`;
    }
    return { ...rem, daysLeft, state, stateLabel };
  });
}

export function downloadReminderICS(reminder) {
  const dateCompact = (reminder.dueDate || todayISO()).replace(/-/g, '');
  const nextDayCompact = addDaysISO(reminder.dueDate || todayISO(), 1).replace(/-/g, '');
  const uid = `${reminder.id}-${dateCompact}@bike-tracker.local`;
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const escapeICS = (str) => String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bike Mileage Tracker//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART;VALUE=DATE:${dateCompact}`,
    `DTEND;VALUE=DATE:${nextDayCompact}`,
    `SUMMARY:${escapeICS(reminder.title)}`,
    `DESCRIPTION:${escapeICS(reminder.notes || 'Bike reminder')}`,
    'BEGIN:VALARM',
    'TRIGGER:-P7D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeICS(`Upcoming: ${reminder.title}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `reminder-${reminder.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function computeDashboardMetrics(data) {
  const today = todayISO();
  const daysOwned = Math.max(1, daysBetween(data.bike.purchaseDate, today));
  const { km: odometer } = getLatestOdometer(data);
  const totalPetrolCost = data.fills.reduce((s, f) => s + Number(f.amount || 0), 0);
  const totalLitres = data.fills.reduce((s, f) => s + Number(f.litres || 0), 0);
  const avgFillAmount = data.fills.length ? totalPetrolCost / data.fills.length : 0;

  const currentMonth = today.slice(0, 7);
  const thisMonthSpend = data.fills.reduce((s, f) => {
    const fMonth = f.date ? f.date.slice(0, 7) : currentMonth;
    return fMonth === currentMonth ? s + Number(f.amount || 0) : s;
  }, 0);

  const mileage = computeMileage(data);
  const petrolCostPerKm = odometer > 0 ? totalPetrolCost / odometer : 0;
  const avgKmPerDay = odometer / daysOwned;
  const nextRefill = computeNextRefill(data, mileage);
  const tank = computeTankStatus(data, mileage);
  const services = getServiceSchedule(data);
  const nextService = services.find(s => s.status !== 'done') || services[services.length - 1];

  const totalServiceCost = data.services.reduce((s, srv) => s + Number(srv.cost || 0), 0);
  const totalRepairCost = (data.repairs || []).reduce((s, r) => s + Number(r.cost || 0), 0);
  const bikePurchasePrice = Number(data.bike.purchasePrice || 0);
  const runningCost = totalPetrolCost + totalServiceCost + totalRepairCost;
  const grandTotalCost = bikePurchasePrice + runningCost;
  const totalCostPerKm = odometer > 0 ? runningCost / odometer : 0;

  const reminders = evaluateReminders(data);

  const price = Number(data.bike.defaultPetrolPrice || 113.53);
  const weekEstKm = avgKmPerDay * 7;
  const monthEstKm = avgKmPerDay * 30;
  const weekEstCost = mileage.kmpl > 0 ? (weekEstKm / mileage.kmpl) * price : 0;
  const monthEstCost = mileage.kmpl > 0 ? (monthEstKm / mileage.kmpl) * price : 0;

  const dailySpendRate = totalPetrolCost / daysOwned;
  const nextMonthForecast = Math.round((dailySpendRate * 30 + monthEstCost) / 2);
  const isEcoActive = mileage.kmpl >= Number(data.bike.ecoTargetKmpl || 55);

  return {
    today,
    daysOwned,
    odometer,
    totalPetrolCost,
    totalLitres,
    avgFillAmount,
    thisMonthSpend,
    mileage,
    costPerKm: petrolCostPerKm,
    avgKmPerDay,
    nextRefill,
    tank,
    services,
    nextService,
    totalServiceCost,
    totalRepairCost,
    bikePurchasePrice,
    runningCost,
    grandTotalCost,
    totalCostPerKm,
    reminders,
    weekEstKm,
    monthEstKm,
    weekEstCost,
    monthEstCost,
    nextMonthForecast,
    isEcoActive
  };
}
