export function toDateOnlyString(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function matchesDateRange(isoDate, fromDate, toDate) {
  if (!fromDate && !toDate) return true;
  const dateStr = toDateOnlyString(isoDate);
  if (!dateStr) return false;
  if (fromDate && dateStr < fromDate) return false;
  if (toDate && dateStr > toDate) return false;
  return true;
}

export function getPresetDateRange(preset, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  if (preset === 'today') {
    return { from: today, to: today };
  }
  if (preset === '7d') {
    const start = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    return { from: start, to: today };
  }
  if (preset === '30d') {
    const start = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
    return { from: start, to: today };
  }
  return { from: '', to: '' };
}
