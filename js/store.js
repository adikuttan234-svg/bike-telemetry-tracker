/**
 * store.js — Backend SQLite API client (ZERO localStorage usage).
 * Communicates with server.py using CSRF tokens and strict validation.
 */

let csrfToken = '';

async function apiRequest(url, options = {}) {
  const headers = {
    'X-Requested-With': 'BikeTelemetry',
    ...(options.headers || {})
  };
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const res = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Server error (${res.status})`);
  }
  if (json.csrfToken) {
    csrfToken = json.csrfToken;
  }
  return json;
}

export async function loadData() {
  const json = await apiRequest('/api/data', { method: 'GET' });
  return json.data;
}

export async function saveData(data) {
  const json = await apiRequest('/api/data', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data })
  });
  return json.data;
}

export async function resetData() {
  const json = await apiRequest('/api/reset', { method: 'POST' });
  return json.data;
}

export function exportBackup() {
  const a = document.createElement('a');
  a.href = '/api/backup';
  a.download = `bike-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function safeJsonReviver(key, value) {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    return undefined;
  }
  return value;
}

export async function restoreBackupFile(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.length > 2 * 1024 * 1024) {
    throw new Error('Backup file is too large (max 2 MB) or invalid.');
  }
  const parsed = JSON.parse(jsonText, safeJsonReviver);
  const candidate = parsed && parsed.data ? parsed.data : parsed;
  const json = await apiRequest('/api/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: candidate })
  });
  return json.data;
}

export function getHighestOdometer(data, excludeFillId = null, excludeOdoId = null) {
  let maxKm = 0;
  for (const log of data.odometerLogs || []) {
    if (excludeOdoId && log.id === excludeOdoId) continue;
    if (typeof log.km === 'number' && !Number.isNaN(log.km) && log.km > maxKm) {
      maxKm = log.km;
    }
  }
  for (const fill of data.fills || []) {
    if (excludeFillId && fill.id === excludeFillId) continue;
    if (typeof fill.odometer === 'number' && !Number.isNaN(fill.odometer) && fill.odometer > maxKm) {
      maxKm = fill.odometer;
    }
  }
  return maxKm;
}

export function validateOdometerReading(data, newKm, newDate, options = {}) {
  const { excludeFillId = null, excludeOdoId = null } = options;
  if (newKm === null || newKm === undefined || newKm === '') {
    return { valid: true };
  }
  const kmNum = Number(newKm);
  if (Number.isNaN(kmNum) || kmNum < 0) {
    return { valid: false, message: 'Odometer reading must be 0 or higher.' };
  }

  const readings = [];
  for (const log of data.odometerLogs || []) {
    if (excludeOdoId && log.id === excludeOdoId) continue;
    if (typeof log.km === 'number') {
      readings.push({ date: log.date || '', km: log.km, label: `odometer log (${log.date || 'undated'})` });
    }
  }
  for (const fill of data.fills || []) {
    if (excludeFillId && fill.id === excludeFillId) continue;
    if (typeof fill.odometer === 'number') {
      readings.push({ date: fill.date || '', km: fill.odometer, label: `petrol fill (${fill.date || 'undated'})` });
    }
  }

  if (newDate) {
    const sortedDesc = [...readings].sort((a, b) => b.km - a.km);
    for (const r of sortedDesc) {
      if (r.date && r.date <= newDate && kmNum < r.km) {
        return {
          valid: false,
          message: `Rejected: ${kmNum} km on ${newDate} is lower than an earlier reading of ${r.km} km (${r.label}).`
        };
      }
    }
    const sortedAsc = [...readings].sort((a, b) => a.km - b.km);
    for (const r of sortedAsc) {
      if (r.date && r.date > newDate && kmNum > r.km) {
        return {
          valid: false,
          message: `Rejected: ${kmNum} km on ${newDate} is higher than a later reading of ${r.km} km (${r.label}).`
        };
      }
    }
  } else {
    const highest = getHighestOdometer(data, excludeFillId, excludeOdoId);
    if (kmNum < highest) {
      return {
        valid: false,
        message: `Rejected: ${kmNum} km cannot be lower than your earlier reading of ${highest} km.`
      };
    }
  }

  return { valid: true };
}
