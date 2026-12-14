'use strict';
/* ==========================================================================
   Radar tools: the range and bearing line (right-drag, or Alt-drag, on the radar; it sticks to aircraft),
   the conflict probe (pairs that will lose separation in the next two minutes, drawn ahead of time),
   wake turbulence categories and the spacing behind heavier aircraft on final, the view from the tower
   in fog (what the tower can't see shows only as a ground radar target), and clearances by datalink
   (PDC for the departure clearance, CPDLC for the frequency change to the en-route centre).
   The radar tool bar (bottom left of the radar), for mouse, touch and keyboard:
   - Line: click two points or aircraft for a range and bearing line (up to four stay up; right-drag
     still draws one straight away). Clear takes them all down.
   - Vectors: a predicted track line ahead of every aircraft, 1, 2 or 3 minutes long, with a tick each
     minute. V with an aircraft selected sets its own (off, 1, 2, 3) on top of the global one.
   - Alert: pick two aircraft and a distance; the scope warns when they get closer than that (and within
     1,000 ft), even where the automatic conflict alert wouldn't.
   - Pad: type a note into the selected aircraft's data block (the scratchpad). The assigned altitude you
     write on the strip shows in the data block too.
   ========================================================================== */
(() => {
  // ICAO wake categories: J (A380), H (heavy), M, L
  const wakeOf = ac => ac.type === 'A388' ? 'J' : ac.perf && ac.perf.heavy ? 'H' : ['DHC6'].includes(ac.type) ? 'L' : 'M';
  // the distance a follower must keep behind its leader on final (NM)
  const WAKE = { J: { J: 4, H: 6, M: 7, L: 8 }, H: { H: 4, M: 5, L: 6 }, M: { L: 5 } };
  const wakeNeed = (lead, foll) => ((WAKE[wakeOf(lead)] || {})[wakeOf(foll)]) || 3;

  const RT = {
    wakeOf, wakeNeed,
    rbl: null, rbls: [], drag: null, probe: [], t: 0, mode: null, pick: null, watch: [], alertNm: 5,
    // ---------- the range and bearing line ----------
    init() {
      const cv = R.cv; if (!cv || this.inited) return; this.inited = true;
      const tf = () => R.tf('radar');
      const toGame = (sx, sy) => { const T = tf(); return { x: (sx - T.X(0)) / T.sc, y: (T.Y(0) - sy) / T.sc }; };
      const local = e => { const b = cv.getBoundingClientRect(); return { x: (e.clientX - b.left) * (R.w / b.width || 1), y: (e.clientY - b.top) * (R.h / b.height || 1) }; };
      const near = p => { let best = null, bd = 16; for (const h of R.hits || []) { const d = Math.hypot(h.x - p.x, h.y - p.y); if (d < bd) { bd = d; best = h.ac; } } return best; };
      const end = p => { const ac = near(p); return ac ? { ac } : toGame(p.x, p.y); };
      cv.addEventListener('contextmenu', e => { const p = local(e); if (R.viewAt(p.x, p.y) === 'radar') e.preventDefault(); });
      cv.addEventListener('mousedown', e => {
        const p = local(e);
        if (R.viewAt(p.x, p.y) !== 'radar' || !(e.button === 2 || e.altKey)) return;
        e.preventDefault(); e.stopImmediatePropagation();
        this.drag = { a: end(p), b: toGame(p.x, p.y) };
      }, true);
      window.addEventListener('mousemove', e => { if (!this.drag) return; const p = local(e); this.drag.b = end(p); this.rbl = { a: this.drag.a, b: this.drag.b }; }, true);
      window.addEventListener('mouseup', e => {
        if (!this.drag) return; e.stopImmediatePropagation();
        const d = this.drag; this.drag = null;
        const a = this.pt(d.a), b = this.pt(d.b);
        if (a && b && dist(a.x, a.y, b.x, b.y) > 0.3) this.addRbl(d.a, d.b); else this.rbls = []; // a click without a drag clears them
        this.rbl = null;
      }, true);
      window.addEventListener('keydown', e => { const t = document.activeElement; if (e.key === 'Escape' && !(t && ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName))) { this.rbl = null; this.rbls = []; this.mode = null; this.pick = null; this.renderBar(true); } });
      this.bar();
    },
    pt(e) { if (!e) return null; if (e.ac) return S.aircraft.includes(e.ac) ? e.ac : null; return e; },
    addRbl(a, b) { this.rbls.push({ a, b }); if (this.rbls.length > 4) this.rbls.shift(); },

    // ---------- the tool bar ----------
    bar() {
      const wrap = document.querySelector('#scopeWrap'); if (!wrap || document.querySelector('#rtBar')) return;
      const el = document.createElement('div'); el.id = 'rtBar'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Radar tools');
      wrap.appendChild(el);
      el.addEventListener('click', e => this.barClick(e));
      el.addEventListener('change', e => { if (e.target.id === 'rtNm') this.alertNm = +e.target.value; });
      el.addEventListener('keydown', e => { if (e.target.id === 'rtPad') { e.stopPropagation(); if (e.key === 'Enter') { this.setPad(e.target.value); this.padOpen = false; this.renderBar(true); } if (e.key === 'Escape') { this.padOpen = false; this.renderBar(true); } } });
      this.renderBar(true);
      setInterval(() => { try { this.renderBar(); } catch (er) { } }, 500);
    },
    vecGlobal() { return (window.Settings && Settings.p.ctl && Settings.p.ctl.vec) || 0; },
    renderBar(force) {
      const el = document.querySelector('#rtBar'); if (!el) return;
      const show = typeof S !== 'undefined' && S.running && R.rects && R.rects.radar;
      el.style.display = show ? '' : 'none'; if (!show) return;
      const sel = S.sel && S.aircraft.includes(S.sel) && !onGround(S.sel) ? S.sel : null;
      const key = [this.mode, this.pick && this.pick.cs, this.vecGlobal(), sel && sel.cs, sel && sel.vecMin, this.rbls.length, this.watch.length, this.padOpen, this.alertNm, R.rects.radar.x, R.rects.radar.y].join('|');
      if (!force && el.dataset.key === key) return; el.dataset.key = key;
      const r = R.rects.radar; el.style.left = (r.x + 10) + 'px'; el.style.bottom = (R.h - r.y - r.h + 30) + 'px';
      const on = m => this.mode === m ? ' on' : '', v = this.vecGlobal();
      const hint = this.mode === 'line' ? (this.pick ? 'Click the other end' : 'Click the first end: an aircraft or a point') : this.mode === 'alert' ? (this.pick ? `Now the second aircraft (with ${this.pick.cs})` : 'Click the first aircraft') : '';
      el.innerHTML = `<button class="cbtn${on('line')}" data-t="line" aria-pressed="${this.mode === 'line'}" title="Range and bearing line between two points or aircraft">Line</button>`
        + `<button class="cbtn${v ? ' on' : ''}" data-t="vec" title="Predicted track lines for every aircraft">Vectors ${v ? v + ' min' : 'off'}</button>`
        + (sel ? `<button class="cbtn${sel.vecMin ? ' on' : ''}" data-t="vec1" title="A track line for ${sel.cs} only (V)">${sel.cs} ${sel.vecMin ? sel.vecMin + ' min' : 'vector'}</button>` : '')
        + `<button class="cbtn${on('alert')}" data-t="alert" aria-pressed="${this.mode === 'alert'}" title="Warn me when two aircraft get closer than…">Alert</button><select id="rtNm" class="cbtn" aria-label="Alert distance">${[3, 5, 8, 10].map(n => `<option value="${n}"${n === this.alertNm ? ' selected' : ''}>${n} NM</option>`).join('')}</select>`
        + (sel ? (this.padOpen ? `<input id="rtPad" maxlength="8" placeholder="pad" value="${esc((sel.strip && sel.strip.pad) || '')}" aria-label="Scratchpad for ${sel.cs}" autocomplete="off">` : `<button class="cbtn" data-t="pad" title="Scratchpad: a note in ${sel.cs}'s data block">Pad</button>`) : '')
        + (this.rbls.length || this.watch.length ? `<button class="cbtn" data-t="clear" title="Take down the lines and alerts">Clear ${this.rbls.length + this.watch.length}</button>` : '')
        + (hint ? `<span class="rth">${hint}</span>` : '');
      if (this.padOpen) { const i = el.querySelector('#rtPad'); if (i) { i.focus(); i.select(); } }
    },
    setMode(m) { this.mode = this.mode === m ? null : m; this.pick = null; this.renderBar(true); },
    barClick(e) {
      const b = e.target.closest('button[data-t]'); if (!b) return;
      const t = b.dataset.t, sel = S.sel;
      if (t === 'line' || t === 'alert') return this.setMode(t);
      if (t === 'vec') { const c = Settings.p.ctl; c.vec = ((c.vec || 0) + 1) % 4; Settings.save(); }
      if (t === 'vec1' && sel) sel.vecMin = ((sel.vecMin || 0) + 1) % 4;
      if (t === 'pad' && sel) this.padOpen = true;
      if (t === 'clear') { this.rbls = []; this.watch = []; this.rbl = null; }
      this.renderBar(true);
    },
    setPad(v) { const a = S.sel; if (!a || !window.Ctl) return; Ctl.st(a).pad = String(v || '').toUpperCase().slice(0, 8).trim(); },
    // a click on the radar while a tool is on
    toolClick(x, y, hit, view) {
      if (!this.mode || view !== 'radar') return false;
      const T = R.tf('radar'), p = hit ? { ac: hit } : { x: (x - T.X(0)) / T.sc, y: (T.Y(0) - y) / T.sc };
      if (this.mode === 'line') {
        if (!this.pick) { this.pick = p; this.pick.cs = hit ? hit.cs : 'point'; }
        else { this.addRbl(this.pick, p); this.pick = null; this.mode = null; }
      } else if (this.mode === 'alert') {
        if (!hit || onGround(hit)) return true;
        if (!this.pick) this.pick = hit;
        else if (hit !== this.pick) { this.arm(this.pick, hit, this.alertNm); this.pick = null; this.mode = null; }
      }
      this.renderBar(true); return true;
    },
    arm(a, b, nm) {
      this.watch = this.watch.filter(w => !((w.a === a && w.b === b) || (w.a === b && w.b === a)));
      this.watch.push({ a, b, nm, hot: false });
      UI.log('SYS', `Alert armed: ${a.cs} and ${b.cs} closer than ${nm} NM within 1,000 ft.`, 'sys');
    },
    // the alerts you armed, once a second
    watchStep() {
      this.watch = this.watch.filter(w => S.aircraft.includes(w.a) && S.aircraft.includes(w.b) && !onGround(w.a) && !onGround(w.b));
      for (const w of this.watch) {
        const d = dist(w.a.x, w.a.y, w.b.x, w.b.y), v = Math.abs(w.a.alt - w.b.alt);
        w.d = d; const now = d < w.nm && v < 1000;
        if (now && !w.hot) { w.hot = true; Radio.alert && Radio.alert('ca'); UI.log('SYS', `⚠ Your alert: ${w.a.cs} and ${w.b.cs} are ${d.toFixed(1)} NM apart, ${Math.round(v / 100) * 100} ft vertically.`, 'alert'); }
        else if (!now && w.hot && (d > w.nm + 0.5 || v > 1200)) w.hot = false;
      }
    },

    // ---------- every second: the probe, wake spacing ----------
    step(dt) {
      this.t += dt; if (this.t < 1) return; this.t = 0;
      this.watchStep();
      const air = S.aircraft.filter(a => !onGround(a) && a.alt > 300);
      // linear projection, altitude moving toward its target
      const at = (a, t) => { const r = a.hdg * Math.PI / 180, d = a.spd / 3600 * t; const vs = (a.vs || 0) * t; const alt = a.vs > 0 ? Math.min(a.alt + vs, Math.max(a.tgtAlt, a.alt)) : Math.max(a.alt + vs, Math.min(a.tgtAlt, a.alt)); return { x: a.x + Math.sin(r) * d, y: a.y + Math.cos(r) * d, alt }; };
      const out = [];
      for (let i = 0; i < air.length; i++) for (let j = i + 1; j < air.length; j++) {
        const a = air[i], b = air[j];
        if (a.ca || b.ca || a.los || b.los) continue;
        if (a.loc && b.loc) continue; // the same final: that's wake spacing, below
        for (let t = 15; t <= 120; t += 15) {
          const p = at(a, t), q = at(b, t);
          if (dist(p.x, p.y, q.x, q.y) < 3 && Math.abs(p.alt - q.alt) < 900) { out.push({ a, b, t, p, q }); break; }
        }
      }
      this.probe = out;
      // behind a heavier aircraft on final
      const fin = S.aircraft.filter(a => a.kind === 'arr' && !onGround(a) && a.loc).map(a => ({ a, d: inCtx(a, () => locGeom(a.x, a.y).d), cx: a.cx || 'N' })).sort((p, q) => p.d - q.d);
      for (const f of fin) f.a.wake = null;
      for (let k = 1; k < fin.length; k++) {
        const foll = fin[k], lead = fin.slice(0, k).reverse().find(p => !S.quad || p.cx === foll.cx); if (!lead) continue; // behind the one on the same final
        const need = wakeNeed(lead.a, foll.a), gap = foll.d - lead.d;
        if (gap < need - 0.2 && need > 3) {
          foll.a.wake = { lead: lead.a, gap, need };
          if (!foll.a.flags.wakeTip) {
            foll.a.flags.wakeTip = true; S.stats.wake = (S.stats.wake || 0) + 1;
            if ((S.staffed.APP || S.staffed.TWR) && gap < need - 0.5 && !foll.a.emg) award(-40, `${foll.a.cs} too close behind ${wakeOf(lead.a) === 'J' ? 'super' : 'heavy'} ${lead.a.cs} on final (wake)`); // it costs points now, not just a tip
            if (S.staffed.APP || S.staffed.TWR) UI.log('SYS', `Wake turbulence: ${foll.a.cs} (${wakeOf(foll.a)}) is ${gap.toFixed(1)} NM behind ${lead.a.cs} (${wakeOf(lead.a)}); it needs ${need} NM. Slow it down, or take it off the approach.`, 'tip');
          }
        }
      }
    },

    drawRadar(c, X, Y, sc) {
      c.save(); c.font = '600 10.5px Inconsolata, monospace';
      // the probe: where they'd meet, and when
      for (const k of (window.Lay && !Lay('rProbe') ? [] : this.probe)) {
        c.strokeStyle = 'rgba(255,176,32,0.75)'; c.setLineDash([4, 4]); c.lineWidth = 1;
        c.beginPath(); c.moveTo(X(k.a.x), Y(k.a.y)); c.lineTo(X(k.p.x), Y(k.p.y)); c.moveTo(X(k.b.x), Y(k.b.y)); c.lineTo(X(k.q.x), Y(k.q.y)); c.stroke(); c.setLineDash([]);
        const mx = (X(k.p.x) + X(k.q.x)) / 2, my = (Y(k.p.y) + Y(k.q.y)) / 2;
        c.beginPath(); c.arc(mx, my, 1.5 * sc, 0, 7); c.stroke();
        c.fillStyle = '#FFB020'; c.fillText(`${Math.floor(k.t / 60)}:${String(k.t % 60).padStart(2, '0')}`, mx + 1.5 * sc + 4, my + 4);
      }
      // predicted track lines: where each aircraft will be in 1, 2, 3 minutes on its present heading and speed
      const gv = this.vecGlobal();
      for (const ac of S.aircraft) {
        const m = Math.max(gv, ac.vecMin || 0); if (!m || onGround(ac) || ac.phase === 'gate') continue;
        const h = ac.hdg * Math.PI / 180, nm = ac.spd / 60, ux = Math.sin(h), uy = Math.cos(h), x0 = X(ac.x), y0 = Y(ac.y);
        c.strokeStyle = ac.kind === 'arr' ? 'rgba(141,235,180,0.7)' : 'rgba(231,238,247,0.6)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(X(ac.x + ux * nm * m), Y(ac.y + uy * nm * m)); c.stroke();
        for (let k = 1; k <= m; k++) { const tx = X(ac.x + ux * nm * k), ty = Y(ac.y + uy * nm * k); c.beginPath(); c.moveTo(tx - uy * 3, ty - ux * 3); c.lineTo(tx + uy * 3, ty + ux * 3); c.stroke(); }
      }
      // the alerts you armed
      for (const w of this.watch) {
        const x1 = X(w.a.x), y1 = Y(w.a.y), x2 = X(w.b.x), y2 = Y(w.b.y);
        c.strokeStyle = w.hot ? '#FF5A4F' : 'rgba(255,176,32,0.55)'; c.setLineDash([2, 5]); c.lineWidth = w.hot ? 1.6 : 1;
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); c.setLineDash([]);
        const lbl = `${(w.d || dist(w.a.x, w.a.y, w.b.x, w.b.y)).toFixed(1)}/${w.nm}`;
        c.fillStyle = w.hot ? '#FF8A80' : '#FFB020'; c.fillText(lbl, (x1 + x2) / 2 + 4, (y1 + y2) / 2 + 12);
      }
      // a tool waiting for its second click
      if (this.pick && this.pick.ac === undefined && this.mode === 'alert') { const p = this.pick; c.strokeStyle = '#FFB020'; c.beginPath(); c.arc(X(p.x), Y(p.y), 10, 0, 7); c.stroke(); }
      else if (this.pick) { const p = this.pt(this.pick.ac ? { ac: this.pick.ac } : this.pick); if (p) { c.strokeStyle = '#7FE0FF'; c.beginPath(); c.arc(X(p.x), Y(p.y), 9, 0, 7); c.stroke(); } }
      // the range and bearing lines
      for (const r of this.rbls.concat(this.rbl ? [this.rbl] : [])) this.drawRbl(c, X, Y, r);
      c.restore();
    },
    drawRbl(c, X, Y, r) {
      const a = r && this.pt(r.a), b = r && this.pt(r.b);
      if (a && b) {
        const x1 = X(a.x), y1 = Y(a.y), x2 = X(b.x), y2 = Y(b.y), d = dist(a.x, a.y, b.x, b.y), h = magOf(brg(a.x, a.y, b.x, b.y));
        c.strokeStyle = '#7FE0FF'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        let lbl = `${pad3(h)}° ${d.toFixed(1)} NM`;
        const mover = r.a.ac || r.b.ac; if (mover && mover.spd > 30) { const m = d / mover.spd * 60; lbl += ` ${Math.floor(m)}:${String(Math.round(m % 1 * 60)).padStart(2, '0')}`; }
        const w = c.measureText(lbl).width + 8, lx = (x1 + x2) / 2 + 6, ly = (y1 + y2) / 2 - 8;
        c.fillStyle = 'rgba(8,14,20,0.85)'; c.fillRect(lx - 4, ly - 11, w, 15);
        c.fillStyle = '#7FE0FF'; c.fillText(lbl, lx, ly);
      }
    },

    // ---------- the tower's view in fog ----------
    // aircraft further from the tower than the visibility show only as a ground radar target
    towerHides(ac) {
      const w = window.Env && Env.wx; if (!w || w.vis >= 3000 || !onGround(ac)) return false;
      const t = this.tower(); return dist(ac.x, ac.y, t.x, t.y) * 1852 > w.vis * 1.1;
    },
    tower() {
      if (this._tw && this._tw.k === LAYOUT.icao) return this._tw;
      const g = GATES.length ? GATES.reduce((s, g) => ({ x: s.x + NODES[g.node].x, y: s.y + NODES[g.node].y }), { x: 0, y: 0 }) : { x: 0, y: 0 };
      const n = Math.max(1, GATES.length);
      return (this._tw = { k: LAYOUT.icao, x: g.x / n * 0.7, y: g.y / n * 0.7 }); // between the terminals and the runways
    },
    asde(c, ac, x, y) {
      c.save(); c.strokeStyle = 'rgba(120,220,255,0.9)'; c.lineWidth = 1.4; c.strokeRect(x - 5, y - 5, 10, 10);
      c.fillStyle = 'rgba(120,220,255,0.9)'; c.font = '600 10px Inconsolata, monospace'; c.fillText(ac.cs, x + 8, y - 6); c.restore();
    },

    // ---------- datalink ----------
    canDatalink(sug) { return sug && !sug.none && (sug.type === 'clearance' || sug.type === 'handoff_ctr'); },
    send(ac, sug) {
      const kind = sug.type === 'clearance' ? 'PDC' : 'CPDLC';
      S.dl = kind; S.stats.dl = (S.stats.dl || 0) + 1;
      try { processTransmission(sug.text, { datalink: kind }); } finally { S.dl = null; }
    },
  };
  window.RTools = RT;
})();
