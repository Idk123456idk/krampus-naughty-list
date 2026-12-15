import { $, setHud } from './ui.js';

const SETTINGS_KEY = 'krampus-touch-controls-v1';
const SETTINGS = {
  size: {
    label: 'BUTTON SIZE',
    defaultValue: 'standard',
    options: [['compact', 'COMPACT'], ['standard', 'STANDARD'], ['large', 'LARGE']],
  },
  layout: {
    label: 'CONTROL SIDES',
    defaultValue: 'standard',
    options: [['standard', 'STEERING LEFT'], ['swapped', 'STEERING RIGHT']],
  },
};

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.root = $('touch-controls');
    this.screen = $('screen');
    this.fade = $('fade');
    this.getIn = $('touch-get-in');
    this.enter = $('touch-enter');
    this.runButtons = this.root.querySelectorAll('[data-run]');
    this.pointers = new Map();
    this.view = '';
    this.running = false;
    this.tap = null;
    this.active = false;
    this.settings = this.loadSettings();
    this.applySettings();

    if (matchMedia('(pointer: coarse)').matches) this.activate();
    document.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') this.activate();
    }, { capture: true });

    this.root.addEventListener('pointerdown', e => this.hold(e));
    // Cancel Safari's long-press gesture on held buttons while pointer events drive the game.
    this.root.addEventListener('touchstart', e => {
      if (e.target.closest('[data-hold]')) e.preventDefault();
    }, { passive: false });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.root.addEventListener(type, e => this.release(e.pointerId));
    }
    this.root.addEventListener('contextmenu', e => e.preventDefault());
    this.root.addEventListener('click', e => this.action(e));

    const canvas = game.canvas;
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' && e.isPrimary && this.canTap()) {
        this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    });
    canvas.addEventListener('pointermove', e => {
      if (this.tap?.id === e.pointerId && this.tapDistance(e) > 14) this.tap = null;
    });
    canvas.addEventListener('pointerup', e => {
      if (this.tap?.id !== e.pointerId) return;
      const tapped = this.tapDistance(e) <= 14;
      this.tap = null;
      if (tapped && this.canTap() && document.elementFromPoint(e.clientX, e.clientY) === canvas) {
        game.mode.onDown(e);
      }
    });
    canvas.addEventListener('pointercancel', e => {
      if (this.tap?.id === e.pointerId) this.tap = null;
    });
    addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });
  }

  activate() {
    if (this.active) return;
    this.active = true;
    document.documentElement.classList.add('touch-input');
  }

  loadSettings() {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)); } catch { }
    return Object.fromEntries(Object.entries(SETTINGS).map(([key, { options, defaultValue }]) => {
      const saved = stored?.[key];
      return [key, options.some(([value]) => value === saved) ? saved : defaultValue];
    }));
  }

  applySettings() {
    document.documentElement.dataset.touchSize = this.settings.size;
    document.documentElement.dataset.touchLayout = this.settings.layout;
  }

  renderSettings(panel) {
    panel.innerHTML = `<h2>TOUCH CONTROLS</h2>
      <form class="touch-settings">
        ${Object.entries(SETTINGS).map(([key, { label, options }]) => `<fieldset>
          <legend>${label}</legend>
          <div class="touch-options">
            ${options.map(([value, name]) => `<label class="touch-option">
              <input type="radio" name="${key}" value="${value}" ${this.settings[key] === value ? 'checked' : ''}>
              <span class="btn">${name}</span>
            </label>`).join('')}
          </div>
          ${key === 'layout' ? '<p>Swaps the control groups when driving, walking, and indoors.</p>' : ''}
        </fieldset>`).join('')}
      </form>`;
    panel.querySelector('form').addEventListener('change', ({ target }) => {
      this.settings[target.name] = target.value;
      this.applySettings();
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { }
    });
  }

  update() {
    if (!this.active) return;
    const { mode, drive, house } = this.game;
    let view = '';
    if (!this.screen.firstElementChild && !this.fade.classList.contains('on')) {
      if (mode === drive && drive?.car && !drive.done && !drive.busy && !drive.choosing) {
        view = drive.foot ? 'foot' : 'car';
      } else if (mode === house && house?.ready && !house.k.dead && !house.over) {
        view = 'house';
      }
    }
    if (view !== this.view) {
      this.reset();
      this.view = view;
      this.root.dataset.view = view;
      this.root.hidden = !view;
      setHud('touch-hint', view === 'foot' ? 'TAP TO WALK' :
        view === 'house' ? 'TAP TO MOVE / USE' : '');
    }
    if (view === 'foot' || view === 'house') {
      const can = !!mode.canPack?.();
      for (const b of this.root.querySelectorAll(`[data-layout="${view}"] .touch-sack`)) b.toggleAttribute('hidden', !can);
    }
    if (view === 'car') {
      setHud('touch-van', drive.dir === 'to' && drive.parked() ? 'START JOB' : drive.canEnterFree?.() ? 'BREAK IN' : drive.canGoHome?.() ? 'GO HOME' : 'GET OUT');
    } else if (view === 'foot') {
      this.getIn.toggleAttribute('hidden', !drive.nearVan());
      this.enter.toggleAttribute('hidden', !drive.canEnterHouse());
      setHud('touch-enter', drive.free ? 'BREAK IN' : 'START JOB');
    }
  }

  canTap() {
    this.update();
    return this.view === 'foot' || this.view === 'house';
  }

  tapDistance(e) {
    return Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y);
  }

  hold(e) {
    const button = e.target.closest('[data-hold]');
    if (!button || e.button !== 0 || !this.view) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, button);
    button.classList.add('sel');
  }

  release(id) {
    const button = this.pointers.get(id);
    if (!button) return;
    this.pointers.delete(id);
    if (!this.isHeld(button.dataset.hold)) button.classList.remove('sel');
  }

  isHeld(code) {
    for (const button of this.pointers.values()) {
      if (button.dataset.hold === code) return true;
    }
    return false;
  }

  setRun(running) {
    this.running = running;
    for (const button of this.runButtons) {
      button.setAttribute('aria-pressed', String(running));
    }
  }

  reset() {
    this.tap = null;
    for (const id of this.pointers.keys()) this.release(id);
    if (this.running) this.setRun(false);
  }

  action(e) {
    const button = e.target.closest('button');
    if (!button) return;
    this.update();
    if (!this.view || button.closest('[data-layout]').dataset.layout !== this.view || button.hidden) return;
    const mode = this.game.mode;
    if (button.hasAttribute('data-run')) this.setRun(!this.running);
    else if (button.hasAttribute('data-stop')) mode.stop();
    else if (button.dataset.zoom) mode.zoom(Number(button.dataset.zoom));
    else if (button.dataset.key) mode.onKey({ code: button.dataset.key });
  }
}
