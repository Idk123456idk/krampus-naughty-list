import { $, setHud } from './ui.js';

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

    if (matchMedia('(pointer: coarse)').matches) this.activate();
    document.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') this.activate();
    }, { capture: true });

    this.root.addEventListener('pointerdown', e => this.hold(e));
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

  update() {
    if (!this.active) return;
    const { mode, drive, house } = this.game;
    let view = '';
    if (!this.screen.firstElementChild && !this.fade.classList.contains('on')) {
      if (mode === drive && drive?.car && !drive.done && !drive.busy && !drive.choosing) {
        view = drive.foot ? 'foot' : 'car';
      } else if (mode === house && house?.k && !house.k.dead && !house.over) {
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
    if (view === 'car') {
      setHud('touch-van', drive.dir === 'to' && drive.parked() ? 'START JOB' : 'GET OUT');
    } else if (view === 'foot') {
      this.getIn.toggleAttribute('hidden', !drive.nearVan());
      this.enter.toggleAttribute('hidden', !drive.canEnterHouse());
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
