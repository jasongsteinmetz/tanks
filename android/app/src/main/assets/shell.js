// Runs in the page before the game, inside the Android app only.
(() => {
  // The web view has no clipboard of its own.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => TanksApp.copy(String(text)) } });

  // Some touch screens also count as a pen, and then the page would begin with controls for a mouse.
  const ask = window.matchMedia.bind(window);
  window.matchMedia = (query) => ask(query === '(pointer: coarse)' && navigator.maxTouchPoints > 0 ? 'all' : query);

  // A browser tab in the background may go on playing. An app that was left must be silent.
  const { suspend, resume } = AudioContext.prototype;
  const wanted = new Map();
  AudioContext = class extends AudioContext {
    constructor(...args) {
      super(...args);
      wanted.set(this, true);
    }
    suspend() {
      wanted.set(this, false);
      return suspend.call(this);
    }
    resume() {
      wanted.set(this, true);
      return document.hidden ? Promise.resolve() : resume.call(this);
    }
  };
  document.addEventListener('visibilitychange', () => {
    for (const [ctx, on] of wanted) if (on) void (document.hidden ? suspend : resume).call(ctx).catch(() => {});
  });

  /** The Back button of the device. Returns false when there is nothing to go back to. */
  window.tanksBack = () => {
    const menu = document.querySelector('.menu');
    if (!menu) return false;
    const is = (name) => menu.classList.contains(name);
    if (is('none') || is('pause') || is('sub')) {
      dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }));
      return true;
    }
    const back = is('name') || is('list') ? [...menu.querySelectorAll('button')].find((b) => b.textContent === 'Back') : null;
    back?.click();
    return !!back;
  };
})();
