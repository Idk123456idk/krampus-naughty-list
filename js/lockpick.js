// Lockpicking minigame, played on the back door. The picks work the pins on their own while you hold steady; now
// and then a pin binds and a skill check comes up: a needle sweeps the dial and you strike while it is inside the
// marked zone. The thin bright edge of the zone is a perfect set and pushes the lock further. A miss rattles the
// door (the household may hear it) and costs progress; too many and the pick snaps in the lock.
import { audio } from './audio.js';
import { screen } from './ui.js';

const TAU = Math.PI * 2;

export function pickLock({ stealth = 0, touch = false } = {}) {
  return new Promise(resolve => {
    const el = screen(`<div class="lockpick panel">
      <div class="q">PICKING THE LOCK</div>
      <canvas width="240" height="240"></canvas>
      <div class="lp-bar"><div class="lp-fill"></div></div>
      <div class="lp-msg">Hold steady...</div>
      <div class="lp-help">${touch ? 'TAP THE DIAL' : 'SPACE / CLICK'} when the needle is in the zone</div>
      <button class="btn" id="lp-cancel">STOP</button></div>`);
    const box = el.querySelector('.lockpick'), cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
    const fill = el.querySelector('.lp-fill'), msg = el.querySelector('.lp-msg');
    const rate = 1 / (9 - stealth * 0.6);          // seconds of work, less with Stealth
    const zone = 0.75 + stealth * 0.06;              // good zone width (radians): ~12% of the dial
    const great = 0.17 + stealth * 0.01;
    const sweep = 1.2;                               // seconds for one full turn of the needle
    let progress = 0, misses = 0, checks = 0, check = null, nextT = 1.2 + Math.random() * 1.2, flash = 0, flashCol = '', done = false;
    let last = performance.now();

    const say = (t, c = '') => { msg.textContent = t; msg.className = 'lp-msg ' + c; };
    const finish = (result) => {
      if (done) return; done = true;
      removeEventListener('keydown', onKey, true);
      setTimeout(() => { screen(''); resolve({ result, misses }); }, result === 'cancel' ? 0 : 650);
    };
    const miss = (why) => {
      misses++; check = null; nextT = 1 + Math.random() * 1.5;
      progress = Math.max(0, progress - 0.14);
      flash = 0.5; flashCol = '#ff2020';
      audio.play('metal_clang', { vol: 0.75, rate: 1.4 }); audio.play('door_knock', { vol: 0.35, rate: 1.3 });
      if (misses >= 4) { say('The pick snaps off in the lock.', 'bad'); audio.play('bone_snap', { vol: 0.6, rate: 1.6 }); finish('jammed'); return; }
      say(`${why} The door rattles. (${misses}/4)`, 'bad');
    };
    const strike = () => {
      if (done) return;
      if (!check) { // striking with no check up just scrapes the pins
        if (progress > 0.02) { progress = Math.max(0, progress - 0.04); say('Easy. Wait for the pin to bind.', 'bad'); audio.play('click_double_on', { vol: 0.3, rate: 0.7 }); }
        return;
      }
      let a = check.a - check.zone0; a = ((a % TAU) + TAU) % TAU;
      if (a <= great) { progress += 0.12; flash = 0.4; flashCol = '#fff6b0'; say('Perfect. The pin sets.', 'good'); audio.play('lock_unlock', { vol: 0.35, rate: 1.6 }); }
      else if (a <= zone) { flash = 0.3; flashCol = '#ff9a3a'; say('Got it.', 'good'); audio.play('click_double_on', { vol: 0.45 }); }
      else { miss('The pick slips.'); return; }
      check = null; checks++; nextT = 1 + Math.random() * 1.8;
    };
    const onKey = (e) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyE') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) strike(); }
      if (e.code === 'Escape') { e.stopPropagation(); finish('cancel'); }
    };
    addEventListener('keydown', onKey, true);
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); strike(); });
    box.addEventListener('pointerdown', (e) => { if (e.target === box) strike(); });
    el.querySelector('#lp-cancel').onclick = () => finish('cancel');
    audio.play('keys_jingling', { vol: 0.4 });

    const draw = () => {
      const W = 240, c = W / 2, R = 92;
      ctx.clearRect(0, 0, W, W);
      ctx.lineWidth = 14; ctx.strokeStyle = '#1b1416'; ctx.beginPath(); ctx.arc(c, c, R, 0, TAU); ctx.stroke();
      // progress ring
      ctx.lineWidth = 5; ctx.strokeStyle = '#7a1010'; ctx.beginPath(); ctx.arc(c, c, R - 16, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, progress)); ctx.stroke();
      if (check) {
        const s = check.zone0 - Math.PI / 2;
        ctx.lineWidth = 14; ctx.strokeStyle = '#e8e2d6'; ctx.beginPath(); ctx.arc(c, c, R, s, s + zone); ctx.stroke();
        ctx.strokeStyle = '#ffd84a'; ctx.beginPath(); ctx.arc(c, c, R, s, s + great); ctx.stroke();
        const a = check.a - Math.PI / 2;
        ctx.lineWidth = 4; ctx.strokeStyle = '#ff2a2a'; ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * 30, c + Math.sin(a) * 30); ctx.lineTo(c + Math.cos(a) * (R + 12), c + Math.sin(a) * (R + 12)); ctx.stroke();
      }
      ctx.fillStyle = '#2a1e20'; ctx.beginPath(); ctx.arc(c, c, 26, 0, TAU); ctx.fill();
      // keyhole
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(c, c - 5, 7, 0, TAU); ctx.fill(); ctx.fillRect(c - 3.5, c - 3, 7, 15);
      if (flash > 0) { ctx.globalAlpha = Math.min(1, flash * 2); ctx.lineWidth = 6; ctx.strokeStyle = flashCol; ctx.beginPath(); ctx.arc(c, c, R + 14, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
    };
    const tick = (now) => {
      if (done && !flash) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (!done) {
        progress += rate * dt * (check ? 0.5 : 1);
        if (check) {
          check.a += TAU / sweep * dt;
          if (check.a > check.zone0 + zone + 0.05 && check.a >= TAU) miss('Too slow.');
          else if (check.a > check.zone0 + zone + 0.35) miss('Too slow.');
        } else if ((nextT -= dt) <= 0 && progress < 0.97) {
          check = { a: 0, zone0: 1.9 + Math.random() * (TAU - 2.6 - zone) };
          audio.play('synth_warning', { vol: 0.35, rate: 1.4 });
          say('A pin binds. NOW...', 'warn');
        }
        if (progress >= 1) { progress = 1; check = null; say('Click. It opens.', 'good'); audio.play('lock_unlock', { vol: 0.6 }); finish('open'); }
      }
      flash = Math.max(0, flash - dt);
      fill.style.width = Math.round(Math.min(1, progress) * 100) + '%';
      draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
