// One shared observer for the seasonal decorations. No per-frame JavaScript.
const zones = [
  ['#inicio.hero', 'hero', 16],
  ['#natal .christmas-copy', 'greeting', 10],
  ['#instagram .instagram-copy', 'instagram', 12],
  ['body > footer', 'footer', 16],
];
const layers = new Map();
const supported = 'IntersectionObserver' in window;
const sync = snow => snow.classList.toggle('is-visible', layers.get(snow) && !document.hidden);
const observer = supported ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    layers.set(entry.target, entry.isIntersecting);
    sync(entry.target);
  }
}) : null;
for (const [selector, zone, count] of zones) {
  const host = document.querySelector(selector);
  if (!host) continue;
  const snow = document.createElement('div');
  snow.className = 'hero-snow';
  snow.dataset.snowZone = zone;
  snow.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    const flake = document.createElement('span');
    flake.className = 'hero-snowflake';
    snow.append(flake);
  }
  host.append(snow);
  layers.set(snow, !supported);
  observer?.observe(snow);
  sync(snow);
}
document.addEventListener('visibilitychange', () => layers.forEach((_, snow) => sync(snow)));
