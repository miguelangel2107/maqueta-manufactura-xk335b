/* =============================================================================
   SCADA XK-335B - Cinta en vivo: tendencia y predicción de la cinta de Selección.
   Solo lee: no escribe ningún registro. Usa lo que ya llega por el cable durante el modo laboratorio
   (registros 128..146, ver laboratorio.js): posición de HC0, consigna, frecuencia de salida y corriente.
   Filtro de Kalman x = [posición, velocidad, carga, tendencia de la carga]; la carga se expresa como caída de
   velocidad en mm/s. El modelo se carga de modelo_cinta.json (matlab/identificar_cinta.m).
   La lectura sigue aunque se cambie de ventana, para poder usar «Marcha a f0» en el laboratorio.
   ============================================================================= */
'use strict';

(function (XK) {
  const { h, txt, icon, ui, store } = XK;

  const PARTIDA = { G: 10, v0: 0, tau: 0.12, theta: 0.02, s_max: 100, fa: 15, fp: 12, I0: 0.22, kI: 0.006, origen: 'partida' };
  const AJUSTE = { sigma_d: 20, sigma_r: 2, tau_r: 1.5, sigma_d_proy: 6, sigma_r_proy: 4, sigma_t: 0.03 };
  const VENTANA_S = 30, MAX_REG = 12000, HORIZONTE_MAX = 3;
  const ESTADOS = ['Fuera del laboratorio', 'En reposo', 'Configurando el variador', 'Esperando a f0', 'Registrando',
    'Ensayo terminado', 'Ensayo cortado', 'Marcha de prueba'];

  // ------------------------------------------------------------------ álgebra mínima
  const mul = (A, B) => A.map(f => B[0].map((_, j) => f.reduce((s, v, k) => s + v * B[k][j], 0)));
  const tr = A => A[0].map((_, j) => A.map(f => f[j]));
  const sum = (A, B) => A.map((f, i) => f.map((v, j) => v + B[i][j]));
  const diag = d => d.map((v, i) => d.map((_, j) => (i === j ? v : 0)));

  // ------------------------------------------------------------------ predictor
  function Predictor(m, cuentasMm) {
    const a = AJUSTE;
    const Ac = [[0, 1, 0, 0], [0, -1 / m.tau, -1 / m.tau, 0], [0, 0, 0, 1], [0, 0, 0, -1 / a.tau_r]];
    const DT = 0.01;
    const I4 = diag([1, 1, 1, 1]);
    const Ad = I4.map((f, i) => f.map((v, j) => v + Ac[i][j] * DT));
    const AdT = tr(Ad);
    const Qd = diag([0, 4 * DT, a.sigma_d ** 2 * DT, a.sigma_r ** 2 * DT]);
    const QdP = diag([0, 4 * DT, a.sigma_d_proy ** 2 * DT, a.sigma_r_proy ** 2 * DT]);
    const yo = {
      x: [0, 0, 0, 0], P: diag([1, 100, 100, 25]), resto: 0, ab: 0,
      entrada(x, f) {                                    // entrada G f - v0 con límite de par y zona muerta
        const v = Math.max(x[1], 0), parada = v < 2;
        const s = (parada && Math.abs(f) < m.fa) || (!parada && Math.abs(f) < m.fp) ? 0
          : Math.max(-m.s_max, Math.min(m.s_max, m.G * f - v));
        return v + s - m.v0;
      },
      paso(x, f) {
        const u = yo.entrada(x, f);
        const n = [x[0] + x[1] * DT, x[1] + (u - x[1] - x[2]) * DT / m.tau, x[2] + x[3] * DT, x[3] - x[3] * DT / a.tau_r];
        n[1] = Math.max(n[1], 0);
        return n;
      },
      avanzar(dt, f) {
        yo.resto += dt;
        while (yo.resto >= DT) {
          yo.x = yo.paso(yo.x, f);
          yo.P = sum(mul(mul(Ad, yo.P), AdT), Qd);
          const u = yo.entrada([0, yo.ab], f);
          yo.ab = Math.max(0, yo.ab + (u - yo.ab) * DT / m.tau);
          yo.resto -= DT;
        }
      },
      corregir(pos) {                                    // medida: posición; el error de tiempo pesa según la velocidad
        const r = (a.sigma_t * yo.x[1]) ** 2 + (2 / cuentasMm) ** 2;
        const e = pos - yo.x[0], S = yo.P[0][0] + r;
        const K = yo.P.map(f => f[0] / S);
        yo.x = yo.x.map((v, i) => v + K[i] * e);
        yo.x[1] = Math.max(yo.x[1], 0);
        const IKH = I4.map((f, i) => f.map((v, j) => v - (j === 0 ? K[i] : 0)));
        yo.P = sum(mul(mul(IKH, yo.P), tr(IKH)), K.map(ki => K.map(kj => ki * kj * r)));
      },
      proyectar(fut) {                                   // fut(t): frecuencia supuesta; devuelve {t, v, s} cada 0,05 s
        let x = yo.x.slice(), P = yo.P;
        const out = [];
        const n = Math.round(HORIZONTE_MAX / DT);
        for (let k = 1; k <= n; k++) {
          x = yo.paso(x, fut(k * DT));
          P = sum(mul(mul(Ad, P), AdT), QdP);
          if (k % 5 === 0) out.push({ t: k * DT, v: x[1], s: Math.sqrt(P[1][1] + 4) });
        }
        return out;
      }
    };
    return yo;
  }

  // ------------------------------------------------------------------ estado de la medición (sigue al cambiar de ventana)
  const VIVO = {
    activo: false, app: null, t0: 0, reg: [], eventos: [], modelo: null, pred: null, cono: [], predH: {}, horizonte: 1,
    ult: { enc: null, fo: null, I: null, fc: null }, cambios: { enc: [], fo: [], I: [] },
    sgn: 0, pos: 0, encIni: null, lectura: [], latencias: [], cFc: null, error: '', ramp: [0.1, 0.1], est: 0
  };

  function modeloGuardado() {
    return Object.assign({}, PARTIDA, store.get('cinta_modelo', {}));
  }

  function reiniciar() {
    VIVO.reg = []; VIVO.eventos = []; VIVO.escalaF = 0; VIVO.cono = []; VIVO.predH = {}; VIVO.cambios = { enc: [], fo: [], I: [] }; VIVO.lectura = []; VIVO.latencias = [];
    VIVO.ult = { enc: null, fo: null, I: null, fc: null }; VIVO.sgn = 0; VIVO.pos = 0; VIVO.encIni = null; VIVO.cFc = null;
    VIVO.modelo = modeloGuardado();
    VIVO.pred = Predictor(VIVO.modelo, cuentasMm());
    VIVO.t0 = performance.now();
  }

  function cuentasMm() {
    const c = store.get('lab', {});
    return c.cuentasMm || 16.67;
  }

  async function bucle() {
    while (VIVO.activo) {
      const t1 = performance.now();
      try {
        const r = await VIVO.app.readRegs(128, 19);
        VIVO.error = '';
        tratar(r, t1, performance.now());
      } catch (e) {
        VIVO.error = e.message || String(e);
        await new Promise(res => setTimeout(res, 400));
      }
      await new Promise(res => setTimeout(res, 40));
    }
  }

  function tratar(r, t1, t2) {
    const t = (t2 - VIVO.t0) / 1000;
    const est = r[10] >> 8;
    const fc = r[12] / 100, I = r[14] / 100;
    // 0x1001: el variador real da 0,1 Hz (confirmado en el panel); el gemelo, 0,01 Hz. Se decide con la consigna en régimen.
    const foCrudo = r[13] > 32767 ? r[13] - 65536 : r[13];
    if (!VIVO.escalaF && fc > 5 && r[12] === (VIVO.ult.fcCrudo ?? -1)) {
      const q = foCrudo / r[12];
      if (q > 0.09 && q < 0.11) VIVO.escalaF = 10; else if (q > 0.9 && q < 1.1) VIVO.escalaF = 1;
    }
    VIVO.ult.fcCrudo = r[12];
    const fo = foCrudo * (VIVO.escalaF || 1) / 100;
    const enc = (r[16] * 65536 + r[17]) | 0;
    VIVO.est = est;
    VIVO.ramp = [Math.max(0.1, (r[3] & 255) / 10), Math.max(0.1, (r[4] >> 8) / 10)];
    VIVO.lectura.push(t2 - t1);
    if (VIVO.lectura.length > 200) VIVO.lectura.shift();
    const u = VIVO.ult;
    const dtLect = VIVO.reg.length ? t - VIVO.reg[VIVO.reg.length - 1].t : 0;

    // Cambios de cada registro: la tasa real de refresco
    if (u.enc !== null && enc !== u.enc) VIVO.cambios.enc.push(t);
    if (u.fo !== null && fo !== u.fo) {
      VIVO.cambios.fo.push(t);
      if (VIVO.cFc !== null) { VIVO.latencias.push(t - VIVO.cFc); VIVO.cFc = null; }
    }
    if (u.I !== null && I !== u.I) VIVO.cambios.I.push(t);
    if (u.fc !== null && fc !== u.fc) VIVO.cFc = t;

    // Filtro
    const p = VIVO.pred;
    if (!VIVO.reg.length && fo >= VIVO.modelo.fa) p.x[1] = p.ab = Math.max(0, VIVO.modelo.G * fo - VIVO.modelo.v0);
    p.avanzar(dtLect, fo);
    if (VIVO.encIni === null) VIVO.encIni = enc;
    if (u.enc !== null && enc !== u.enc) {
      if (!VIVO.sgn) VIVO.sgn = enc > u.enc ? 1 : -1;
      VIVO.pos = VIVO.sgn * (enc - VIVO.encIni) / cuentasMm();
      p.corregir(VIVO.pos);
    } else if (fo === 0) {
      p.x[1] = 0;
    }
    u.enc = enc; u.fo = fo; u.I = I; u.fc = fc;

    // Velocidad medida: pendiente de la posición en los últimos 0,6 s
    VIVO.reg.push({ t, est, enc, fc, fo, I, v: null, vhat: p.x[1], d: p.x[2], ab: p.ab, pred: null, s: null, pos: VIVO.pos });
    const reg = VIVO.reg;
    if (reg.length > MAX_REG) reg.splice(0, reg.length - MAX_REG);
    const ev = VIVO.eventos;
    if (!ev.length || ev[ev.length - 1][1] !== VIVO.pos) ev.push([t, VIVO.pos]);
    while (ev.length > 2 && ev[ev.length - 1][0] - ev[1][0] >= 0.6) ev.shift();
    const dtEv = ev[ev.length - 1][0] - ev[0][0];
    if (dtEv > 0.3) reg[reg.length - 1].v = (ev[ev.length - 1][1] - ev[0][1]) / dtEv;

    // Proyección con la consigna actual sostenida y la rampa del variador
    const [ac, de] = VIVO.ramp;
    const fut = s => {
      const sube = Math.abs(fc) > Math.abs(fo);
      const d = 50 * s / (sube ? ac : de);
      return fc > fo ? Math.min(fc, fo + d) : Math.max(fc, fo - d);
    };
    VIVO.cono = p.proyectar(fut);
    const paso = VIVO.cono[Math.round(VIVO.horizonte / 0.05) - 1];
    if (paso) VIVO.predH[Math.round((t + VIVO.horizonte) * 20)] = paso;
    const idx = Math.round(t * 20);
    const hecha = VIVO.predH[idx];
    if (hecha) { reg[reg.length - 1].pred = hecha.v; reg[reg.length - 1].s = hecha.s; delete VIVO.predH[idx]; }
  }

  function mediana(a) {
    if (!a.length) return null;
    const b = a.slice().sort((x, y) => x - y);
    return b[b.length >> 1];
  }

  function intervalos(ts) {
    const d = [];
    for (let i = 1; i < ts.length; i++) d.push((ts[i] - ts[i - 1]) * 1000);
    return d;
  }

  // ------------------------------------------------------------------ guardar la medición (M1, M2)
  function guardarCsv() {
    if (!VIVO.reg.length) { XK.toast('Todavía no hay lecturas', 'warn'); return; }
    const m = VIVO.modelo;
    const lin = [];
    lin.push('# Lecturas de Cinta en vivo: tiempo del PC, sin la exactitud del muestreo del PLC 5');
    lin.push('# fecha: ' + new Date().toLocaleString('es-BO') + '; modo: ' + VIVO.app.mode + '; modelo: ' + m.origen);
    ['enc', 'fo', 'I'].forEach(k => {
      const d = intervalos(VIVO.cambios[k]);
      lin.push('# refresco_' + k + '_ms: mediana=' + (mediana(d) || 0).toFixed(0) + ' cambios=' + VIVO.cambios[k].length);
    });
    lin.push('# escala_f_salida: x' + (VIVO.escalaF || 1));
    lin.push('# lectura_modbus_ms: mediana=' + (mediana(VIVO.lectura) || 0).toFixed(0));
    lin.push('# consigna_a_salida_ms: ' + VIVO.latencias.map(x => (x * 1000).toFixed(0)).join(' '));
    lin.push('t_s,estado,hc0,consigna_Hz,f_salida_Hz,corriente_A,v_medida_mm_s,v_filtro_mm_s,carga_mm_s,modelo_sin_corregir_mm_s,prediccion_mm_s');
    const f = (v, n) => (v === null || v === undefined ? '' : v.toFixed(n));
    VIVO.reg.forEach(r => lin.push([r.t.toFixed(3), r.est, r.enc, r.fc.toFixed(2), r.fo.toFixed(2), r.I.toFixed(2),
      f(r.v, 1), f(r.vhat, 1), f(r.d, 1), f(r.ab, 1), f(r.pred, 1)].join(',')));
    const a = h('a', { href: URL.createObjectURL(new Blob([lin.join('\r\n') + '\r\n'], { type: 'text/csv' })), download: 'cinta_vivo.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ------------------------------------------------------------------ gráfico con ventana de tiempo y cursor
  function graficoTiempo(alto, unidad) {
    const canvas = h('canvas', { class: 'canvas', style: { height: alto + 'px', cursor: 'crosshair' } });
    const tip = h('div', { style: { position: 'absolute', display: 'none', pointerEvents: 'none', background: 'var(--surface)', border: '1px solid var(--border-strong)', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', color: 'var(--text)', whiteSpace: 'nowrap', zIndex: 3 } });
    const el = h('div', { style: { position: 'relative' } }, [canvas, tip]);
    const g = { el, ultimo: null, cursor: null };
    canvas.addEventListener('mousemove', e => { g.cursor = e.offsetX; g.pintar(); });
    canvas.addEventListener('mouseleave', () => { g.cursor = null; tip.style.display = 'none'; g.pintar(); });
    g.dibujar = (series, x0, x1, extras) => { g.ultimo = { series, x0, x1, extras: extras || {} }; g.pintar(); };
    g.pintar = () => {
      if (!g.ultimo) return;
      const { series, x0, x1, extras } = g.ultimo;
      const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, hh = canvas.clientHeight;
      if (!w) return;
      canvas.width = w * dpr; canvas.height = hh * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      const css = getComputedStyle(document.documentElement);
      const col = n => css.getPropertyValue(n).trim();
      let min = Infinity, max = -Infinity;
      const mirar = v => { if (v !== null && isFinite(v)) { if (v < min) min = v; if (v > max) max = v; } };
      series.forEach(s => s.p.forEach(q => { if (q[0] >= x0) { mirar(q[1]); if (s.banda) { mirar(q[1] - s.banda(q)); mirar(q[1] + s.banda(q)); } } }));
      if (extras.linea !== undefined) mirar(extras.linea);
      if (!isFinite(min)) { min = 0; max = 1; }
      if (max - min < 1) { max += 0.5; min -= 0.5; }
      const pad = (max - min) * 0.08; min -= pad; max += pad;
      const padL = 46, padR = 8, padT = 8, padB = 22, gw = w - padL - padR, gh = hh - padT - padB;
      const X = t => padL + gw * (t - x0) / (x1 - x0), Y = v => padT + gh - gh * (v - min) / (max - min);
      ctx.clearRect(0, 0, w, hh);
      ctx.font = '11px Segoe UI, system-ui, sans-serif';
      ctx.lineWidth = 1; ctx.strokeStyle = col('--border'); ctx.fillStyle = col('--muted');
      for (let i = 0; i <= 4; i++) {
        const y = padT + gh - gh * i / 4, v = min + (max - min) * i / 4;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.fillText(v.toFixed(max - min < 5 ? 2 : 0), 4, y + 4);
      }
      const ahora = extras.ahora;
      for (let i = 0; i <= 6; i++) {
        const t = x0 + (x1 - x0) * i / 6, x = X(t);
        const rel = ahora !== undefined ? t - ahora : t;
        ctx.fillText((rel > 0 ? '+' : '') + rel.toFixed(0) + ' s', x - 10, hh - 6);
      }
      ctx.fillText(unidad, padL + 4, padT + 11);
      if (ahora !== undefined) {
        ctx.strokeStyle = col('--border-strong'); ctx.beginPath(); ctx.moveTo(X(ahora), padT); ctx.lineTo(X(ahora), padT + gh); ctx.stroke();
      }
      if (extras.linea !== undefined) {
        ctx.strokeStyle = col('--bad'); ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(padL, Y(extras.linea)); ctx.lineTo(w - padR, Y(extras.linea)); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.save(); ctx.beginPath(); ctx.rect(padL, padT, gw, gh); ctx.clip();
      series.forEach(s => {
        const p = s.p.filter(q => q[0] >= x0 && q[1] !== null);
        if (s.banda && p.length > 1) {
          ctx.globalAlpha = 0.16; ctx.fillStyle = col(s.color); ctx.beginPath();
          p.forEach((q, i) => { const x = X(q[0]), y = Y(q[1] + s.banda(q)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          for (let i = p.length - 1; i >= 0; i--) ctx.lineTo(X(p[i][0]), Y(p[i][1] - s.banda(p[i])));
          ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = col(s.color); ctx.lineWidth = s.ancho || 2; ctx.setLineDash(s.trazos || []);
        ctx.beginPath();
        p.forEach((q, i) => { const x = X(q[0]), y = Y(q[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.stroke(); ctx.setLineDash([]);
      });
      ctx.restore();
      if (g.cursor !== null && g.cursor >= padL && g.cursor <= w - padR) {
        const tc = x0 + (g.cursor - padL) / gw * (x1 - x0);
        ctx.strokeStyle = col('--muted'); ctx.beginPath(); ctx.moveTo(g.cursor, padT); ctx.lineTo(g.cursor, padT + gh); ctx.stroke();
        const filas = [];
        series.forEach(s => {
          let mejor = null, dist = 0.5;
          s.p.forEach(q => { if (q[1] !== null && Math.abs(q[0] - tc) < dist) { dist = Math.abs(q[0] - tc); mejor = q; } });
          if (mejor) filas.push(s.nombre + ': ' + mejor[1].toFixed(max - min < 5 ? 2 : 1) + ' ' + unidad);
        });
        const rel = ahora !== undefined ? tc - ahora : tc;
        tip.textContent = '';
        tip.append(h('div', { text: (rel > 0 ? '+' : '') + rel.toFixed(1) + ' s', style: { color: 'var(--muted)' } }));
        filas.forEach(f => tip.append(h('div', { text: f })));
        tip.style.display = filas.length ? 'block' : 'none';
        tip.style.left = Math.min(g.cursor + 12, w - 190) + 'px';
        tip.style.top = '10px';
      }
    };
    return g;
  }

  function leyenda(items) {
    return h('div', { class: 'lab-ley' }, items.map(([color, texto, trazos]) =>
      h('span', {}, [h('i', { style: { borderTopColor: 'var(' + color + ')', borderTopStyle: trazos ? 'dashed' : 'solid' } }), texto])));
  }

  // ------------------------------------------------------------------ página
  const pagina = {
    id: 'cinta_vivo', title: 'Cinta en vivo', icon: 'lab', group: 'Laboratorio',
    sub: 'Velocidad, predicción y carga estimada de la cinta durante el modo laboratorio.',
    mount(root, app) {
      VIVO.app = app;
      if (!VIVO.modelo) reiniciar();
      const aviso = h('p', { class: 'hint', style: { margin: 0 } });
      const lineaModelo = h('p', { class: 'hint', style: { margin: 0 } });
      const bMedir = h('button', { class: 'btn primary', onclick: alternar });
      const bReiniciar = h('button', { class: 'btn', onclick: () => { reiniciar(); pintar(); } }, [icon('step'), 'Reiniciar']);
      const bCsv = h('button', { class: 'btn', onclick: guardarCsv }, [icon('download'), 'Guardar medición']);
      const iModelo = h('input', { type: 'file', accept: '.json', style: { display: 'none' }, onchange: cargarModelo });
      const bModelo = h('button', { class: 'btn', onclick: () => iModelo.click() }, ['Cargar modelo']);
      const selH = h('select', { class: 'input', style: { width: 'auto' }, onchange: e => { VIVO.horizonte = +e.target.value; VIVO.predH = {}; pintar(); } },
        [1, 2, 3].map(v => h('option', { value: v, text: 'Predicción a ' + v + ' s', selected: v === VIVO.horizonte ? 'selected' : false })));
      const gV = graficoTiempo(280, 'mm/s'), gD = graficoTiempo(140, 'mm/s'), gF = graficoTiempo(110, 'Hz'), gI = graficoTiempo(110, 'A');
      const tabla = h('table', { class: 'tbl' });

      root.append(
        h('div', { class: 'page-head' }, [h('div', { class: 'ph-text' }, [h('h2', { text: this.title }), h('p', { text: this.sub })])]),
        h('div', { class: 'stack', style: { gap: '16px' } }, [
          ui.card('Medición', null, h('div', { class: 'stack', style: { gap: '10px' } }, [
            h('div', { class: 'btn-row' }, [bMedir, selH, bModelo, iModelo, bReiniciar, bCsv]),
            lineaModelo, aviso
          ])),
          ui.card('Velocidad de la banda', null, h('div', {}, [
            leyenda([['--muted', 'Medida (encoder, ventana de 0,6 s)'], ['--warn', 'Modelo sin corregir', true], ['--info', 'Predicción corrigiendo, con banda del 95 %']]),
            gV.el
          ])),
          ui.card('Carga estimada', 'caída de velocidad que produce', h('div', {}, [
            leyenda([['--accent', 'Carga'], ['--bad', 'Límite de par del modelo', true]]), gD.el
          ])),
          h('div', { class: 'grid g-2' }, [
            ui.card('Frecuencia', null, h('div', {}, [leyenda([['--warn', 'Consigna', true], ['--info', 'Salida']]), gF.el])),
            ui.card('Corriente', null, gI.el)
          ]),
          ui.card('Refresco real', 'tiempo del PC entre cambios de cada registro', tabla),
          tarjetaPI()
        ])
      );

      // Kp y Ki del PI de prueba (Control_Cinta_PLC1.awl y Control_Cinta_PLC5.awl): 40148 Kp x 1000, 40149 Ki x 1000,
      // 40150 secuencia. El PLC 1 los manda al PLC 5 cuando cambia la secuencia. Con los programas normales no hacen nada.
      function tarjetaPI() {
        const g = Object.assign({ kp: 3.375, ki: 3.068 }, store.get('cinta_pi', {}));
        const num = (v) => h('input', { class: 'input', type: 'number', min: 0, max: 32, step: 0.001, value: v, style: { width: '110px' } });
        const iKp = num(g.kp), iKi = num(g.ki);
        const msg = h('p', { class: 'hint', style: { margin: 0 } });
        const enviar = async () => {
          const kp = +iKp.value, ki = +iKi.value;
          if (!(kp >= 0 && kp <= 32 && ki >= 0 && ki <= 32)) { txt(msg, 'Kp y Ki van de 0 a 32.'); return; }
          const seq = ((Date.now() / 1000) & 0x7FFF) | 1;
          try {
            await app.writeRegs(147, [Math.round(kp * 1000), Math.round(ki * 1000), seq]);
            store.set('cinta_pi', { kp, ki });
            txt(msg, 'Enviado: Kp ' + kp + ', Ki ' + ki + ' (' + new Date().toLocaleTimeString('es-BO') + ').');
          } catch (e) { txt(msg, 'No se pudo escribir: ' + e.message); }
        };
        const campo = (t, el) => h('div', { class: 'field' }, [h('label', { text: t }), el]);
        return ui.card('PI de la cinta en el PLC 5', 'programa de prueba Control_Cinta', h('div', { class: 'stack', style: { gap: '10px' } }, [
          h('div', { class: 'btn-row' }, [campo('Kp', iKp), campo('Ki', iKi),
            h('button', { class: 'btn', onclick: enviar }, [icon('play'), 'Enviar al PLC 5'])]),
          h('p', { class: 'hint', style: { margin: 0 }, text: '0,01 Hz por cuenta del encoder cada 50 ms (VD600 y VD604). De partida: Kp 3,375 y Ki 3,068. Solo con Control_Cinta_PLC1.awl y Control_Cinta_PLC5.awl cargados.' }),
          msg
        ]));
      }

      function alternar() {
        VIVO.activo = !VIVO.activo;
        if (VIVO.activo) { reiniciar(); bucle(); }
        pintar();
      }

      function cargarModelo(e) {
        const f = e.target.files[0];
        if (!f) return;
        f.text().then(t => {
          const j = JSON.parse(t);
          const m = {};
          ['G', 'v0', 'tau', 'theta', 's_max', 'fa', 'fp', 'I0', 'kI'].forEach(k => { if (typeof j[k] !== 'number') throw new Error('falta ' + k); m[k] = j[k]; });
          m.origen = j.sintetico ? 'identificado con datos sintéticos' : 'identificado, ' + (j.fecha || 'sin fecha');
          store.set('cinta_modelo', m);
          reiniciar();
          pintar();
        }).catch(err => XK.toast('Modelo no válido: ' + err.message, 'bad'));
      }

      function pintar() {
        if (!document.body.contains(root) || app.page !== pagina) return;
        bMedir.textContent = '';
        bMedir.append(icon(VIVO.activo ? 'stop' : 'play'), VIVO.activo ? 'Detener' : 'Medir');
        const m = VIVO.modelo;
        const origen = m.origen === 'partida' ? 'sin identificar, valores de partida' : m.origen;
        txt(lineaModelo, 'Modelo ' + origen + ': G ' + m.G.toFixed(2) + ' mm/s por Hz, τ ' + m.tau.toFixed(3) + ' s, s_max ' + m.s_max.toFixed(0) + ' mm/s.');
        txt(aviso, VIVO.error ? VIVO.error : (VIVO.activo ? 'Estado: ' + (ESTADOS[VIVO.est] || '') + '. Sigue midiendo al cambiar de ventana.' : ''));

        const reg = VIVO.reg;
        const ahora = reg.length ? reg[reg.length - 1].t : 0;
        const x0 = Math.max(0, ahora - VENTANA_S), x1 = Math.max(ahora, x0 + 1) + HORIZONTE_MAX;
        const rec = reg.filter(r => r.t >= x0);
        const paso = Math.max(1, Math.floor(rec.length / 600));
        const mues = rec.filter((_, i) => i % paso === 0);
        const pts = k => mues.map(r => [r.t, r[k]]);
        const pred = mues.filter(r => r.pred !== null).map(r => [r.t, r.pred, r.s]);
        const cono = VIVO.cono.map(c => [ahora + c.t, c.v, c.s]);
        gV.dibujar([
          { nombre: 'Medida', p: pts('v'), color: '--muted', ancho: 1.5 },
          { nombre: 'Sin corregir', p: pts('ab'), color: '--warn', trazos: [5, 4] },
          { nombre: 'Predicción', p: pred, color: '--info', banda: q => 1.96 * q[2] },
          { nombre: 'Proyección', p: cono, color: '--info', banda: q => 1.96 * q[2], ancho: 2 }
        ], x0, x1, { ahora });
        gD.dibujar([{ nombre: 'Carga', p: pts('d'), color: '--accent' }], x0, x1, { ahora, linea: m.s_max - m.v0 });
        gF.dibujar([{ nombre: 'Consigna', p: pts('fc'), color: '--warn', trazos: [5, 4] }, { nombre: 'Salida', p: pts('fo'), color: '--info' }], x0, x1, { ahora });
        gI.dibujar([{ nombre: 'Corriente', p: pts('I'), color: '--bad' }], x0, x1, { ahora });

        const fila = (nombre, reg_, ts) => {
          const d = intervalos(ts);
          const med = mediana(d);
          return h('tr', {}, [h('td', { text: nombre }), h('td', { text: reg_ }),
            h('td', { text: med === null ? 'sin cambios' : med.toFixed(0) + ' ms' }),
            h('td', { text: d.length ? Math.min(...d.slice(-500)).toFixed(0) + ' a ' + Math.max(...d.slice(-500)).toFixed(0) + ' ms' : '—' }),
            h('td', { text: String(ts.length) })]);
        };
        tabla.textContent = '';
        tabla.append(h('tr', {}, ['Señal', 'Registro', 'Mediana', 'Rango', 'Cambios'].map(t => h('th', { text: t, style: { textAlign: 'left' } }))));
        tabla.append(fila('Posición HC0', 'VD1288', VIVO.cambios.enc), fila('Frecuencia de salida', 'VW1282', VIVO.cambios.fo), fila('Corriente', 'VW1284', VIVO.cambios.I));
        const lect = mediana(VIVO.lectura), lat = mediana(VIVO.latencias);
        tabla.append(h('tr', {}, [h('td', { text: 'Lectura Modbus' }), h('td', { text: '40129..40147' }), h('td', { text: lect === null ? '—' : lect.toFixed(0) + ' ms' }), h('td', { text: '—' }), h('td', { text: String(VIVO.lectura.length) })]));
        tabla.append(h('tr', {}, [h('td', { text: 'Consigna a salida' }), h('td', { text: 'VW1280 a VW1282' }), h('td', { text: lat === null ? '—' : (lat * 1000).toFixed(0) + ' ms' }), h('td', { text: '—' }), h('td', { text: String(VIVO.latencias.length) })]));
      }

      pintar();
      const reloj = setInterval(() => {
        if (!document.body.contains(root) || app.page !== pagina) { clearInterval(reloj); return; }
        pintar();
      }, 250);
      return { update() {} };
    }
  };

  XK.pages.push(pagina);
  XK.cintaVivo = VIVO;
})(window.XK);
