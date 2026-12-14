'use strict';
/* ==========================================================================
   Player controls: the jobs you do yourself instead of the game doing them for you.
   Flight strips
   - You write on the strips: altitude, heading, speed, squawk, runway, stand. With “I mark my own
     strips” on, the game writes none of them; with it off, it stops writing a field once you have.
     A strip that disagrees with what you said on the radio is a strip-marking error.
   - Strip bays you organise: Pending, Clearance, Ground, Tower, Approach, Holding. Drag a strip between
     bays or up and down. The order of the departures in the Tower bay is your departure sequence.
   - Passing strips by hand: hand a flight to the next position and pass its strip with it.
   - A note and a coloured flag (priority, emergency, hold) on any strip, kept for the whole flight.
   Running the airport
   - Stop bars (“I work the stop bars”, while you work Tower): red until you switch one off; a crew stops at
     a red bar and calls you; rolling across one is a runway incursion.
   - Departure releases: the release queue (REL in the top bar) lists departures waiting for you at the
     runway. Working Approach with the AI in the tower (“Tower asks me for releases”), Tower holds each
     departure until you release it.
   - Stands: assign or change an arrival's stand on its strip, or select it and click a stand on the
     airport view. With “I assign stands” on, arrivals come in with no stand until you give one.
   The shift
   - Traffic, pilot mistakes (missed calls, wrong readbacks), how often emergencies and other situations
     come, and how chatty crews are: Settings → Gameplay, changed any time.
   - Take a position or give it to the AI mid-shift; open requests go across cleanly.
   - Skip the quiet (⏩, or F): fast-forward until someone needs you. Replay the last two minutes (⟲).
   ========================================================================== */
