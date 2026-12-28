// The published hours are habitual; holidays and unexpected closures may differ.
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit',
  minute: '2-digit', hourCycle: 'h23'
});
const weekdayClose = { '1': 23, '2': 22 };
const formatHour = h => String(h).padStart(2, '0') + 'h';

export function storeHours(unit, now = new Date()) {
  if (!Object.hasOwn(weekdayClose, unit)) return null;
  const fields = Object.fromEntries(clock.formatToParts(now).map(({type,value})=>[type,value]));
  const weekend = fields.weekday === 'Sat' || fields.weekday === 'Sun';
  const start = weekend ? 8 : 7;
  const end = weekend ? 22 : weekdayClose[unit];
  const minute = Number(fields.hour) * 60 + Number(fields.minute);
  return { open: minute >= start * 60 && minute < end * 60,
    today: `Hoje: ${formatHour(start)} às ${formatHour(end)}` };
}

export function mountStoreHours(root = document) {
  const statuses = [...root.querySelectorAll('[data-store-status]')];
  if (!statuses.length) return;
  const refresh = () => {
    const now = new Date();
    for (const status of statuses) {
      const unit = status.dataset.storeStatus;
      const value = storeHours(unit, now);
      if (!value) continue;
      const label = value.open ? 'Aberta agora' : 'Fechada agora';
      if (status.textContent !== label) status.textContent = label;
      status.dataset.open = String(value.open);
      const today = root.querySelector(`[data-store-today="${unit}"]`);
      if (today && today.textContent !== value.today) today.textContent = value.today;
    }
  };
  refresh();
  setInterval(refresh, 60_000);
  root.addEventListener('visibilitychange', refresh);
}
