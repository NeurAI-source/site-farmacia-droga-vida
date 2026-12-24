// Add the decoration once, leaving the existing hero markup and content intact.
// No per-frame JS: pause CSS animation offscreen or in a background tab.
const hero = document.querySelector('#inicio.hero');
if (hero) {
  const snow = document.createElement('div');
  snow.className = 'hero-snow';
  snow.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 16; i++) {
    const flake = document.createElement('span');
    flake.className = 'hero-snowflake';
    snow.append(flake);
  }
  hero.append(snow);
  let visible = !('IntersectionObserver' in window);
  const sync = () => snow.classList.toggle('is-visible', visible && !document.hidden);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(snow);
  }
  document.addEventListener('visibilitychange', sync);
  sync();
}
