(() => {
  const app = document.getElementById('app');
  const viewport = window.visualViewport;
  let previous = '';
  let frame = 0;

  function fitViewport() {
    frame = 0;
    const visible = viewport && Math.abs(viewport.scale - 1) < 0.01;
    const bounds = {
      width: Math.round(visible ? viewport.width : window.innerWidth),
      height: Math.round(visible ? viewport.height : window.innerHeight),
      left: visible ? viewport.offsetLeft : 0,
      top: visible ? viewport.offsetTop : 0,
    };
    const size = JSON.stringify(bounds);
    if (!bounds.width || !bounds.height || size === previous) return;
    previous = size;
    for (const [name, value] of Object.entries(bounds)) {
      app.style.setProperty('--play-' + name, value + 'px');
    }
    window.dispatchEvent(new Event('resize'));
  }

  function scheduleFit() {
    if (!frame) frame = requestAnimationFrame(fitViewport);
  }

  fitViewport();
  window.addEventListener('resize', scheduleFit);
  window.addEventListener('orientationchange', scheduleFit);
  window.addEventListener('pageshow', scheduleFit);
  viewport?.addEventListener('resize', scheduleFit);
  viewport?.addEventListener('scroll', scheduleFit);

  const button = document.getElementById('menu-fullscreen');
  const status = document.getElementById('fullscreen-status');
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  const active = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const sync = () => {
    const fullscreen = active();
    button.textContent = fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình';
    button.setAttribute('aria-pressed', String(fullscreen));
    scheduleFit();
  };

  if (request && exit) {
    document.getElementById('fullscreen-row').hidden = false;
    button.addEventListener('click', async () => {
      status.textContent = '';
      try {
        if (active()) await exit.call(document);
        else if (root.requestFullscreen) await request.call(root, { navigationUI: 'hide' });
        else await request.call(root);
      } catch {
        status.textContent = 'Trình duyệt hiện không cho bật toàn màn hình.';
      }
    });
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
  }
})();
