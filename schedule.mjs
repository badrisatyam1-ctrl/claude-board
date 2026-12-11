// Repeating chats: when is the next run?  s = { every: 'hour'|'day'|'weekday'|'week', time: 'HH:MM', day: 0-6 }
export function nextRun(s, from = Date.now()) {
  const now = new Date(from);
  if (s.every === 'hour') { const d = new Date(now); d.setMinutes(+(s.time || '00:00').split(':')[1] || 0, 0, 0); if (d <= now) d.setHours(d.getHours() + 1); return d.getTime(); }
  const [h, m] = (s.time || '09:00').split(':').map(Number);
  const d = new Date(now); d.setHours(h, m, 0, 0);
  for (let i = 0; i < 9; i++) {
    const ok = d > now && (s.every === 'day' || (s.every === 'weekday' && d.getDay() > 0 && d.getDay() < 6) || (s.every === 'week' && d.getDay() === +(s.day ?? 1)));
    if (ok) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return null;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function describe(s) {
  if (!s?.every) return '';
  if (s.every === 'hour') return `Every hour at :${(s.time || '00:00').split(':')[1] || '00'}`;
  return `${{ day: 'Every day', weekday: 'Weekdays', week: `Every ${DAYS[+(s.day ?? 1)]}` }[s.every]} at ${s.time || '09:00'}`;
}
