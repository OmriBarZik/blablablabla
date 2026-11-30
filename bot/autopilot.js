// In-page autopilot for Identity Defense.
// Injected as an init script. Reads game state from window.__idgState (exposed by
// the bundle patch in identity_defense_bot.py) and drives the game only through
// normal inputs: mouse pointermove on the canvas (steer) and the Space key (fire).
(() => {
  if (window.__idgBot) return;

  // Game constants (from the game bundle).
  const W = 400;            // world width in game units
  const HUD = 116;          // bottom HUD height
  const FIRE_MS = 175, BOOST_FIRE_MS = 80;
  const BULLET_SPEED = 720;
  const EASE = 0.26;        // hero moves 26% of the way to target each frame

  // Tunables (can be overridden before load via window.__idgBotCfg).
  const cfg = Object.assign({
    shootPower: false,       // power-ups were neutral in simulation and cause stray-bullet own goals
    overdrive: true,         // overshoot the pointer target so the eased hero lands in 1-3 frames
    hyst: 0.15,              // stick with the current target (stops dithering between two)
    straysInBoost: true,     // during boost, allow overkill bullets that fly past the target
    suddenAt: 90,            // game time when sudden death starts (shooting green ends the round)
    powerCutoff: 82,         // stop taking power-ups so no triple-shot boost runs into sudden death
  }, window.__idgBotCfg || {});

  const bot = (window.__idgBot = {
    cfg,
    enabled: true,
    frames: 0,
    rounds: 0,
    lastResult: null,       // set when a round ends
    lastT: 0,
    lastTick: Date.now(),
    errors: 0,
    lastError: null,
  });

  let holding = false;
  let prevLeaked = 0, prevOwn = 0, prevLives = 3, watchState = null;
  bot.events = [];
  function watch(S, tokens, muzzleY, c) {
    if (watchState !== S) { watchState = S; prevLeaked = 0; prevOwn = 0; bot.events = []; }
    const snap = {
      t: +S.t.toFixed(2), hero: +S.hero.x.toFixed(0), tx: +S.hero.tx.toFixed(0), boost: S.boostT > 0, holding,
      muzzleY: +muzzleY.toFixed(0), c: +c.toFixed(0), tgt: bot.tgt,
      tokens: tokens.map((t) => [t.kind[0], +t.x.toFixed(0), +t.y.toFixed(0), +t.w.toFixed(0), t.hp, +t.vy.toFixed(0)]),
      bullets: S.bullets.filter((b) => !b.dead).map((b) => [+b.x.toFixed(0), +b.y.toFixed(0)]),
    };
    if (S.leaked !== prevLeaked || S.ownGoals !== prevOwn) {
      const ev = { type: S.leaked !== prevLeaked ? 'leak' : 'own', at: S.t, before: watch.prev };
      if (bot.events.length < 60) bot.events.push(ev);
      prevLeaked = S.leaked; prevOwn = S.ownGoals;
    }
    watch.prev = snap;
  }
  const HMIN = 27.6, HMAX = 372.4;   // hero clamp: min(spriteW/2,70)*0.55 with the 278x300 sprite
  function framesTo(x, aim) {
    let n = 0;
    while (Math.abs(x - aim) > 1 && n < 40) {
      if (cfg.overdrive) x = Math.max(x - EASE * x, Math.min(x + EASE * (W - x), aim));
      else x += (aim - x) * EASE;
      n++;
    }
    return n;
  }
  let curTarget = null;
  let lastState = null;
  let lastMoveX = -1;

  const isRed = (k) => k === 'hacker' || k === 'ransom';
  const isGreen = (k) => k === 'user' || k === 'control';
  const isGood = (k) => isRed(k) || k === 'power';

  function key(type) {
    window.dispatchEvent(new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true }));
  }
  function setFire(on) {
    if (on === holding) return;
    holding = on;
    key(on ? 'keydown' : 'keyup');
  }
  function moveTo(canvas, x, c) {
    x = Math.max(0, Math.min(W, x));
    if (Math.abs(x - lastMoveX) < 0.25) return;
    lastMoveX = x;
    const r = canvas.getBoundingClientRect();
    const clientX = r.left + (x / W) * r.width;
    const clientY = r.top + (200 / c) * r.height; // inside the play area
    canvas.dispatchEvent(new PointerEvent('pointermove', {
      clientX, clientY, pointerType: 'mouse', pointerId: 1, bubbles: true, cancelable: true,
    }));
  }

  // Engine-accurate: step frames; tokens checked in array order after moving; greens get an extended band.
  function firstHit(tokens, x, y, remaining, safeMode) {
    const dt = 1 / 60, gm = safeMode ? (cfg.greenMargin ?? 16) : 0;
    const cand = [];
    for (const t of tokens) {
      if (remaining.get(t) <= 0) continue;
      if (Math.abs(x - t.x) > t.w / 2) continue;
      if (t.y - t.h / 2 - 6 > y) continue;
      cand.push(t);
    }
    if (!cand.length) return null;
    let by = y;
    for (let k = 1; by > -20 && k < 80; k++) {
      by -= BULLET_SPEED * dt;
      let hit = null, green = null;
      for (const t of cand) {
        const ty = t.y + t.vy * dt * k;
        const g = isGreen(t.kind) ? gm : 0;
        if (by < ty - t.h / 2 - 6 - g || by > ty + t.h / 2 + 6 + g) continue;
        if (isGreen(t.kind)) { green = green || t; } else if (!hit) hit = t;
        if (!safeMode) { return t; }
      }
      if (green) return green;
      if (hit) return hit;
    }
    return null;
  }

  function tick() {
    requestAnimationFrame(tick);
    try {
      bot.lastTick = Date.now();
      const S = window.__idgState;
      const canvas = document.getElementById('cv');

      // Round ended -> record result once.
      if (lastState && (!S || S !== lastState || !S.running)) {
        if (lastState && !lastState.running && !lastState.__recorded) {
          lastState.__recorded = true;
          const s = lastState;
          if (s.ownGoals !== prevOwn || s.leaked !== prevLeaked) {
            bot.events.push({ type: s.ownGoals !== prevOwn ? 'own' : 'leak', at: s.t, final: true, before: watch.prev });
          }
          const n = s.blocked + s.leaked + s.ownGoals;
          bot.rounds++;
          bot.lastResult = {
            suddenDeath: !!s.suddenDeath,
            round: bot.rounds,
            score: Math.max(0, s.score + (s.suddenDeath ? 0 : Math.max(0, s.lives) * 250)),
            rawScore: s.score, lives: s.lives, blocked: s.blocked, leaked: s.leaked,
            ownGoals: s.ownGoals, defended: s.defended,
            accuracy: n ? Math.round((s.blocked / n) * 100) : 0, t: s.t,
          };
        }
      }
      if (!S || !S.running || !canvas || !bot.enabled) {
        if (holding) setFire(false);
        lastState = S || lastState;
        return;
      }
      lastState = S;
      if (holding && !S.firing) holding = false;   // window blur clears firing in the game
      bot.frames++;
      bot.lastT = S.t;

      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      const c = (W * rect.height) / rect.width;      // world height
      const heroY = c - HUD - 116;
      const muzzleY = heroY - 108 + 16 + 0.297 * 108;
      const boost = S.boostT > 0;
      const spread = boost ? [-4, 0, 4] : [0];
      const fireMs = boost ? BOOST_FIRE_MS : FIRE_MS;

      const tokens = S.tokens.filter((t) => !t.dead);
      const late = cfg.lateAt && S.t >= cfg.lateAt;
      const powerOk = late || (cfg.shootPower && S.t < cfg.powerCutoff);

      // Remaining HP after bullets already in flight are accounted for.
      const remaining = new Map(tokens.map((t) => [t, t.hp]));
      const bullets = S.bullets.filter((b) => !b.dead).sort((a, b) => b.y - a.y);
      // Highest bullets reach tokens first; process top-down.
      for (const b of bullets.slice().sort((a, b2) => a.y - b2.y)) {
        const t = firstHit(tokens, b.x, b.y, remaining);
        if (t) remaining.set(t, remaining.get(t) - 1);
      }

      // ---------- Targeting ----------
      const hx = S.hero.x;
      let best = null;
      const pxPerFrame = 60; // ~frames per second
      for (const t of tokens) {
        if (!isGood(t.kind)) continue;
        if (t.kind === 'power' && !powerOk) continue;
        const need = remaining.get(t);
        if (need <= 0) continue;
        if (t.y + t.h / 2 + 6 < -18) continue;           // not on screen yet (bullets die at y<-20)
        const topEdge = t.y - t.h / 2 - 6;
        if (topEdge > muzzleY) continue;                 // already below the muzzle
        const timeLeft = (muzzleY - topEdge) / Math.max(1, t.vy);

        // Allowed aim interval inside the token, minus columns blocked by green tokens
        // that sit between the muzzle and this target.
        const pad = (boost ? 4 : 0) + 3;
        let intervals = [[t.x - t.w / 2 + pad, t.x + t.w / 2 - pad]];
        if (intervals[0][0] > intervals[0][1]) intervals = [[t.x, t.x]];
        for (const g of tokens) {
          if (g === t || !isGreen(g.kind)) continue;
          { const T = Math.max(0, (muzzleY - (t.y + t.h / 2 + 6)) / (BULLET_SPEED + t.vy));
            const gB = g.y + g.vy * T + g.h / 2 + 6, tB = t.y + t.vy * T + t.h / 2 + 6;
            if (gB + (cfg.greenMargin ?? 16) + 14 < tB) continue; }   // clearly above target at impact
          if (g.y - g.h / 2 - 6 > muzzleY) continue;      // below muzzle: not in the way
          const lo = g.x - g.w / 2 - pad, hi = g.x + g.w / 2 + pad;
          const next = [];
          for (const [a, b] of intervals) {
            if (hi < a || lo > b) { next.push([a, b]); continue; }
            if (lo > a) next.push([a, lo]);
            if (hi < b) next.push([hi, b]);
          }
          intervals = next;
        }
        if (cfg.avoidBehind && S.t >= cfg.suddenAt - 1) {
          let alt = intervals;
          for (const g of tokens) {
            if (!isGreen(g.kind) || g.y - g.h / 2 - 6 > muzzleY) continue;
            const lo = g.x - g.w / 2 - pad, hi = g.x + g.w / 2 + pad, next = [];
            for (const [a, b] of alt) {
              if (hi < a || lo > b) { next.push([a, b]); continue; }
              if (lo > a) next.push([a, lo]);
              if (hi < b) next.push([hi, b]);
            }
            alt = next;
          }
          if (alt.length) intervals = alt; else if (cfg.avoidBehind === 'strict') continue;
        }
        intervals = intervals.map(([a, b]) => [Math.max(a, HMIN), Math.min(b, HMAX)]).filter(([a, b]) => a <= b);
        if (!intervals.length) continue;

        // Closest allowed aim point to the hero.
        let aim = null, dist = Infinity;
        for (const [a, b] of intervals) {
          const x = Math.max(a, Math.min(b, hx));
          if (Math.abs(x - hx) < dist) { dist = Math.abs(x - hx); aim = x; }
        }
        const moveTime = cfg.overdrive ? Math.max(framesTo(hx, aim) / pxPerFrame, Math.max(0, S.fireT) / 1000) : (dist < 3 ? 0 : (Math.log(dist / 3) / -Math.log(1 - EASE)) / pxPerFrame);
        const travel = Math.max(0, muzzleY - t.y) / (BULLET_SPEED + t.vy);
        const killTime = moveTime + (need - 1) * (fireMs / 1000) + travel + 0.03;
        const slack = timeLeft - killTime;
        if (slack < 0) continue;

        // Earliest-deadline-first; power-ups only when nothing red is urgent.
        let prio = slack;
        if (t.kind === 'power') prio += late ? -0.3 : 0.9;
        if (t.kind === 'ransom') {
          if (cfg.comboAware) prio += (S.combo >= 4 ? -cfg.comboAware : (slack > 0.25 ? cfg.comboAware : 0));
          else prio -= 0.15;
        }
        if (cfg.endAware) {
          const tLeak = S.t + (c - HUD - 96 + t.h / 2 - t.y) / Math.max(1, t.vy);
          if (S.t + killTime >= 120) continue;          // cannot score before the clock runs out
          if (tLeak > 120.02) prio += cfg.endAware;      // will never cost a life
        }
        if (cfg.hyst && t === curTarget) prio -= cfg.hyst;
        if (!best || prio < best.prio) best = { t, aim, prio };
      }

      curTarget = best ? best.t : null;
      let targetX = best ? best.aim : W / 2;
      if (!best) {
        // Idle: drift toward the column of the lowest visible red to pre-position.
        const reds = tokens.filter((t) => isRed(t.kind));
        if (reds.length) targetX = reds.reduce((a, b) => (b.y > a.y ? b : a)).x;
      }
      {
        const want = Math.max(HMIN, Math.min(HMAX, targetX));
        const od = cfg.overdrive ? hx + (want - hx) / EASE : want;
        moveTo(canvas, od, c);
      }

      // ---------- Fire decision ----------
      const nextX = Math.max(HMIN, Math.min(HMAX, hx + (S.hero.tx - hx) * EASE));   // where the next shot will leave from
      let safe = false;
      {
        const rem = new Map(remaining);
        let anyGood = false, anyBad = false;
        // Check both the current and next-frame muzzle position.
        const needHx = !cfg.lazyHx || (!holding && S.fireT <= 0);
        for (const [px, commit] of (needHx ? [[hx, false], [nextX, true]] : [[nextX, true]])) {
          for (const o of spread) {
            const t = firstHit(tokens, px + o, muzzleY, rem, true);
            // Stray (nothing to absorb it): a green can spawn into its path near the top.
            // Sudden death (t >= 90s): one green hit ends the round, so never risk a stray.
            if (!t) { if (!(boost && cfg.straysInBoost && (S.t < cfg.suddenAt - 1 || cfg.boostSD)) && !(late && (boost || cfg.lateSpray))) anyBad = true; continue; }
            if (isGreen(t.kind)) { anyBad = true; continue; }
            if (cfg.avoidBehind === 'strict' && S.t >= cfg.suddenAt - 1 && tokens.some((g) => isGreen(g.kind) && Math.abs(px + o - g.x) <= g.w / 2 + 1 && g.y - g.h / 2 - 6 <= muzzleY)) { anyBad = true; continue; }
            if (t.kind === 'power' && !powerOk) { anyBad = true; continue; }
            if (cfg.noWaste && commit && rem.get(t) > 1) {
              const left = (muzzleY - 12 - (t.y - t.h / 2 - 6)) / Math.max(1, t.vy);
              if (left < (rem.get(t) - 1) * (Math.ceil(fireMs / 16.667) * 16.667 / 1000) + 0.02) { anyBad = true; continue; }
            }
            anyGood = true;
            if (commit) rem.set(t, rem.get(t) - 1);
          }
        }
        safe = anyGood && !anyBad;
        bot.dbg = {hx, nextX, anyGood, anyBad, muzzleY};
      }
      setFire(safe);

      bot.tgt = best ? {kind: best.t.kind, x: best.t.x, y: best.t.y, aim: best.aim, prio: best.prio} : null;
      watch(S, tokens, muzzleY, c);
    } catch (e) {
      bot.errors++;
      bot.lastError = String(e && e.stack || e);
    }
  }
  requestAnimationFrame(tick);
})();
