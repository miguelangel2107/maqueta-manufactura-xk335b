/* =============================================================================
   SCADA XK-335B - Simulador para el modo demostracion
   Genera la misma imagen de memoria que publica el PLC 1 (VB1000..VB1255) con un
   ciclo de celda verosimil. Sirve para conocer las ventanas sin conectar el PLC.
   ============================================================================= */
'use strict';

(function (XK) {
  const SPEED = 18000;        // pulsos por segundo del carro (simulado)
  const T_SUJ = 0.4, T_EMP = 0.6;   // carrera de los cilindros de Alimentacion (s)
  const SILO_CAP = 8;               // bases que caben en el silo
  // Bytes de E/S de cada estacion en la imagen (los mismos que lee model.decode)
  const IO_ADDR = {
    T: { ib0: 1200, ib1: 1201, ib2: 1202, qb0: 1203, qb1: 1204 },
    A: { ib0: 1214, ib1: 1216, qb0: 1217, qb1: 1218 },
    E: { ib0: 1222, ib1: 1224, qb0: 1225, ib2: 1226, qb1: 1087 },
    P: { ib0: 1230, ib1: 1232, qb0: 1233, qb1: 1234 },
    S: { ib0: 1238, qb0: 1248, modeByte: 1246 },
    R: { ib0: 1252 }
  };
  const bitsOf = arr => arr.reduce((acc, on, i) => acc | (on ? 1 << i : 0), 0);
  // Bases: M = metalica, B = plastico blanco, N = plastico negro
  const BASE_CODE = { M: 1, B: 2, N: 3 };   // codigo en los datos del Demo (0 = sin base)
  const DEMO_SIGN = 0xA5;                    // VB1196: los datos del Demo son validos
  // Nucleos de Ensamblaje: M = metalico, P = plastico. I0.1 (nivel alto) se activa con 6 apilados
  const CORE_CODE = { M: 1, P: 2 };
  const CORE_CAP = 10, CORE_HIGH = 6;

  class Simulator {
    constructor() {
      this.img = new XK.model.MemImage();
      this.reset();
    }

    reset() {
      this.t = 0;
      this.run = false; this.pause = false; this.stopAtEnd = false;
      this.cotas = { A: 0, P: 45500, E: 87500, S: 107500 };
      this.params = { jog: 100, rebote: 200, homingBack: 3000 };
      this.vfdMode = 2; this.rev = true; this.dirReq = 0; this.modeReq = 0;
      this.pos = 0; this.homed = false;
      this.tStep = 0; this.tSub = 0; this.tTimer = 0; this.maneuver = 0; this.manSub = 0; this.holding = false;
      this.piece = null; this.pieceType = 0;
      this.tm = { step: 0, sub: 0, mem: false, sb1: false, sb2: false };   // manual de Transporte (VW12 / VB14)
      this.hm = { phase: 0, target: 0 };                                    // homing (fase VB15)
      this.bounce = 0; this.prevPos = 0;
      // Alimentacion con mecanica: posicion de los cilindros (0 = retraido, 1 = extendido),
      // base abajo en el silo, columna encima y base en la cuna
      this.feedCfg = this.feedCfg || { refill: 'off' };   // reposicion al vaciarse: off | mix | M | B | N
      this.A = {
        step: 0, man: 0, timer: 0, settle: 0, dropT: 0, emptyT: 0, auto: true, jam: false, perm: false,
        hold: false, sb1: false, sb1Prev: false, sb1Hold: false, sb2: false, sb2Prev: false, qsPressed: false, emerg: false, suj: 0, emp: 0, bottom: null, stack: [], cuna: null, data: 0,
        ib0: 0, ib1: 0, qb0: 0, qb1: 0
      };
      this.gripBase = null;
      this.refillSilo('mix');               // al arrancar el Demo el silo empieza lleno
      // Ensamblaje: nidos y pinza guardan el tipo de nucleo ('M' / 'P' / null); cores = silo de abajo hacia arriba
      this.coreCfg = this.coreCfg || { refill: 'off' };
      this.E = { step: 0, timer: 0, prep: 0, prepTimer: 0, nestSilo: 'M', nestGrip: 'P', plateB: false, piece: false, black: false, data: 0, gripCore: null, cores: [], emptyT: 0 };
      this.refillCores('mix');
      this.P = { step: 0, timer: 0, piece: false };
      this.S = { step: 0, timer: 0, lane: 0, freq: 0, piece: false, pType: 0 };
      this.R = { step: 0, timer: 0, homed: true };
      // Tableros de las unidades (Godot): SB1/SB2 momentaneos, seta enclavable y selector.
      // emerg = espera rearme tras una seta; hold = pausa local con SB2; manPerm = SB1 en Manual da un paso
      this.T = { emerg: false };
      for (const k of ['T', 'E', 'P', 'S', 'R']) Object.assign(this[k], { emerg: false, hold: false, manPerm: false });
      this.pn = {
        T: { sb1: false, sb2: false, qs: false, auto: true },
        E: { sb1: false, sb2: false, qs: false, auto: true },
        P: { sb1: false, sb2: false, qs: false, auto: true },
        S: { sb1: false, sb2: false, qs: false, auto: true },
        R: { sb1: false, sb2: false, sb3: false, auto: true }
      };
      this.cellQS = false;
      this.count = { c1: 0, c2: 0, c3: 0, robot: 0, total: 0 };
      // Destino de cada tipo 1..5 (VB1100..VB1104 del PLC 1): 1..3 carril, 4 Brazo
      this.destinos = this.destinos || XK.model.PIECE_TYPES.map(p => p.def);
      this.dt = [395, 352, 360, 305, 410, 262];
      this.faults = { E: 0, P: 0, net6: 0, qsT: 0 };
      this.life = 0;
      this.force = this.force || {};       // forzados: { vaddr: { mask, val } } (se conservan al reiniciar)
      this.feed(0, false);
      this.build();
    }

    // ---------------------------------------------------------------- mandos
    write(offset, values) {
      const img = this.img;
      img.setRegs(offset, values);
      const vaddr = 1000 + offset * 2;
      // Cotas (40056..40063)
      if (vaddr >= 1110 && vaddr <= 1122) {
        const keys = { 1110: 'A', 1114: 'P', 1118: 'E', 1122: 'S' };
        for (const a in keys) { const v = img.vd(+a); if (v >= -1000 && v <= 116000) this.cotas[keys[a]] = v; }
      }
      if (vaddr >= 1002 && vaddr <= 1010) {
        const j = img.vd(1002), r = img.vd(1006), hb = img.vd(1010);
        if (j >= 1 && j <= 20000) this.params.jog = j;
        if (r >= 1 && r <= 5000) this.params.rebote = r;
        if (hb >= 500 && hb <= 20000) this.params.homingBack = hb;
      }
      if (vaddr <= 1016 && vaddr + values.length * 2 > 1014) { this.dirReq = img.vb(1015); this.modeReq = img.vb(1017); }
      if (vaddr <= 1104 && vaddr + values.length * 2 > 1100) {
        for (let i = 0; i < 5; i++) { const v = img.vb(1100 + i); if (v >= 1 && v <= 4) this.destinos[i] = v; }
      }
      if (vaddr === 1000) this.command(values[0]);
      this.build();
    }

    command(mask) {
      if (!mask) return;
      const auto = this.pn.T.auto;
      if (mask & 0x01 || mask & 0x10) { // Marcha / SB1
        this.faults.qsT = 0;
        if (!this.panelQS()) {
          const wasEmerg = ['T', 'E', 'P', 'S', 'R'].some(k => this[k].emerg) || this.A.emerg;
          this.faults.E = 0; this.faults.P = 0;
          // CMD_ACK_RESET: rearma las unidades detenidas por la seta de la celda; una estacion cuya
          // propia seta se pulso (own) solo se rearma con su SB1 local
          for (const k of ['T', 'E', 'P', 'S', 'R']) if (k === 'T' || k === 'R' || !this[k].own) this[k].emerg = false;
          if (!this.A.own) this.A.emerg = false;
          this.A.hold = false;
          if (auto) {
            if (!this.homed) { this.tStep = 5; this.tSub = 0; this.hm.phase = 0; }
            this.run = true; this.pause = false;
          } else if (mask & 0x10 && !wasEmerg) this.tm.sb1 = true;     // Manual: SB1 del secuenciador paso a paso
        }
      }
      if (mask & 0x02) this.pause = true;
      if (mask & 0x20) { if (auto) this.pause = true; else this.tm.sb2 = true; }
      if (mask & 0x04) { this.faults.E = 0; this.faults.P = 0; this.faults.net6 = 0; this.A.jam = false; this.A.timer = 0; }
      if (mask & 0x08) this.stopAtEnd = true;
      if (mask & 0x40) this.pos += this.params.jog;
      if (mask & 0x80) this.pos -= this.params.jog;
      if (mask & 0x100) this.count = { c1: 0, c2: 0, c3: 0, robot: 0, total: 0 };
    }

    inject(kind) {
      if (kind === 'E') this.faults.E = 12;
      if (kind === 'P') this.faults.P = 12;
      if (kind === 'net6') this.faults.net6 = 10;
      if (kind === 'qsT') { this.faults.qsT = 1; this.run = false; }
    }

    // ---------------------------------------------------------------- forzado de E/S
    // Igual que "Forzar" en STEP 7-Micro/WIN: el bit forzado manda sobre el real. En
    // Alimentacion el programa simulado lee las entradas forzadas y las valvulas forzadas
    // mueven los cilindros; en las demas estaciones solo cambia el bit publicado.
    forced(vaddr, raw) {
      const f = this.force[vaddr];
      return f ? ((raw & ~f.mask) | (f.val & f.mask)) & 0xFF : raw;
    }

    ioAddr(st, key) { return (IO_ADDR[st] || {})[key]; }

    forceState(st, key, b) {
      const f = this.force[this.ioAddr(st, key)];
      if (!f || !(f.mask & (1 << b))) return null;
      return f.val & (1 << b) ? 1 : 0;
    }

    setForce(st, key, b, value) {        // value: 1, 0 o null (quitar)
      const a = this.ioAddr(st, key);
      if (a === undefined) return;
      const f = this.force[a] || { mask: 0, val: 0 };
      const m = 1 << b;
      if (value === null) { f.mask &= ~m; f.val &= ~m; }
      else { f.mask |= m; f.val = value ? f.val | m : f.val & ~m; }
      if (f.mask) this.force[a] = f; else delete this.force[a];
      this.refresh();
    }

    // Clic en la tabla de E/S: normal -> forzado a 1 -> forzado a 0 -> normal
    cycleForce(st, key, b) {
      const now = this.forceState(st, key, b);
      this.setForce(st, key, b, now === null ? 1 : now === 1 ? 0 : null);
    }

    clearForces() { this.force = {}; this.refresh(); }
    forceCount() { let n = 0; for (const a in this.force) for (let m = this.force[a].mask; m; m &= m - 1) n++; return n; }

    refresh() { this.panels(); this.feed(0, this.goNow()); this.build(); }
    goNow() { return this.run && !this.pause && !this.faults.qsT && !this.cellQS && !this.T.emerg && this.pn.T.auto; }
    panelQS() { const p = this.pn; return p.T.qs || this.A.qsPressed || p.E.qs || p.P.qs || p.S.qs; }

    // Tableros de ST1, ST3..ST6: flancos de SB1/SB2 y seta de la celda (cualquier seta para toda la planta)
    panels() {
      const p = this.pn;
      const edge = (o, k) => { const e = o[k] && !o['_' + k]; o['_' + k] = o[k]; return e; };
      this.cellQS = this.panelQS() || !!this.faults.qsT;
      if (this.cellQS) {
        this.run = false;
        for (const k of ['T', 'E', 'P', 'S', 'R']) { this[k].emerg = true; this[k].hold = false; this[k].manPerm = false; if (k !== 'T' && k !== 'R' && this.pn[k].qs) this[k].own = true; }
      }
      // Transporte: SB1 = Marcha y rearme de la celda, SB2 = pausa
      if (edge(p.T, 'sb1')) this.command(0x10);
      if (edge(p.T, 'sb2')) this.command(0x20);
      for (const k of ['E', 'P', 'S']) {
        const o = p[k], st = this[k];
        const e1 = edge(o, 'sb1'), e2 = edge(o, 'sb2');
        if (e1) {
          if (st.emerg) { if (!this.cellQS) { st.emerg = false; st.own = false; } }   // rearme local tras la seta
          else if (st.hold) st.hold = false;                           // SB1 quita la pausa local
          else if (!o.auto) st.manPerm = true;                         // Manual: un paso por pulsacion
        }
        if (e2) { st.manPerm = false; if (o.auto) st.hold = true; }   // SB2: pausa local en Auto
      }
      const R = this.R;
      const r1 = edge(p.R, 'sb1'), r2 = edge(p.R, 'sb2'), r3 = edge(p.R, 'sb3');
      if (r1) { if (R.emerg) { if (!this.cellQS) R.emerg = false; } else if (R.hold) R.hold = false; else if (!p.R.auto) R.manPerm = true; }
      if (r2) { R.hold = false; R.manPerm = false; if (R.emerg && !this.cellQS) R.emerg = false; }   // RESET
      if (r3 && p.R.auto) R.hold = true;                                                           // STOP en Auto
    }
    // La unidad avanza: sin emergencia y, en Auto sin pausa local; en Manual solo con el permiso de SB1
    adv(k) { const st = this[k]; return !st.emerg && (this.pn[k].auto ? !st.hold : st.manPerm); }

    // ---------------------------------------------------------------- Alimentacion: mandos del Demo
    pieceFor(mode) {
      if (mode === 'M' || mode === 'B' || mode === 'N') return mode;
      return ['M', 'B', 'N'][Math.floor(Math.random() * 3)];
    }

    refillSilo(mode) {
      const A = this.A, m = mode || this.feedCfg.refill;
      if (m === 'off') return;
      while ((A.bottom ? 1 : 0) + A.stack.length < 6) {
        if (!A.bottom && A.suj < 0.1 && A.emp < 0.1) A.bottom = this.pieceFor(m);
        else A.stack.push(this.pieceFor(m));
      }
    }

    addPiece(kind) {
      const A = this.A;
      const toBottom = !A.bottom && !A.stack.length && A.suj < 0.1 && A.emp < 0.1;
      if ((A.bottom ? 1 : 0) + A.stack.length >= SILO_CAP || (!toBottom && A.stack.length >= SILO_CAP - 1)) return false;
      if (toBottom) A.bottom = kind; else A.stack.push(kind);
      this.refresh();
      return true;
    }

    emptySilo() { this.A.stack = []; this.A.bottom = null; this.refresh(); }
    clearCradle() { this.A.cuna = null; this.refresh(); }
    setRefill(mode) { this.feedCfg.refill = mode; }
    setFeedAuto(on) { this.A.auto = !!on; this.refresh(); }
    pressSB1() { this.A.sb1 = true; this.refresh(); }

    // ---------------------------------------------------------------- Ensamblaje: silo de nucleos
    coreFor(mode) { return mode === 'M' || mode === 'P' ? mode : (Math.random() < 0.5 ? 'M' : 'P'); }
    refillCores(mode) {
      const m = mode || this.coreCfg.refill;
      if (m === 'off') return;
      while (this.E.cores.length < CORE_HIGH) this.E.cores.push(this.coreFor(m));
    }
    addCore(kind) { if (this.E.cores.length >= CORE_CAP) return false; this.E.cores.push(kind); this.refresh(); return true; }
    emptyCoreSilo() { this.E.cores = []; this.refresh(); }
    setCoreRefill(mode) { this.coreCfg.refill = mode; }
    coreInfo() { const E = this.E; return { cores: E.cores.slice(), refill: this.coreCfg.refill, nestSilo: E.nestSilo, nestGrip: E.nestGrip, grip: E.gripCore, cap: CORE_CAP, high: CORE_HIGH }; }

    // Tablero del gemelo (Godot): pulsadores momentaneos, seta enclavable y selector.
    // on = estado del mando (pulsado / girado a Automatico); la polaridad del contacto se aplica en IB1.
    panel(id, on) {
      const A = this.A;
      if (id === 'ST2_SB1_Marcha') A.sb1Hold = !!on;
      else if (id === 'ST2_SB2_Paro') A.sb2 = !!on;
      else if (id === 'ST2_QS_Emergencia') A.qsPressed = !!on;
      else if (id === 'ST2_SA1_Modo') A.auto = !!on;
      else {
        const m = /^ST([13456])_([A-Z]+\d?)/.exec(id || '');
        if (!m) return false;
        const k = { 1: 'T', 3: 'E', 4: 'P', 5: 'S', 6: 'R' }[m[1]], o = this.pn[k], part = m[2];
        if (part === 'SA1' || part === 'SA') o.auto = !!on;
        else if (k === 'R') {
          if (part === 'SB1' || part === 'SB2' || part === 'SB3') o[part.toLowerCase()] = !!on;
          else if (!/^SB[4-8]$/.test(part)) return false;               // jogs: sin efecto en el Demo
        } else if (part === 'SB1' || part === 'SB2') o[part.toLowerCase()] = !!on;
        else if (part === 'QS') o.qs = !!on;
        else return false;
      }
      this.refresh();
      return true;
    }
    clearFeedJam() { this.A.jam = false; this.A.timer = 0; this.refresh(); }
    feedInfo() {
      const A = this.A;
      return { bottom: A.bottom, stack: A.stack.slice(), cuna: A.cuna, refill: this.feedCfg.refill, auto: A.auto, jam: A.jam, cap: SILO_CAP };
    }

    // Programa de la estacion 2 (02_Alimentacion.awl) sobre una mecanica simple
    feed(dt, go) {
      const A = this.A;
      const raw = bitsOf([A.suj > 0.97, A.suj < 0.03, A.emp > 0.97, A.emp < 0.03, !!A.cuna,
        (A.bottom ? 1 : 0) + A.stack.length >= 3, !!A.bottom, A.bottom === 'M']);   // I0.7 mira la base de abajo del silo, frente a I0.6
      const ib0 = A.ib0 = this.forced(IO_ADDR.A.ib0, raw);
      // IB1: I1.2 SB2 (NA), I1.3 SB1 (NA), I1.4 QS (NC: 1 = liberada), I1.5 SA1 (1 = Automatico)
      const ib1 = A.ib1 = this.forced(IO_ADDR.A.ib1, bitsOf([0, 0, A.sb2, A.sb1 || A.sb1Hold, !A.qsPressed, A.auto]));
      const I = n => !!(ib0 & (1 << n));
      const auto = !!(ib1 & 0x20);
      const sb1 = !!(ib1 & 0x08);
      const sb1Edge = sb1 && !A.sb1Prev;
      A.sb1Prev = sb1;
      if (A.sb1 && dt > 0) A.sb1 = false;
      // El PLC 2 (rev. 19/10) guarda el material en el Paso 10, con la base que se va a empujar
      if (I(6) && (auto ? A.step : A.man) === 10) A.data = I(7) ? 1 : 0;
      // SBR_SEGURIDAD: seta pulsada -> todo a reposo; liberada, espera rearme con SB1
      const sb2 = !!(ib1 & 0x04), sb2Edge = sb2 && !A.sb2Prev;
      A.sb2Prev = sb2;
      let rearm = false;
      if (!(ib1 & 0x10) || this.cellQS) { A.emerg = true; A.step = 0; A.man = 0; A.perm = false; if (!(ib1 & 0x10)) A.own = true; }
      else if (A.emerg && sb1Edge) { A.emerg = false; A.own = false; rearm = true; }
      if (sb2Edge) { A.jam = false; A.timer = 0; A.step = 0; A.man = 0; A.perm = false; if (ib1 & 0x20) A.hold = true; }   // SB2: reset a reposo y, en Auto, pausa
      if (A.hold && sb1Edge && !A.emerg) A.hold = false;                                  // SB1 quita la pausa local
      const edge = sb1Edge && !rearm;

      const next = s => { A.step = s; A.timer = 0; A.settle = 0; };
      if (auto) {
        A.man = 0; A.perm = false;
        if (!A.jam && !A.emerg) {
          if (A.step === 0) {
            if (I(4) && I(1) && I(3)) next(50);
            // No dosifica mientras la pinza de Transporte sigue en la cuna (chocaria con ella)
            else if ((go || edge) && !A.hold && !this.pickingAtFeed() && I(6) && !I(4) && I(1) && I(3)) next(10);
          } else if (A.step === 10) { if (I(0)) next(20); }
          else if (A.step === 20) { if (I(2) && I(4)) next(30); }
          else if (A.step === 30) { if (I(3)) next(40); }
          else if (A.step === 40) { if (I(1)) { A.settle += dt; if (A.settle >= 0.3) next(50); } }
          else if (A.step === 50) { if (!I(4)) next(0); }
          if (A.step >= 10 && A.step <= 40) { A.timer += dt; if (A.timer > 3) A.jam = true; }
        }
      } else {
        const ok = { 10: I(0), 20: I(2) || I(4), 30: I(3), 40: I(1) }[A.man];
        if (A.man === 0) { if (edge && !A.jam && !A.emerg) { A.man = 10; A.perm = false; } }
        else {
          if (ok && !A.jam) A.perm = true;
          if (A.perm && edge) { A.man = A.man === 40 ? 0 : A.man + 10; A.perm = false; }
        }
      }

      const s = auto ? A.step : A.man;
      const run = !A.jam && !A.emerg;
      // HL2 (Q0.7) como SBR_ACTUADORES Network 4: Manual en reposo 1 Hz; Manual esperando SB1 2 Hz;
      // Auto en pausa o con base lista (paso 50) fija; esperando rearme tras la seta 2 Hz
      const blink1 = (this.t % 1) < 0.5, blink2 = (this.t % 0.5) < 0.25;
      const waitRearm = A.emerg && !!(ib1 & 0x10) && !this.cellQS;
      const yellow = !A.emerg && ((!auto && A.man === 0 && blink1) || (!auto && A.perm && blink2) ||
        (auto && (A.hold || this.pause || A.step === 50))) || (waitRearm && blink2);
      const qb0 = A.qb0 = this.forced(IO_ADDR.A.qb0, bitsOf([run && (s === 10 || s === 20 || s === 30), run && s === 20, 0, 0, 0, 0, 0, yellow]));
      A.qb1 = this.forced(IO_ADDR.A.qb1, bitsOf([auto && go && run, A.jam || A.emerg || (auto && A.step === 0 && !I(6))]));

      // Mecanica
      const toward = (pos, target, t) => pos + Math.max(-dt / t, Math.min(dt / t, target - pos));
      A.suj = toward(A.suj, qb0 & 1 ? 1 : 0, T_SUJ);
      A.emp = toward(A.emp, qb0 & 2 ? 1 : 0, T_EMP);
      if (A.bottom && A.cuna && A.emp > 0.4) A.emp = 0.4;           // la cuna ocupada frena la base
      if (A.emp > 0.97 && A.bottom && !A.cuna) { A.cuna = A.bottom; A.bottom = null; }
      // La columna baja cuando el sujetador y el empujador estan retraidos y no hay base abajo
      if (!A.bottom && A.stack.length && A.suj < 0.1 && A.emp < 0.1) {
        A.dropT += dt;
        if (A.dropT >= 0.15) { A.bottom = A.stack.shift(); A.dropT = 0; }
      } else A.dropT = 0;
      // Reposicion automatica del Demo cuando el silo se vacia
      if (this.feedCfg.refill !== 'off' && !A.bottom && !A.stack.length) {
        A.emptyT += dt;
        if (A.emptyT > 2) { A.emptyT = 0; this.refillSilo(); }
      } else A.emptyT = 0;
    }

    // ---------------------------------------------------------------- simulacion
    tick(dt) {
      this.t += dt;
      this.life = (this.life + 1) & 0xFF;
      for (const k in this.faults) if (this.faults[k] > 0 && k !== 'qsT') this.faults[k] = Math.max(0, this.faults[k] - dt);
      if (this.dirReq === 1) this.rev = false;
      if (this.dirReq === 2) this.rev = true;
      if (this.modeReq === 1 || this.modeReq === 2) this.vfdMode = this.modeReq;
      this.panels();
      const go = this.goNow();
      this.prevPos = this.pos;
      // Con Transporte en Manual las estaciones siguen trabajando con sus propias ordenes
      const manualOk = !this.pn.T.auto && !this.cellQS && !this.T.emerg && !this.faults.qsT;
      this.stations(dt, go || manualOk);
      if (go) this.transport(dt);
      else if (manualOk) this.manualTick(dt);
      this.build();
    }

    moveTo(target, dt) {
      const d = target - this.pos;
      const step = SPEED * dt;
      if (Math.abs(d) <= step) { this.pos = target; return true; }
      this.pos += Math.sign(d) * step;
      return false;
    }

    // Maniobra del manipulador (pick / place) en ~2.4 s
    maneuverTick(dt, kind) {
      if (!this.maneuver) { this.maneuver = kind; this.manSub = 20; this.tTimer = 0; }
      this.tTimer += dt;
      const seq = [20, 30, 40, 45, 50, 60, 99];
      const idx = Math.min(seq.length - 1, Math.floor(this.tTimer / 0.38));
      this.manSub = seq[idx];
      if (this.manSub >= 40 && kind === 1) this.holding = true;
      if (this.manSub >= 40 && kind !== 1) this.holding = false;
      if (this.manSub === 99) { this.maneuver = 0; this.manSub = 0; this.tTimer = 0; return true; }
      return false;
    }

    // Homing sobre el inductivo I0.0 como SBR_HOMING (fase VB15): 10 salir del sensor, 20 busqueda
    // rapida a la izquierda, 30 retroceso VD240, 40 aproximacion lenta -> referencia (pos = 0)
    homingTick(dt) {
      const H = this.hm;
      const go = (target, speed) => {
        const d = target - this.pos, st = speed * dt;
        if (Math.abs(d) <= st) { this.pos = target; return true; }
        this.pos += Math.sign(d) * st; return false;
      };
      if (!H.phase) { H.phase = Math.abs(this.pos) < 200 ? 10 : 20; H.target = this.pos + 3000; }
      if (H.phase === 10) { if (go(H.target, 4000)) H.phase = 20; }
      else if (H.phase === 20) { if (go(0, SPEED)) { H.phase = 30; H.target = this.params.homingBack; } }
      else if (H.phase === 30) { if (go(H.target, 4000)) H.phase = 40; }
      else if (H.phase === 40) { if (go(0, 2000)) { H.phase = 0; this.homed = true; return true; } }
      return false;
    }

    // Recoger en Alimentacion: la pinza cierra sobre la base y la base deja la cuna
    gripAtFeed() {
      if (this.maneuver === 1 && this.holding && this.A.cuna && !this.gripBase && Math.abs(this.pos - this.cotas.A) < 500) {
        this.gripBase = this.A.cuna; this.A.cuna = null;
      }
    }
    pickingAtFeed() { return this.maneuver === 1 && Math.abs(this.pos - this.cotas.A) < 500; }

    // Lo que pasa con la pieza al terminar cada maniobra (codigos de paso del automatico)
    pieceEffect(code) {
      if (code === 10) {
        // La base ya viaja en la pinza: la cuna no se toca (puede tener la siguiente base).
        // El tipo final se decide en Ensamblaje con el nucleo; la negra no lleva nucleo (tipo 5)
        const base = this.gripBase || 'B';
        this.gripBase = null;
        this.piece = { base, core: null, type: base === 'N' ? 5 : 0 };
        this.pieceType = 0;
      } else if (code === 20) {
        this.E.piece = true; this.E.black = !!this.piece && this.piece.type === 5; this.E.step = 10; this.E.timer = 0;
      } else if (code === 22) {
        this.E.piece = false; this.E.step = 0;
        this.pieceType = this.E.black ? 5 : 0;
      } else if (code === 30) {
        this.P.piece = true; this.P.step = 0; this.P.timer = -0.8; this.P.start = true;
      } else if (code === 32) {
        this.P.piece = false; this.P.step = 0;
      } else if (code === 50) {
        const type = this.piece ? (this.piece.type || 2) : 2;
        this.S.piece = true; this.S.pType = type; this.S.step = 10; this.S.timer = 0;
        this.piece = null; this.pieceType = 0;
      }
    }

    transport(dt) {
      const st = this.tStep;
      if (st === 0) { this.tStep = this.homed ? 10 : 5; this.tSub = 0; this.hm.phase = 0; return; }
      if (st === 5) {
        if (this.homingTick(dt)) { this.tStep = 10; this.tSub = 0; }
        return;
      }
      const targets = { 10: 'A', 20: 'E', 22: 'E', 30: 'P', 32: 'P', 50: 'S' };
      if (this.tSub <= 1) {
        this.tSub = 1;
        if (this.moveTo(this.cotas[targets[st]], dt)) this.tSub = 2;
        return;
      }
      if (this.tSub === 2) {
        const ready = {
          10: this.A.step === 50 && !!(this.A.ib1 & 0x20), 20: this.E.step === 0, 22: this.E.step === 120,
          30: this.P.step === 0, 32: this.P.step === 110, 50: this.S.step === 0
        }[st];
        if (ready) this.tSub = 3;
        return;
      }
      const kind = { 10: 1, 20: 2, 22: 1, 30: 2, 32: 1, 50: 3 }[st];
      const done = this.maneuverTick(dt, kind);
      this.gripAtFeed();
      if (!done) return;
      this.tSub = 0;
      this.pieceEffect(st);
      const next = { 10: 20, 20: 22, 22: this.E.black ? 50 : 30, 30: 32, 32: 50, 50: 10 }[st];
      if (st === 50 && this.stopAtEnd) { this.stopAtEnd = false; this.run = false; this.tStep = 0; }
      else this.tStep = next;
    }

    // Manual de Transporte como SBR_MAN_STEP (VW12 paso, VB14 sub-etapa 0 lanzar / 1 en curso / 2 espera SB1).
    // SB1 en reposo: sin referencia hace homing; con referencia recoge en Alimentacion cuando hay base.
    // SB2 en reposo: homing. SB2 con un ciclo activo: vuelve al reposo. Cada SB1 ejecuta el siguiente paso.
    manualTick(dt) {
      const M = this.tm, sb1 = M.sb1, sb2 = M.sb2;
      M.sb1 = false; M.sb2 = false;
      const to = step => { M.step = step; M.sub = 0; M.mem = false; this.hm.phase = 0; };
      if (sb2) {
        if (M.step > 0) { to(0); this.maneuver = 0; this.manSub = 0; this.bounce = 0; }
        else to(90);
        return;
      }
      if (sb1 && (M.step === 0 || M.sub === 2)) M.mem = true;            // memoria de SB1 (M26.2)
      const st = M.step;
      if (st === 0) {
        if (sb1 && !this.homed) { to(90); return; }
        const feedReady = !!this.A.cuna && (this.A.step === 50 || (this.A.step === 0 && this.A.man === 0));   // STAT_DONE o cuna con la estacion quieta
        if (M.mem && this.homed && feedReady) to(1);
        return;
      }
      if (st === 90) { if (this.homingTick(dt)) to(0); return; }
      if (st === 10) {                                                     // retorno con re-referencia
        if (M.sub === 0) { M.sub = 1; this.hm.phase = 0; }
        if (M.sub === 1) { if (this.homingTick(dt)) M.sub = 2; return; }
        if (this.moveTo(this.cotas.A, dt)) to(0);
        return;
      }
      const kinds = { 1: 1, 3: 2, 4: 1, 6: 2, 7: 1, 9: 3 };
      const codes = { 1: 10, 3: 20, 4: 22, 6: 30, 7: 32, 9: 50 };
      if (kinds[st]) {                                                     // maniobras
        if (M.sub === 0) M.sub = 1;
        if (M.sub === 1) {
          const done = this.maneuverTick(dt, kinds[st]);
          this.gripAtFeed();
          if (done) { this.pieceEffect(codes[st]); M.sub = 2; }
          return;
        }
      } else {                                                             // viajes 2 -> E, 5 -> P, 8 -> S (con rebote)
        const target = this.cotas[{ 2: 'E', 5: 'P', 8: 'S' }[st]];
        if (M.sub === 0) { M.sub = 1; this.bounce = st === 8 ? 1 : 0; }
        if (M.sub === 1) {
          if (this.bounce === 1) { if (this.moveTo(target + this.params.rebote, dt)) this.bounce = 2; return; }
          if (this.moveTo(target, dt)) { M.sub = 2; this.bounce = 0; }
          return;
        }
      }
      if (M.sub !== 2 || !M.mem) return;
      // Avance con SB1: el paso se ejecuta en cuanto la estacion destino esta lista
      const next = {
        1: 2, 2: this.E.step === 0 ? 3 : 0, 3: this.E.step === 120 ? 4 : 0, 4: this.E.black ? 8 : 5,
        5: this.P.step === 0 && !this.P.piece ? 6 : 0, 6: this.P.step === 110 ? 7 : 0, 7: 8,
        8: this.S.step === 0 && this.pn.S.auto ? 9 : 0, 9: 10
      }[st];
      if (next) to(next);
    }

    stations(dt, go) {
      // Alimentacion: repone una base cada vez que la cuna queda libre
      this.feed(dt, go);
      // Ensamblaje: preparacion de nucleos en los dos nidos
      const E = this.E, eAdv = this.adv('E'), eStep0 = E.step;
      if (eAdv && (go || E.step !== 0)) {
        if (E.prep === 0) {
          if (E.nestSilo && !E.nestGrip && !(E.step >= 50 && E.step <= 70)) { E.prep = 40; E.prepTimer = 0; E.plateB = !E.plateB; }
          else if (!E.nestSilo && E.cores.length) { E.prep = 20; E.prepTimer = 0; }
        } else {
          E.prepTimer += dt;
          if (E.prep === 20 && E.prepTimer > 1.0) { E.nestSilo = E.cores.shift() || null; E.prep = 30; E.prepTimer = 0; }
          else if (E.prep === 30 && E.prepTimer > 0.7) { E.prep = 0; }
          else if (E.prep === 40 && E.prepTimer > 1.0) { E.nestGrip = E.nestSilo; E.nestSilo = null; E.prep = 0; }
        }
      }
      if (eAdv && E.step >= 10 && E.step < 120 && !this.faults.E) {
        E.timer += dt;
        if (E.step === 10 && E.timer > 0.6) {
          if (E.black) { E.data = 5; E.step = 120; }
          else { E.data = 1; if (E.nestGrip && E.prep !== 40) { E.step = 50; E.timer = 0; } }
        } else if (E.step >= 50 && E.timer > 0.45) {
          const order = [50, 60, 70, 80, 90, 95, 100, 110, 120];
          const next = order[order.indexOf(E.step) + 1];
          if (E.step === 60) { E.gripCore = E.nestGrip; }
          if (E.step === 70) E.nestGrip = null;
          if (E.step === 95) {
            // El nucleo queda en la pieza: el tipo final sale de la base y del nucleo (matriz de clasificacion)
            if (this.piece && this.piece.base !== 'N') {
              const core = this.piece.core = E.gripCore || 'P', metal = core === 'M';
              this.piece.type = this.piece.base === 'M' ? (metal ? 1 : 4) : (metal ? 3 : 2);
            }
            E.gripCore = null;
          }
          E.step = next; E.timer = 0;
        }
      }
      if (E.step !== eStep0) E.manPerm = false;
      if (this.coreCfg.refill !== 'off' && !E.cores.length) { E.emptyT += dt; if (E.emptyT > 2) { E.emptyT = 0; this.refillCores(); } }
      else E.emptyT = 0;
      // Procesamiento
      const P = this.P, pStep0 = P.step;
      if (P.start && !this.faults.P && this.adv('P')) {
        P.timer += dt;
        if (P.timer > 0) {
          const order = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110];
          const i = Math.min(order.length - 1, Math.floor(P.timer / 0.45));
          P.step = order[i];
          if (P.step === 110) P.start = false;
        }
      }
      if (P.step !== pStep0) P.manPerm = false;
      // Seleccion y variador
      const S = this.S, sAdv = this.adv('S'), sStep0 = S.step;
      if (S.step !== 0 && sAdv) {
        S.timer += dt;
        const lane = { 1: 30, 2: 40, 3: 50, 4: 60 }[this.destinos[S.pType - 1] || 4];   // destino del tipo
        if (S.step === 10 && S.timer > 1.2) { S.step = 20; S.timer = 0; S.lane = lane === 60 ? 4 : (lane - 20) / 10; }
        else if (S.step === 20 && S.timer > 1.5) { S.step = lane === 60 ? 60 : 25; S.timer = 0; }
        else if (S.step === 25 && S.timer > 0.7) { S.step = lane; S.timer = 0; }
        else if ((S.step === 30 || S.step === 40 || S.step === 50) && S.timer > 0.4) { S.step += 2; S.timer = 0; S.piece = false; }
        else if ((S.step === 32 || S.step === 42 || S.step === 52) && S.timer > 2) {
          const key = { 32: 'c1', 42: 'c2', 52: 'c3' }[S.step];
          this.count[key]++; this.count.total++;
          S.step = 0; S.timer = 0;
        } else if (S.step === 60 && this.R.step === 0) { this.R.step = 100; this.R.timer = 0; }
      }
      if (S.step !== sStep0) S.manPerm = false;
      const target = !sAdv ? 0 : S.step === 10 || S.step === 15 ? 30 : S.step === 20 ? 18 : 0;
      S.freq += Math.max(-dt * 30, Math.min(dt * 30, target - S.freq));
      if (S.freq < 0.05) S.freq = 0;
      // Brazo
      const R = this.R, rStep0 = R.step;
      if (R.step >= 100 && this.adv('R')) {
        R.timer += dt;
        const order = [100, 110, 120, 130, 140, 150, 160, 170, 180];
        const i = Math.floor(R.timer / 0.8);
        if (i >= order.length) { R.step = 0; R.timer = 0; this.count.robot++; this.count.total++; }
        else {
          R.step = order[i];
          if (R.step >= 110 && S.step === 60) { S.step = 0; S.piece = false; }
        }
      }
      if (R.step !== rStep0) R.manPerm = false;
      // Tiempos neumaticos con algo de ruido
      this.dt = this.dt.map((v, i) => Math.round([395, 352, 360, 305, 410, 262][i] + (Math.random() - 0.5) * 30));
    }

    // ---------------------------------------------------------------- imagen
    build() {
      const img = this.img;
      const go = this.run && !this.pause;
      const pn = this.pn, Tst = this.T;
      const qsT = !this.faults.qsT && !this.cellQS && !Tst.emerg;      // seta de Transporte efectiva (M15.0)
      const blink1 = (this.t % 1) < 0.5, blink2 = (this.t % 0.5) < 0.25;
      // Focos de un tablero como en los programas: verde = Auto en marcha; ambar = Manual en reposo 1 Hz,
      // Manual con permiso 2 Hz, Auto en pausa fija; esperando rearme 2 Hz; rojo = seta o alarma
      const lamps = (k, busy, alarm) => {
        const st = this[k], auto = pn[k].auto, waitRearm = st.emerg && !this.cellQS;
        return {
          green: auto && go && qsT && !st.emerg && !st.hold && !alarm,
          amber: (!st.emerg && ((!auto && !st.manPerm && blink1) || (!auto && st.manPerm && blink2) || (auto && (st.hold || this.pause)))) || (waitRearm && blink2),
          red: st.emerg || !!alarm
        };
      };
      const nodesDown = this.faults.net6 > 0 ? 0x40 : 0;
      img.setVb(1000, 0); img.setVb(1001, 0);
      img.setVd(1002, this.params.jog); img.setVd(1006, this.params.rebote); img.setVd(1010, this.params.homingBack);
      img.setVb(1014, 0); img.setVb(1015, this.dirReq); img.setVb(1016, 0); img.setVb(1017, this.modeReq);
      img.setVb(1020, 0);
      const tAuto = pn.T.auto, tm = this.tm;
      img.setVb(1021, bitsOf([this.run && tAuto, this.pause, qsT, tAuto, tAuto ? this.tStep > 0 : tm.step > 0, !qsT || this.faults.E || this.faults.P, !tAuto]));
      const E = this.E, P = this.P, A = this.A, S = this.S, R = this.R;
      const eReady = E.step === 0 && !this.faults.E, pReady = P.step === 0 && !P.piece;
      const aAuto = !!(A.ib1 & 0x20), aStep = aAuto ? A.step : A.man, aI6 = !!(A.ib0 & 0x40), aI4 = !!(A.ib0 & 0x10);
      img.setVb(1023, bitsOf([0, this.homed, aStep === 0, eReady, pReady, S.step === 0, R.step === 0]));
      img.setVw(1024, tAuto ? this.tStep : tm.step);   // VW16 en Automatico, VW12 en Manual
      img.setVw(1026, aStep); img.setVw(1028, E.step); img.setVw(1030, P.step); img.setVw(1032, S.step); img.setVw(1034, R.step);
      img.setVw(1036, this.pieceType);
      img.setVb(1039, bitsOf([eReady, pReady, S.step === 0, R.step >= 110, R.step >= 100]));
      img.setVw(1040, 0);
      img.setVb(1047, bitsOf([false, false, false, false, false, nodesDown > 0]));
      // Baliza de planta (SBR_BALIZA_PLANTA, VB37): roja intermitente = seta en alguna unidad o falta rearme;
      // roja fija = alarma; verde = produciendo en Auto; amarilla intermitente = pausa o silo vacio;
      // amarilla fija = celda detenida
      const anyEmerg = this.cellQS || Tst.emerg || A.emerg || E.emerg || P.emerg || S.emerg;
      const alarm = this.faults.E || this.faults.P || nodesDown || A.jam;
      const siloEmpty = aAuto && A.step === 0 && !aI6;
      const warn = (pn.T.auto && this.pause) || siloEmpty || !E.cores.length || E.hold || P.hold || S.hold || A.hold;
      const producing = pn.T.auto && this.run && !this.pause && qsT;
      const beacon = anyEmerg ? 0x10 : (alarm ? 0x08 : (producing ? 0x01 : 0) | (warn ? 0x04 : 0) | (!producing && !warn ? 0x02 : 0));
      img.setVb(1051, beacon);
      img.setVb(1053, bitsOf([S.step === 60, R.step === 0, true, R.step > 0, false, nodesDown > 0, R.step >= 100, R.step >= 110]));
      const waitBits = this.tSub === 2 && go ? (1 << ({ 10: 0, 20: 1, 22: 2, 30: 3, 32: 4, 50: 5 }[this.tStep] || 0)) : 0;
      img.setVb(1055, waitBits);
      img.setVb(1057, bitsOf([false, false, A.jam, this.faults.E > 0, this.faults.P > 0, false, nodesDown > 0, anyEmerg]));
      [1060, 1062, 1064, 1066, 1068, 1070].forEach((a, i) => img.setVw(a, this.dt[i]));
      img.setVd(1110, this.cotas.A); img.setVd(1114, this.cotas.P); img.setVd(1118, this.cotas.E); img.setVd(1122, this.cotas.S);
      img.setVd(1126, Math.round(this.pos));
      img.setVw(1132, Math.round(S.freq * 100)); img.setVw(1134, 5380); img.setVw(1136, Math.round(S.freq * 4.2)); img.setVw(1138, S.freq > 0 ? 1 : 5);
      img.setVw(1144, this.vfdMode); img.setVw(1146, 0);
      img.setVb(1181, bitsOf([S.step === 32, S.step === 42, S.step === 52, Math.abs(this.pos) < 200, false, false]));
      img.setVw(1182, this.count.c1); img.setVw(1184, this.count.c2); img.setVw(1186, this.count.c3);
      img.setVw(1188, this.count.robot); img.setVw(1190, this.count.total);
      for (let i = 0; i < 5; i++) img.setVb(1100 + i, this.destinos[i]);
      img.setVb(1105, 0);

      // Transporte: E/S segun la maniobra
      const sub = this.manSub;
      const down = sub === 30 || sub === 40 || sub === 45;
      const ext = sub >= 20 && sub < 60;
      const toBelt = this.maneuver === 3 && sub >= 20 && sub < 70;
      const moving = Math.abs(this.pos - this.prevPos) > 0.5;
      const homing = this.hm.phase > 0;
      img.setVb(1200, bitsOf([Math.abs(this.pos) < 200, false, false, down, !down, toBelt, !toBelt, ext]));
      img.setVb(1201, bitsOf([!ext, this.holding, true]));
      img.setVb(1202, bitsOf([S.step === 32, S.step === 42, S.step === 52, false, pn.T.sb2, pn.T.sb1, !pn.T.qs && !this.faults.qsT, pn.T.auto]));
      img.setVb(1203, bitsOf([moving, false, moving && this.pos > this.prevPos, !down, toBelt, !toBelt, ext, !this.holding]));  // Q0.0 PTO, Q0.2 DIR, Q0.3 vertical arriba, Q0.4/Q0.5 giro, Q0.6 doble vastago, Q0.7 abrir pinza
      const tL = lamps('T', go, false);
      img.setVb(1204, bitsOf([this.holding, tL.red, false, false, false, tL.amber, tL.green, tL.red]));
      img.setVb(1205, this.maneuver); img.setVb(1206, tAuto ? this.tSub : 0); img.setVb(1207, tAuto ? 0 : tm.sub); img.setVb(1208, sub);
      img.setVb(1209, nodesDown);
      img.setVb(1210, bitsOf([this.homed, homing, this.maneuver > 0, moving && !homing, tAuto && this.tSub === 2 && go, this.bounce > 0, this.stopAtEnd, R.step >= 100]));
      img.setVb(1211, this.hm.phase);

      // Alimentacion
      img.setVb(1212, bitsOf([
        aStep === 0 && !A.jam && !A.emerg && (!aAuto || (aI6 && !aI4)),     // listo
        aAuto ? A.step > 0 && A.step < 50 : A.man > 0,           // trabajando
        aAuto && A.step === 50 && aI4,                           // base lista en la cuna
        A.jam, false,
        aAuto && A.step === 0 && !aI6,                           // silo vacio
        A.emerg,                                                 // emergencia (seta o falta rearme)
        (A.ib0 & 0x0A) === 0x0A                                  // ambos cilindros en reposo
      ]));
      img.setVb(1213, aStep);
      img.setVb(1214, A.ib0);
      img.setVb(1215, A.data);
      img.setVb(1216, A.ib1);
      img.setVb(1217, A.qb0);
      img.setVb(1218, A.qb1);

      // Ensamblaje
      const eAl = this.faults.E > 0;
      img.setVb(1220, bitsOf([eReady, E.step >= 10 && E.step < 120, E.step === 120, eAl, false, !E.cores.length, E.emerg, true]));
      img.setVb(1221, E.step);
      const retExt = E.prep === 20 || (E.prep === 30 && false);
      // I0.0 nucleo al pie del tubo (a la altura del cilindro inferior); I0.1 nivel alto con 6 apilados
      img.setVb(1222, bitsOf([E.cores.length >= 1, E.cores.length >= CORE_HIGH, !!E.nestSilo, !!E.nestGrip, E.piece && !E.black, retExt, !retExt, E.prep !== 20]));
      img.setVb(1223, E.data);
      const vDown = E.step === 50 || E.step === 60 || E.step === 90 || E.step === 95;
      const hFwd = E.step >= 80 && E.step <= 100;
      img.setVb(1224, bitsOf([E.prep === 20, !E.plateB && E.prep !== 40, E.plateB && E.prep !== 40, E.gripCore, vDown, !vDown, !hFwd, hFwd]));
      const bRed = (beacon & 0x08) || ((beacon & 0x10) && blink1), bAmb = (beacon & 0x02) || ((beacon & 0x04) && blink1);
      img.setVb(1225, bitsOf([E.prep === 20, E.prep === 20, E.plateB, E.step >= 60 && E.step <= 90, vDown, hFwd, bRed, bAmb]));
      img.setVb(1226, (bitsOf([0, 0, 0, 0, pn.E.sb2, pn.E.sb1, !pn.E.qs, pn.E.auto]) & 0xF0) | (E.prep / 10));
      const eL = lamps('E', E.step > 0, eAl);
      img.setVb(1086, 0);
      img.setVb(1087, bitsOf([beacon & 0x01, false, false, false, false, eL.amber, eL.green, eL.red]));   // QB1 del PLC 3
      const eDiag = bitsOf([!go, E.step === 0, E.step === 10 && !E.black && !E.nestGrip, E.step === 120, false, !E.cores.length, eAl, false]);
      img.setVb(1227, eDiag);

      // Procesamiento
      const pAl = this.faults.P > 0;
      img.setVb(1228, bitsOf([pReady, P.step > 0 && P.step < 110, P.step === 110, pAl, false, false, P.emerg, P.step === 0 || P.step >= 100]));
      img.setVb(1229, P.step);
      const pPress = P.step >= 20 && P.step <= 80;
      const pDown = P.step === 30 || P.step === 40 || P.step === 60 || P.step === 70;
      img.setVb(1230, bitsOf([P.piece, P.step >= 10 && P.step <= 90, !pPress, pPress, !pDown, pDown]));
      img.setVb(1231, 0);
      const pL = lamps('P', P.step > 0, pAl);
      img.setVb(1232, bitsOf([0, 0, pn.P.sb2, pn.P.sb1, !pn.P.qs, pn.P.auto]));
      img.setVb(1233, bitsOf([P.step >= 10 && P.step <= 90, false, pPress, pDown, false, false, false, pL.amber]));
      img.setVb(1234, bitsOf([pL.green, pL.red]));

      // Seleccion
      img.setVb(1236, bitsOf([S.step === 0 && !S.emerg, S.step > 0 && S.step !== 60, S.step === 32 || S.step === 42 || S.step === 52, false, false, false, S.step === 60, true]));
      img.setVb(1237, S.step);
      const tickEnc = S.freq > 0 ? (Math.floor(this.t * 8) & 3) : 0;
      const sAt = S.step === 10 && S.timer > 0.6;                          // pieza frente al inductivo y la fibra
      img.setVb(1238, bitsOf([tickEnc & 1, tickEnc & 2, S.freq > 0 && (Math.floor(this.t * 2) & 1), S.piece && S.step === 10 && S.timer < 0.6,
        sAt && [1, 3].includes(S.pType), sAt && [1, 4].includes(S.pType), false, S.step === 30 || S.step === 32]));
      img.setVb(1239, S.lane | (S.lane ? S.pType << 4 : 0));   // destino (bits 0..3) + tipo (bits 4..7)
      img.setVw(1240, Math.round(S.freq * 100)); img.setVw(1242, Math.round(S.freq * 4.2)); img.setVw(1244, 5380);
      const sL = lamps('S', S.step > 0, false);
      img.setVb(1246, this.vfdMode | (sL.green ? 0x04 : 0) | (sL.red ? 0x08 : 0) | (pn.S.qs ? 0x10 : 0) | (this.rev ? 0x20 : 0) | (pn.S.auto ? 0x40 : 0) | (S.emerg ? 0x80 : 0));
      img.setVb(1247, 0);
      img.setVb(1248, bitsOf([S.freq > 0 && this.vfdMode === 1, this.rev && S.freq > 0 && this.vfdMode === 1, false, false, S.step === 30, S.step === 40, S.step === 50, sL.amber]));
      img.setVb(1249, 0);

      // Brazo
      img.setVb(1250, bitsOf([R.step === 0 && pn.R.auto && !R.emerg, R.step > 0, false, false, false, false, R.step >= 110 && R.step < 120, true]));
      img.setVb(1251, R.step);
      const rHome = R.step === 0 || R.step === 180;
      img.setVb(1252, bitsOf([rHome, rHome, R.step === 120 || R.step === 130, rHome, R.step === 130, pn.R.auto, pn.R.sb2, pn.R.sb1]));
      img.setVb(1253, 0);
      img.setVb(1254, this.life);
      img.setVb(1255, beacon);
      // Datos del Demo en registros que el PLC no usa (40097..40100 = VB1192..VB1199) para
      // dibujar el silo y para el gemelo: contenido del silo, cuna, pinza y carrera de cilindros
      const slots = [A.bottom].concat(A.stack).slice(0, SILO_CAP);
      const code = k => BASE_CODE[k] || 0;
      const grip = this.holding ? code(this.piece ? this.piece.base : this.gripBase) : 0;
      let silo = 0;
      slots.forEach((k, i) => { silo |= code(k) << (2 * i); });
      img.setVb(1192, (A.bottom ? 1 : 0) + A.stack.length);
      img.setVb(1193, code(A.cuna) | (grip << 4));
      img.setVb(1194, silo & 0xFF); img.setVb(1195, (silo >> 8) & 0xFF);
      const cc = k => CORE_CODE[k] || 0;
      let coreBits = 0;
      E.cores.slice(0, 16).forEach((k, i) => { if (k === 'M') coreBits |= 1 << i; });
      img.setVb(1088, E.cores.length);                                    // nucleos en el silo
      img.setVb(1089, coreBits & 0xFF); img.setVb(1090, (coreBits >> 8) & 0xFF);   // bit i = 1: nucleo i (0 = abajo) metalico
      img.setVb(1091, cc(E.nestSilo) | (cc(E.nestGrip) << 4));            // nido bajo el silo / nido bajo la pinza
      img.setVb(1092, cc(E.gripCore) | (cc(this.piece && this.piece.core) << 4));   // pinza de Ensamblaje / nucleo de la pieza en curso
      img.setVb(1093, 0);
      img.setVb(1196, DEMO_SIGN); img.setVb(1197, Math.round(A.dropT / 0.15 * 100));
      img.setVb(1198, Math.round(A.emp * 100)); img.setVb(1199, Math.round(A.suj * 100));
      // Forzados del Demo sobre los bytes de E/S publicados (tambien los ve el gemelo)
      for (const a in this.force) img.setVb(+a, this.forced(+a, img.vb(+a)));
      img.stamp = Date.now();
    }
  }

  XK.Simulator = Simulator;
})(window.XK);
