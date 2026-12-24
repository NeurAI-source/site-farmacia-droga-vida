// No per-frame JS: pause the CSS animation offscreen or in a background tab.
const snow = document.querySelector('.hero-snow');
if (snow) {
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