(() => {
  const opt = () => (window.Settings && Settings.p.ctl) || {};
  const BAYS = [['PEND', 'Pending'], ['DEL', 'Clearance'], ['GND', 'Ground'], ['TWR', 'Tower'], ['APP', 'Approach'], ['HOLD', 'Holding']];
  const BAYNAME = Object.fromEntries(BAYS.concat([['OUT', 'Center']]));
  const FIELDS = [['alt', 'Altitude', '5000 or FL120', 'text'], ['hdg', 'Heading', '270', 'numeric'], ['spd', 'Speed', '210', 'numeric'],
    ['sq', 'Squawk', '4721', 'numeric'], ['rwy', 'Runway', '26L', 'text'], ['stand', 'Stand', '54', 'text']];
  const FLAGS = [['', 'No flag'], ['pri', 'Priority'], ['emg', 'Emergency'], ['hold', 'Hold']];
  // the way a strip travels: departures from Clearance out to Center, arrivals from Pending in to Ground
  const CHAIN = { dep: ['DEL', 'GND', 'TWR', 'APP', 'OUT'], arr: ['PEND', 'APP', 'TWR', 'GND', 'OUT'] };
  const pad3 = n => String(Math.round(n)).padStart(3, '0');
  const air = a => !onGround(a) && a.phase !== 'gate';
  const mineAc = a => !!S.staffed[a.freq];

  const Ctl = {
    BAYS, BAYNAME, FIELDS, FLAGS, acc: 0, tipped: {},
    reset() {
      this.ff = null;
      const f = this.k('emg'); // the shift's emergency rate from the first minute
      if (!(window.Mission && Mission.cur) && f !== 1) { if (!f) { S.nextEmg = Infinity; if (window.Sit) Sit.next = Infinity; } else { if (S.nextEmg !== Infinity) S.nextEmg = S.t + (S.nextEmg - S.t) / f; if (window.Sit && Sit.next !== Infinity) Sit.next = S.t + (Sit.next - S.t) / f; } }
      this.acc = 0; this.tipped = {}; S.stats.stripErr = 0; S.stats.stripHo = 0; S.stats.seqOut = 0; if (window.Gops) Gops.off.clear(); this.relOpen = false; this.renderRel(); },

    /* ---------- what is on a strip ---------- */
    st(a) { return a.strip || (a.strip = { v: {}, ed: {}, note: '', flag: '', bay: null, f: a.freq, ho: null, mm: {}, seen: {} }); },
    // does the player write this field (rather than the game)?
    mine(a, f) { return !!(opt().selfMark || this.st(a).ed[f]); },
    // what the game would print: the clearance as the aircraft has it
    auto(a, f) {
      const dep = a.kind === 'dep', up = air(a);
      switch (f) {
        case 'alt': return dep ? (up ? a.tgtAlt : (a.clearedAlt || 5000)) : up ? a.tgtAlt : '';
        case 'hdg': return up && a.vectored && !a.direct && !a.hold ? magOf(a.tgtHdg) : '';
        case 'spd': return up && a.tgtSpd > 0 && a.tgtSpd < 250 ? Math.round(a.tgtSpd) : '';
        case 'sq': return a.squawk || '';
        case 'rwy': return inCtx(a, () => dep ? depRwyName() : arrRwyName());
        case 'stand': return a.gate || '';
      }
      return '';
    },
    val(a, f) { if (this.mine(a, f)) { const v = this.st(a).v[f]; return v == null ? '' : v; } return this.auto(a, f); },
    // how a value looks on paper
    fmt(f, v) {
      if (v === '' || v == null) return '';
      if (f === 'alt') return v >= 18000 ? 'F' + Math.round(v / 100) : String(Math.round(v / 100)).padStart(3, '0');
      if (f === 'hdg') return pad3(v);
      return String(v);
    },
    // what the player typed, checked and tidied; { v } or { err }
    parse(f, raw) {
      const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!s) return { v: '' };
      if (f === 'alt') { const m = s.match(/^(FL|F|A)?(\d{2,5})$/); if (!m) return { err: 'Altitude: feet (5000) or a flight level (FL120).' }; let n = +m[2]; if (m[1] && m[1] !== 'A' || n < 1000) n *= 100; if (n < 500 || n > 60000) return { err: 'That altitude is out of range.' }; return { v: n }; }
      if (f === 'hdg') { const n = +s; if (!/^\d{1,3}$/.test(s) || n < 1 || n > 360) return { err: 'Heading: 001 to 360.' }; return { v: n }; }
      if (f === 'spd') { const n = +s; if (!/^\d{2,3}$/.test(s) || n < 60 || n > 400) return { err: 'Speed: 60 to 400 knots.' }; return { v: n }; }
      if (f === 'sq') { if (!/^[0-7]{4}$/.test(s)) return { err: 'Squawk: four digits from 0 to 7.' }; return { v: s }; }
      if (f === 'rwy') { const m = s.replace(/^RWY|^RUNWAY/, '').match(/^(\d{1,2})([LRC])?$/); if (!m || +m[1] < 1 || +m[1] > 36) return { err: 'Runway: a number like 26L.' }; return { v: m[1].padStart(2, '0') + (m[2] || '') }; }
      if (f === 'stand') { const g = GATES.find(x => String(x.n).toUpperCase() === s); if (!g) return { err: `There is no ${standWord()} ${s}.` }; return { v: g.n, g }; }
      return { v: s };
    },
    // the player writes a field
    setField(a, f, raw) {
      const p = this.parse(f, raw); if (p.err) return p.err;
      const s = this.st(a);
      if (p.v === '') { delete s.v[f]; s.ed[f] = false; delete s.mm[f]; return ''; } // rubbed out: the game prints it again (unless you mark your own)
      s.v[f] = p.v; s.ed[f] = true; delete s.mm[f];
      if (f === 'stand' && this.assignStand) return this.assignStand(a, p.g) || '';
      return '';
    },

    /* ---------- bays ---------- */
    bayOfFreq(a, fq) { return POSORDER.includes(fq) ? fq : a.kind === 'arr' ? 'PEND' : 'OUT'; },
    autoBay(a) { return this.bayOfFreq(a, a.freq); },
    bay(a) { return this.st(a).bay || this.autoBay(a); },
    moveTo(a, bay, why) {
      const s = this.st(a); if (!BAYNAME[bay]) return;
      s.bay = bay === this.autoBay(a) && !s.ho ? null : bay;
      if (s.ho && bay === s.ho.to) { s.ho = null; s.bay = bay === this.autoBay(a) ? null : bay; }
      if (why === 'pass') S.stats.stripPass = (S.stats.stripPass || 0) + 1;
    },
    // where “Pass” sends a strip: to the position the flight is talking to now, or the next one along
    nextBay(a) {
      const cur = this.bay(a), fq = this.autoBay(a), ch = CHAIN[a.kind] || CHAIN.dep;
      if (cur === 'HOLD') return fq;
      if (fq !== cur && ch.indexOf(fq) > ch.indexOf(cur)) return fq;
      const i = ch.indexOf(cur); return i >= 0 && i < ch.length - 1 ? ch[i + 1] : null;
    },
    pass(a) { const to = this.nextBay(a); if (!to) return null; this.moveTo(a, to, 'pass'); if (Radio.sfx) Radio.tone(1500, 0, 0.03, 0.03, 'square'); return to; },

    /* ---------- once a second: handovers, the departure sequence, strip-marking errors ---------- */
    step(dt) {
      this.acc += dt; if (this.acc < 1) return; this.acc = 0;
      if (!S.running) return;
      for (const a of S.aircraft) {
        const s = this.st(a);
        if (s.f !== a.freq) { this.freqChanged(a, s, s.f, a.freq); s.f = a.freq; }
        this.handoverCheck(a, s);
        this.seqCheck(a, s);
        this.markCheck(a, s);
      }
      if (this.stepB) this.stepB();
      this.ffCheck();
    },
    // a frequency change: the strip follows by itself unless you pass strips by hand from your own positions
    freqChanged(a, s, was, now) {
      const nb = this.bayOfFreq(a, now);
      if (opt().handover && S.staffed[was] && POSORDER.includes(was)) {
        if ((s.bay || this.bayOfFreq(a, was)) === nb) { s.bay = null; s.ho = null; return; } // passed before the handoff: well done
        s.bay = s.bay || this.bayOfFreq(a, was); s.ho = { to: nb, t: S.t, from: was };
        return;
      }
      if (s.bay === 'HOLD' && S.staffed[now]) return;
      s.bay = null; s.ho = null;
    },
    handoverCheck(a, s) {
      if (!s.ho) return;
      if (this.bay(a) === s.ho.to) { s.ho = null; if (s.bay === this.autoBay(a)) s.bay = null; return; }
      if (S.t - s.ho.t < 30 || s.ho.told) return;
      s.ho.told = true; S.stats.stripHo = (S.stats.stripHo || 0) + 1;
      award(-5, `${a.cs}: handed off without the strip`);
      UI.log('SYS', `${a.cs} is with ${BAYNAME[s.ho.to] || 'the next position'} now, but its strip is still in your ${BAYNAME[this.bay(a)]} bay. Pass it on: select the strip and press “Pass”, or drag it to the ${BAYNAME[s.ho.to] || 'next'} bay.`, 'tip');
    },
    // the departures in the Tower bay, top to bottom, are the order you mean to send them
    seqCheck(a, s) {
      if (a.kind !== 'dep' || !S.staffed.TWR || a.freq !== 'TWR' || this.bay(a) !== 'TWR') return;
      const go = a.toClr || a.phase === 'lineup_move' || a.phase === 'lineup' || a.phase === 'takeoff';
      if (!go) { s.seq = false; return; }
      if (s.seq) return; s.seq = true;
      const list = S.aircraft.filter(o => o.kind === 'dep' && this.bay(o) === 'TWR').sort((p, q) => Strips.rank(p) - Strips.rank(q));
      const ahead = list.slice(0, list.indexOf(a)).filter(o => ['taxiing', 'holdshort'].includes(o.phase) && !o.toClr && o.node && o.path && (o.phase === 'holdshort' || o.path.length < 6));
      if (!ahead.length) return;
      S.stats.seqOut = (S.stats.seqOut || 0) + 1;
      UI.log('SYS', `Out of sequence: ${a.cs} went before ${ahead[0].cs}, which is above it in your Tower bay. Send them in strip order, or move the strip first so the bay shows your plan.`, 'tip');
    },
    // what you wrote against what you said
    markCheck(a, s) {
      if (!mineAc(a)) return;
      const said = a.said || {};
      for (const [f] of FIELDS) {
        if (f === 'stand' || !this.mine(a, f)) continue;
        const v = s.v[f]; if (v == null || v === '') { this.unmarkedTip(a, f, said); continue; }
        if (['alt', 'hdg', 'spd'].includes(f) && (!said[f] || S.t - said[f] < 20)) continue; // only once you have said one, and given time to write it
        if (f !== 'sq' && f !== 'rwy' && (!air(a) || a.loc || a.ils || a.phase === 'ga')) continue;
        const r = this.auto(a, f); if (r === '' || r == null) continue;
        const bad = f === 'alt' ? Math.abs(v - r) >= 100 : f === 'hdg' ? Math.abs(hdgDiff(v, r)) >= 5 : f === 'spd' ? Math.abs(v - r) >= 5 : String(v) !== String(r);
        if (!bad) { delete s.mm[f]; continue; }
        const key = f + ':' + v + ':' + r;
        if (!s.mm[f] || s.mm[f].k !== key) { s.mm[f] = { k: key, t: S.t }; continue; }
        if (S.t - s.mm[f].t < 15 || s.seen[key]) continue;
        s.seen[key] = true; S.stats.stripErr = (S.stats.stripErr || 0) + 1;
        const N = { alt: 'altitude', hdg: 'heading', spd: 'speed', sq: 'squawk', rwy: 'runway' }[f];
        award(-10, `${a.cs}: strip ${N} ${this.fmt(f, v)}, cleared ${this.fmt(f, r)} (strip marking)`);
        UI.log('SYS', `Strip-marking error: ${a.cs}'s strip says ${N} ${this.fmt(f, v)}, but the aircraft has ${this.fmt(f, r)}. Correct the strip (or the clearance) so the next controller reads the truth.`, 'tip');
      }
    },
    unmarkedTip(a, f, said) {
      if (!opt().selfMark || this.tipped.unmarked || !['alt', 'hdg'].includes(f) || !said[f] || S.t - said[f] < 45) return;
      this.tipped.unmarked = true;
      UI.log('SYS', `You mark your own strips: write each clearance on the strip as you give it. Select ${a.cs}'s strip and type its new ${f === 'alt' ? 'altitude' : 'heading'}. (Settings → Gameplay to let the game write them.)`, 'tip');
    },

    /* ---------- stop bars ---------- */
    barsMine() { return !!(opt().bars && S.staffed.TWR && window.Gops); },
    // the holding point an aircraft is about to go through onto (or across) a runway, if it has a bar
    barFor(a) {
      if (!onGround(a) || !a.node || !window.Gops) return null;
      const enter = a.phase === 'lineup_move' || (a.xs && a.xs[0] && a.xs[0].node === a.node && a.xs[0].clr);
      const waiting = a.phase === 'holdshort' || (a.xs && a.xs[0] && a.xs[0].node === a.node);
      return (enter || waiting) && Gops.isBar(a.node) ? a.node : null;
    },
    // called as an aircraft moves: true holds it at a red bar
    barHold(a) {
      if (!this.barsMine() || a.incursion) return false;
      const enter = a.phase === 'lineup_move' || (a.xs && a.xs[0] && a.xs[0].node === a.node && a.xs[0].clr);
      const id = a.node;
      if (!enter || !Gops.isBar(id) || !Gops.lit(id)) { if (a.barStop && a.barStop.id !== id) a.barStop = null; return false; }
      if (a.barGo === id) return false;
      if (!a.barStop || a.barStop.id !== id) {
        // now and then a crew misses the red bar and rolls across it
        if (Math.random() < 0.02 * (opt().mistakes ?? 1)) {
          a.barGo = id; S.stats.incursions++; S.stats.barX = (S.stats.barX || 0) + 1;
          award(-100, `${a.cs} crossed a red stop bar (runway incursion)`);
          UI.log('SYS', `⚠ ${a.cs} rolled across a red stop bar at ${nearName(id)}: a runway incursion. Switch the bar off as you give the clearance, and check it's dark before anyone moves.`, 'alert');
          return false;
        }
        a.barStop = { id, t: S.t };
        schedule(rnd(3, 6), () => { if (S.aircraft.includes(a) && a.barStop && a.barStop.id === id && Gops.lit(id)) pilotSay(a, `${facName(a, 'TWR')}, ${a.cs}, the stop bar at ${nearName(id)} is still lit, holding.`); });
      }
      a.spd = 0; return true;
    },
    toggleBar(id) {
      if (!window.Gops || !Gops.isBar(id)) return;
      const on = !Gops.lit(id); Gops.setBar(id, on);
      UI.log('SYS', `Stop bar at ${nearName(id)} ${on ? 'on (red)' : 'off'}.`, 'sys');
    },

    /* ---------- departure releases ---------- */
    needRelease(a) { return !!(opt().release && S.staffed.APP && !S.staffed.TWR && a.kind === 'dep' && a.freq === 'TWR' && !a.released && onGround(a)); },
    release(a) {
      if (!a || a.released) return; a.released = true;
      UI.log('ATC', `Tower, ${a.cs} released.`, 'atc');
      S.stats.releases = (S.stats.releases || 0) + 1; this.renderRel(true);
    },
    // the departures waiting for you at the runway, in your Tower bay order
    relQueue() {
      let q = [];
      if (S.staffed.TWR) q = S.aircraft.filter(a => a.kind === 'dep' && a.freq === 'TWR' && ['holdshort', 'lineup'].includes(a.phase) && !a.toClr);
      else if (opt().release && S.staffed.APP) q = S.aircraft.filter(a => this.needRelease(a) && ['taxiing', 'holdshort'].includes(a.phase) && a.request && a.request.type === 'takeoff');
      return q.sort((p, r) => Strips.rank(p) - Strips.rank(r));
    },
    relWait(a) { return a.request && a.request.t0 != null ? S.t - a.request.t0 : 0; },
    bayHead(p) {
      if (p !== 'TWR') return '';
      const q = this.relQueue(); if (!q.length) return '';
      return `<div class="relq" aria-label="Release queue">${S.staffed.TWR ? 'Ready' : 'Awaiting release'}: ${q.map((a, i) => `<b>${i + 1}. ${esc(a.cs)}</b> <span>${fmtWait(this.relWait(a))}</span>`).join(' · ')}</div>`;
    },
    renderRel(force) {
      const btn = document.querySelector('#relBtn'); if (!btn) return;
      const q = S.running ? this.relQueue() : [], show = S.running && (S.staffed.TWR || (opt().release && S.staffed.APP));
      btn.style.display = show ? '' : 'none';
      btn.textContent = `REL ${q.length}`; btn.classList.toggle('hot', q.length > 0 && !S.staffed.TWR);
      btn.title = q.length ? 'Release queue: ' + q.map(a => a.cs).join(', ') : 'Release queue: nobody waiting at the runway';
      let el = document.querySelector('#relPanel');
      if (!this.relOpen || !show) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement('div'); el.id = 'relPanel'; el.className = 'cpanel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Release queue'); document.body.appendChild(el); el.addEventListener('click', e => this.relClick(e)); }
      const key = JSON.stringify(q.map(a => [a.id, Math.floor(this.relWait(a) / 10)]));
      if (!force && el.dataset.key === key) return; el.dataset.key = key;
      el.innerHTML = `<div class="rph"><b>Release queue</b><button class="cbtn" data-a="x" aria-label="Close">✕</button></div>
        ${q.length ? q.map((a, i) => `<div class="rpr row"><b>${i + 1}. ${esc(a.cs)}</b><span>${esc(a.type)} · ${esc(a.sid || '')} · ${fmtWait(this.relWait(a))}</span>
          <span class="sp"></span>${this.needRelease(a) ? `<button class="cbtn on" data-a="rel" data-id="${a.id}">Release</button>` : ''}<button class="cbtn" data-a="sel" data-id="${a.id}">Select</button></div>`).join('') : '<p class="dim">Nobody waiting at the runway.</p>'}
        <p class="dim">${S.staffed.TWR ? 'Departures go only when you clear them. The order is your Tower bay: drag the strips to change it.' : 'The AI tower holds each departure at the runway until you release it.'}</p>`;
    },
    relClick(e) {
      const b = e.target.closest('button[data-a]'); if (!b) return;
      const a = S.aircraft.find(x => x.id === +b.dataset.id);
      if (b.dataset.a === 'x') { this.relOpen = false; return this.renderRel(); }
      if (b.dataset.a === 'rel') return this.release(a);
      if (b.dataset.a === 'sel' && a) { S.sel = a; UI.renderStrips(); UI.renderCoach(true); }
    },

    /* ---------- stands ---------- */
    selfStand() { return !!opt().selfStand; },
    // give an arrival a stand (from its strip or a click on the airport view); '' when done, or why not
    assignStand(a, g) {
      if (!g) return '';
      if (a.kind !== 'arr') return '';
      if (a.phase === 'parked') return `${a.cs} is already on its ${standWord()}.`;
      if (g.occ && g.occ !== a.id) return `${standWord()} ${g.n} is taken.`;
      const [L] = dimsOf(a.type); if (g.len * 1852 < L + 17 || !g.okArr) return `${standWord()} ${g.n} is too small for a ${a.type}.`;
      if (a.phase === 'taxiing_in' && a.gate !== g.n) { this.st(a).v.stand = g.n; return `Written down. Now tell ${a.cs}: “taxi to ${standWord()} ${g.n}”.`; }
      GATES.forEach(x => { if (x.occ === a.id) x.occ = null; });
      seatAtGate(a, g); a.altGate = null;
      if (a.flags.standBlk) { a.flags.standBlk = null; }
      const s = this.st(a); s.v.stand = g.n; s.ed.stand = true;
      S.stats.stands = (S.stats.stands || 0) + 1;
      return '';
    },

    /* ---------- clicks on the scope ---------- */
    click(x, y, hit, view) {
      if (window.RTools && RTools.toolClick && RTools.toolClick(x, y, hit, view)) return true; // a radar tool is waiting for a click
      // the selected aircraft clicked again while it waits at a stop bar: that bar
      if (view === 'ground' && hit && hit === S.sel && this.barsMine()) { const id = this.barFor(hit); if (id) { this.toggleBar(id); UI.renderStrips(); return true; } }
      if (view !== 'ground' || hit) return false;
      const T = R.tf('ground'), rad = R.touch ? 22 : 14;
      if (this.barsMine()) { const id = Gops.barNear(x, y, T.X, T.Y, rad); if (id) { this.toggleBar(id); return true; } }
      const a = S.sel;
      if (a && a.kind === 'arr' && a.phase !== 'parked' && S.aircraft.includes(a)) {
        let g = null, bd = rad;
        for (const q of GATES) { const d = Math.hypot(T.X(q.nose[0]) - x, T.Y(q.nose[1]) - y); if (d < bd) { bd = d; g = q; } }
        if (g) { const err = this.assignStand(a, g); UI.log('SYS', err || `${a.cs}: ${standWord()} ${g.n}.`, err ? 'tip' : 'sys'); UI.renderStrips(); return true; }
      }
      return false;
    },

    /* ---------- once a second, batch B ---------- */
    stepB() {
      if (window.Gops && this.barsMine()) Gops.relight();
      // Approach, AI in the tower: Tower asks for each release once
      for (const a of S.aircraft) if (this.needRelease(a) && a.request && a.request.type === 'takeoff' && !a.relAsked) {
        a.relAsked = true; UI.log('TWR', `Approach, Tower: request release for ${a.cs}, runway ${inCtx(a, () => depRwyName())}.`, 'ai');
        if (Radio.alert) Radio.alert('ca');
      }
      this.renderRel();
    },

    editorButtons(a) {
      let h = '';
      const id = this.barsMine() && this.barFor(a);
      if (id) h += `<button type="button" class="cbtn${Gops.lit(id) ? ' due' : ''}" data-act="bar" data-node="${id}">Stop bar ${Gops.lit(id) ? 'off' : 'on'} (${esc(nearName(id))})</button>`;
      if (this.needRelease(a)) h += `<button type="button" class="cbtn due" data-act="rel">Release</button>`;
      return h;
    },
    editorAct(a, act, b) {
      if (act === 'bar') { this.toggleBar(b.dataset.node); UI.renderStrips(); }
      if (act === 'rel') { this.release(a); UI.renderStrips(); }
      if (this.editorActC) this.editorActC(a, act, b);
    },

    /* ---------- the data block: your assigned altitude and scratchpad ---------- */
    dbLine(a, l3) {
      const s = a.strip; if (!s) return l3;
      const alt = this.mine(a, 'alt') ? s.v.alt : null;
      let out = alt ? l3.replace(/→\d{3} ?/, '') : l3;
      if (alt) out = 'A' + (alt >= 18000 ? Math.round(alt / 100) : String(Math.round(alt / 100)).padStart(3, '0')) + ' ' + out;
      if (s.pad) out += ' ' + s.pad;
      return out.trim();
    },
    editorExtra(a) {
      const s = this.st(a);
      return `<label class="sen"><span>Scratchpad (data block)</span><input data-f="pad" value="${esc(s.pad || '')}" maxlength="8" placeholder="e.g. RNAV, 2ND, MED" autocomplete="off" spellcheck="false" aria-label="Scratchpad for ${esc(a.cs)}"></label>`;
    },
    // keys with an aircraft selected: V cycles its track line
    key(e) {
      if (e.key === 'f' || e.key === 'F') { this.skipQuiet(); return true; }
      if ((e.key === 'v' || e.key === 'V') && S.sel && S.aircraft.includes(S.sel)) { S.sel.vecMin = ((S.sel.vecMin || 0) + 1) % 4; if (window.RTools) RTools.renderBar(true); return true; }
      return false;
    },

    /* ---------- the shift ---------- */
    k(name) { const v = opt()[name]; return v == null ? 1 : +v; },
    // emergencies and situations come more or less often: the time to the next one stretches or shrinks
    setEmgRate(nv, ov) {
      if (!S.running) return;
      const sc = t => (t === Infinity || t == null) ? t : S.t + Math.max(30, (t - S.t) * (ov || 1) / nv);
      if (!nv) { this.held = { emg: S.nextEmg, sit: window.Sit ? Sit.next : 0 }; S.nextEmg = Infinity; if (window.Sit) Sit.next = Infinity; return; }
      if (!ov) { S.nextEmg = S.opt.emg ? S.t + (300 + expRand(900)) / nv : S.nextEmg; if (window.Sit) Sit.next = S.t + rnd(120, 240) / nv; return; }
      S.nextEmg = sc(S.nextEmg); if (window.Sit) Sit.next = sc(Sit.next);
    },
    // take a position from the AI, or give it one: whatever was waiting goes across with it
    setStaffed(pos, on) {
      if (!POSORDER.includes(pos) || !!S.staffed[pos] === !!on) return '';
      if (window.Mission && Mission.cur) return 'Not during a mission: its positions are part of the task.';
      if (!on && POSORDER.filter(p => S.staffed[p]).length <= 1) return 'Keep at least one position.';
      S.staffed[pos] = !!on;
      const here = S.aircraft.filter(a => a.freq === pos), open = here.filter(a => a.request && a.request.called);
      if (on) {
        // the AI's half-said instructions are dropped; the waiting crews start a fresh wait with you
        for (const ch of [AIChan[pos], Channel]) if (ch) ch.q = ch.q.filter(m => !(m.kind === 'ai' && (m.pos === pos || (m.ac && m.ac.freq === pos))));
        for (const a of here) { a.aiPending = false; if (a.request) { a.request.t0 = S.t; a.request.reminded = false; } }
        UI.log('SYS', `You have ${POSNAME[pos]} (${FREQ[pos]}).${open.length ? ` Waiting for you: ${open.map(a => `${a.cs} (${REQ[a.request.type] ? REQ[a.request.type].label.toLowerCase() : a.request.type})`).join(', ')}.` : ' Nobody waiting.'}`, 'tip');
      } else {
        for (const a of here) if (a.request) a.request.t0 = S.t - 2; // the AI answers straight away
        UI.log('SYS', `${POSNAME[pos]} handed to the AI${open.length ? `: it picks up ${open.map(a => a.cs).join(', ')}` : ''}.`, 'tip');
      }
      if (this.relOpen) this.renderRel(true);
      UI.renderStrips(); UI.renderCoach(true); UI.renderTop();
      return '';
    },
    // ---- skip the quiet: run fast until somebody needs you ----
    ff: null,
    skipQuiet() {
      if (!S.running) return;
      if (this.ff) return this.stopFF('Stopped skipping.');
      const waiting = S.aircraft.filter(a => hasReq(a) && S.staffed[a.freq]);
      if (waiting.length) return UI.log('SYS', `Not quiet: ${waiting.map(a => a.cs).join(', ')} ${waiting.length > 1 ? 'are' : 'is'} waiting for you.`, 'tip');
      if (S.aircraft.some(a => a.ca || a.los || (a.emg && S.staffed[a.freq]))) return UI.log('SYS', 'Not quiet: there is a conflict or an emergency on your frequency.', 'tip');
      this.ff = { t0: S.t, prev: S.speed || 1, until: S.t + 600 };
      S.paused = false; S.speed = 16; UI.renderTop();
      UI.log('SYS', 'Skipping the quiet: fast-forward until someone calls you (press ⏩ or a speed to stop).', 'sys');
    },
    stopFF(why) {
      const f = this.ff; if (!f) return; this.ff = null;
      if (S.speed === 16) S.speed = f.prev; UI.renderTop();
      UI.log('SYS', `${why} ${Math.round((S.t - f.t0) / 60)} min skipped.`, 'sys');
    },
    ffCheck() {
      const f = this.ff; if (!f) return;
      if (!S.running) { this.ff = null; return; }
      if (S.speed !== 16) { this.ff = null; return; } // you picked a speed
      const who = S.aircraft.find(a => a.request && S.staffed[a.freq] && a.request.t0 >= f.t0);
      if (who) return this.stopFF(`${who.cs} needs you.`);
      if (S.aircraft.some(a => a.ca || a.los || (a.emg && S.staffed[a.freq] && !f.emg))) return this.stopFF('Something needs your eye.');
      if (S.t > f.until) return this.stopFF('Ten minutes and still quiet.');
    },
    replayLast() {
      if (!S.running || !window.Replay || !Replay.frames.length) return;
      this.stopFF('Stopped skipping.');
      const was = S.paused;
      Replay.open(() => { document.querySelector('#overlay').classList.add('hide'); S.paused = was; UI.renderTop(); }, { last: 120 });
    },

    /* ---------- the Gameplay tab of the settings window ---------- */
    panePlayExtra(W) {
      const c = opt();
      return `<h3>Running the airport</h3>
        ${W.row('I assign stands', W.toggle('setSelfStand', c.selfStand), 'Arrivals come in with no stand: give one on the strip, or select the arrival and click a stand on the airport view. Off: the game picks one, and you can still change it.')}
        ${W.row('I work the stop bars', W.toggle('setBars', c.bars), 'While you work Tower: every stop bar stays red until you switch it off (click it on the airport view, or the button on the strip). Crews stop at a red bar; rolling across one is an incursion.')}
        ${W.row('Tower asks me for releases', W.toggle('setRelease', c.release), 'When you work Approach and the AI works Tower: each departure waits at the runway until you release it (REL in the top bar).')}
        <h3>The shift</h3>
        ${W.row('Traffic', W.sel('setDen', [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']], S.density || 'medium'), 'How many flights the shift brings, from now on.')}
        ${W.row('Pilot mistakes', W.sel('setMist', [[0, 'None'], [0.5, 'Fewer'], [1, 'Normal'], [2, 'More']], c.mistakes ?? 1), 'Missed calls (“say again?”), wrong readbacks, and crews missing a red stop bar.')}
        ${W.row('Emergencies and situations', W.sel('setEmg', [[0, 'None'], [0.5, 'Rare'], [1, 'Normal'], [2, 'Often']], c.emg ?? 1), 'How often maydays, failures, weather and other situations come.')}
        ${W.row('Crew chatter', W.sel('setChat', [[0, 'Quiet: only what they must say'], [0.5, 'Less'], [1, 'Normal'], [2, 'Chatty']], c.chat ?? 1), 'Ride reports, “what number are we?”, requests for higher, a bit of warmth on the radio.')}
        <h3>Positions you work</h3>
        <div class="st-pos">${POSORDER.map(p => W.row(`${POSNAME[p]} <small>${FREQ[p] || ''}</small>`, W.toggle('setPos' + p, !!S.staffed[p]), '')).join('')}</div>
        <p class="st-dim">Take a position from the AI or give it one at any time. Anyone waiting goes across with it: crews start a fresh wait with you, or the AI answers them straight away.</p>`;
    },
    wirePlayExtra(W, on) {
      on('setSelfStand', 'selfStand'); on('setBars', 'bars', v => { if (!v && window.Gops) Gops.off.clear(); }); on('setRelease', 'release', () => this.renderRel(true));
      const den = document.querySelector('#setDen'); if (den) den.onchange = e => { S.density = e.target.value; if (W.saveGame) W.saveGame(); W.note('Traffic: ' + e.target.selectedOptions[0].textContent + '.'); };
      on('setMist', 'mistakes');
      const em = document.querySelector('#setEmg'); if (em) em.onchange = e => { const ov = this.k('emg'); opt().emg = +e.target.value; W.save(); this.setEmgRate(+e.target.value, ov); };
      on('setChat', 'chat');
      for (const p of POSORDER) { const el = document.querySelector('#setPos' + p); if (el) el.onchange = e => { const err = this.setStaffed(p, e.target.checked); if (err) { e.target.checked = !e.target.checked; W.note(err); } else W.note(''); }; }
    },

    /* ---------- the strip editor under the selected strip ---------- */
    // typing in the editor (a button there doesn't count: the strip redraws under it)
    editing() { const e = document.activeElement; return !!(e && e.closest && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) && e.closest('#strips .sted, #rtBar, #ctlPanel')); },
    editor(a) {
      const s = this.st(a), cur = this.bay(a), nx = this.nextBay(a), esc2 = v => esc(String(v == null ? '' : v));
      const fld = ([f, lbl, eg, im]) => {
        const own = this.mine(a, f), v = own ? s.v[f] : this.auto(a, f);
        return `<label><span>${lbl}${own ? '' : ' <i title="printed by the game until you write it">auto</i>'}</span><input data-f="${f}" value="${esc2(f === 'alt' && v !== '' && v != null ? (v >= 18000 ? 'FL' + Math.round(v / 100) : v) : f === 'hdg' && v !== '' && v != null ? pad3(v) : v)}" placeholder="${eg}" inputmode="${im}" autocomplete="off" spellcheck="false" aria-label="${lbl} for ${esc(a.cs)}"></label>`;
      };
      return `<div class="sted" data-id="${a.id}" role="group" aria-label="Strip for ${esc(a.cs)}">
        <div class="sef">${FIELDS.map(fld).join('')}</div>
        ${this.editorExtra ? this.editorExtra(a) : ''}
        <label class="sen"><span>Note</span><input data-f="note" value="${esc2(s.note)}" maxlength="60" placeholder="anything you want to remember" autocomplete="off" aria-label="Note for ${esc(a.cs)}"></label>
        <div class="row" role="group" aria-label="Flag">${FLAGS.map(([k, l]) => `<button type="button" class="cbtn fl${k ? ' f-' + k : ''}${s.flag === k ? ' on' : ''}" data-flag="${k}" aria-pressed="${s.flag === k}">${l}</button>`).join('')}</div>
        <div class="row">
          <button type="button" class="cbtn" data-act="up" aria-label="Move strip up">▲</button><button type="button" class="cbtn" data-act="down" aria-label="Move strip down">▼</button>
          <select class="cbtn" data-act="bay" aria-label="Strip bay">${BAYS.map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${l}</option>`).join('')}</select>
          ${nx ? `<button type="button" class="cbtn pass${s.ho ? ' due' : ''}" data-act="pass">Pass to ${BAYNAME[nx]} ▸</button>` : ''}
          ${this.editorButtons ? this.editorButtons(a) : ''}
        </div>
        <small class="semsg" aria-live="polite"></small>
      </div>`;
    },
    msg(box, t) { const m = box && box.querySelector('.semsg'); if (m) m.textContent = t || ''; },
    init() {
      const box = document.querySelector('#strips'); if (!box || this.inited) return; this.inited = true;
      const rw = document.querySelector('#rwyBtn');
      if (rw && !document.querySelector('#relBtn')) {
        const b = document.createElement('button'); b.className = 'tbtn'; b.id = 'relBtn'; b.textContent = 'REL 0'; b.style.display = 'none';
        b.onclick = () => { this.relOpen = !this.relOpen; this.renderRel(true); };
        rw.after(b);
      }
      // the two shift buttons next to the speed control
      const sp = document.querySelector('#speedCtl');
      if (sp && !document.querySelector('#ffBtn')) {
        const mk = (id, txt, title, fn) => { const b = document.createElement('button'); b.className = 'tbtn'; b.id = id; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; return b; };
        sp.after(mk('ffBtn', '⏩', 'Skip the quiet: fast-forward until someone needs you (F)', () => this.skipQuiet()), mk('rpBtn', '⟲ 2m', 'Replay the last two minutes', () => this.replayLast()));
      }
      const acOf = el => { const d = el.closest('.sted'); return d && S.aircraft.find(a => a.id === +d.dataset.id); };
      box.addEventListener('change', e => {
        const el = e.target, a = acOf(el); if (!a) return;
        if (el.dataset.act === 'bay') { this.moveTo(a, el.value, 'drag'); UI.renderStrips(); return; }
        const f = el.dataset.f; if (!f) return;
        if (f === 'note') { this.st(a).note = el.value.slice(0, 60); return; }
        if (f === 'pad') { this.st(a).pad = el.value.toUpperCase().slice(0, 8).trim(); el.value = this.st(a).pad; return; }
        const err = this.setField(a, f, el.value); this.msg(el.closest('.sted'), err);
        if (!err) { const v = this.st(a).v[f]; el.value = v == null ? '' : f === 'alt' ? (v >= 18000 ? 'FL' + Math.round(v / 100) : v) : f === 'hdg' ? pad3(v) : v; }
      });
      box.addEventListener('keydown', e => {
        const el = e.target;
        if (el.closest && el.closest('.sted') && el.tagName === 'INPUT' && e.key === 'Enter') { e.preventDefault(); const ins = [...el.closest('.sted').querySelectorAll('input')], i = ins.indexOf(el); el.dispatchEvent(new Event('change', { bubbles: true })); if (ins[i + 1] && !e.shiftKey) ins[i + 1].focus(); else el.blur(); return; }
        if (el.classList && el.classList.contains('strip') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); el.click(); }
      });
      box.addEventListener('click', e => {
        const b = e.target.closest('.sted button'); if (!b) return;
        const a = acOf(b); if (!a) return; const s = this.st(a);
        if (b.dataset.flag != null) { s.flag = b.dataset.flag; UI.renderStrips(); return; }
        const act = b.dataset.act;
        if (act === 'pass') { const to = this.pass(a); if (to === 'OUT') S.sel = null; UI.renderStrips(); return; }
        if (act === 'up' || act === 'down') {
          const bay = this.bay(a), list = S.aircraft.filter(o => this.bay(o) === bay).sort((p, q) => Strips.rank(p) - Strips.rank(q)), i = list.indexOf(a), j = i + (act === 'up' ? -1 : 1);
          if (j < 0 || j >= list.length) return;
          [list[i], list[j]] = [list[j], list[i]];
          const ids = list.map(o => o.id), set = new Set(ids); Strips.order = Strips.order.filter(x => !set.has(x)).concat(ids);
          UI.renderStrips(); const nb = document.querySelector(`#strips .sted [data-act="${act}"]`); if (nb) nb.focus();
          return;
        }
        if (this.editorAct) this.editorAct(a, act, b);
      });
      // a click on a field of the selected strip opens it for writing
      box.addEventListener('click', e => {
        const c = e.target.closest('.strip.sel [data-ef]'); if (!c) return;
        const inp = document.querySelector(`#strips .sted input[data-f="${c.dataset.ef}"]`); if (!inp) return;
        e.stopPropagation(); inp.focus(); inp.select();
      }, true);
    },
  };
  window.Ctl = Ctl;
})();
