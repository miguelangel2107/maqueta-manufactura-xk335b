/* =============================================================================
   SCADA XK-335B - Planta en 2D desde el modelo real
   Dibuja la celda con las imagenes que genera herramientas/generar_planta2d.py a partir
   de modelo/planta.glb (tres cuartos, desde arriba y de frente). Cada mecanismo es una
   capa y se mueve como en el visor 3D: cada cilindro va a su extremo segun la salida de su
   PLC y a su velocidad, el carro segun la posicion viva VD1126 repartida entre las cotas.
   Encima van los sensores, las piezas, la cadena portacables, la baliza y la cinta.
   Cada vista devuelve { el, update(m) }; todas comparten el estado de los mecanismos.
   ============================================================================= */
'use strict';

(function (XK) {
  const { h, s, txt, cls, attr, bit, fmt } = XK;

  // Byte de la imagen donde el PLC 1 copia las E/S de cada estacion (Senales.IMAGE_BYTES)
  const IMAGE_BYTES = {
    1: { IB0: 1200, IB1: 1201, IB2: 1202, QB0: 1203, QB1: 1204 },
    2: { IB0: 1214, IB1: 1216, QB0: 1217, QB1: 1218 },
    3: { IB0: 1222, IB1: 1224, QB0: 1225, IB2: 1226, QB1: 1087 },
    4: { IB0: 1230, IB1: 1232, QB0: 1233, QB1: 1234 },
    5: { IB0: 1238, QB0: 1248 },
    6: { IB0: 1252 }
  };
  function senal(img, src) {
    const m = /^PLC(\d) ([IQ])(\d+)\.(\d)$/.exec(src);
    if (!m) return -1;
    const a = (IMAGE_BYTES[m[1]] || {})[m[2] + 'B' + m[3]];
    return a === undefined ? -1 : (img.vb(a) >> +m[4]) & 1;
  }

  // [control, señal que lo lleva a "activo" ("!" = invertida), reposo, activo, tiempo (s)], como en el visor 3D
  const CILINDROS = [
    ['ALI_Empujador_mm', 'PLC2 Q0.1', 70, 0, 0.5],
    ['ALI_Sujetador_mm', 'PLC2 Q0.0', 30, 0, 0.25],
    ['PRO_Mesa_deslizante_mm', 'PLC4 Q0.2', 0, 91.2, 0.35],
    ['PRO_Prensa_mm', 'PLC4 Q0.3', 30, 0, 0.35],
    ['PRO_Pinza_mm', '!PLC4 Q0.0', 0, 4.2, 0.15],
    ['ENS_Brazo_adelante_atras_mm', 'PLC3 Q0.5', 0, 93, 0.3],
    ['ENS_Brazo_arriba_abajo_mm', 'PLC3 Q0.4', 0, 60.5, 0.3],
    ['ENS_Pinza_mm', 'PLC3 Q0.3', 0, 5, 0.12],
    ['ENS_Mesa_giratoria_grados', 'PLC3 Q0.2', 0, 180, 0.35],
    ['ENS_Cilindro_de_material_2_mm', '!PLC3 Q0.0', 50, 0, 0.2],
    ['ENS_Cilindro_de_material_1_mm', 'PLC3 Q0.1', 50, 0, 0.2],
    ['TRA_Elevacion_mm', 'PLC1 Q0.3', 0, 40, 0.3],
    ['TRA_Giro_del_brazo_grados', 'PLC1 Q0.4', 0, 90, 0.5],
    ['TRA_Brazo_adelante_atras_mm', 'PLC1 Q0.6', 0, 80, 0.3],
    ['TRA_Pinza_grados', 'PLC1 Q1.0', 28, 0, 0.15],
    ['CLA_Empujador_1_mm', 'PLC5 Q0.4', 70, 0, 0.2],
    ['CLA_Empujador_2_mm', 'PLC5 Q0.5', 70, 0, 0.2],
    ['CLA_Empujador_3_mm', 'PLC5 Q0.6', 70, 0, 0.2]
  ];
  const CERRADA = { TRA_Pinza_grados: 'PLC1 I1.1', ENS_Pinza_mm: 'PLC3 I1.3' };
  const SIN_USO = ['PLC1 I2.1', 'PLC1 I2.2', 'PLC1 I2.3'];
  const COTAS = { 2: 1110, 4: 1114, 3: 1118, 5: 1122 };
  const ORDEN = [2, 4, 3, 5];
  const CARRIL_DEL_PASO = { 30: 0, 32: 0, 40: 1, 42: 1, 50: 2, 52: 2 };
  const PLC_EST = { 1: 'T', 2: 'A', 3: 'E', 4: 'P', 5: 'S' };
  const CARRO = 'TRA_Carro_mm';
  const NOMBRES = { ALI: ['Alimentación', 'A', 'alimentacion'], PRO: ['Procesamiento', 'P', 'procesamiento'], ENS: ['Ensamblaje', 'E', 'ensamblaje'], CLA: ['Selección', 'S', 'seleccion'], TRA: ['Transporte', 'T', 'transporte'] };
  const CODIGO = ['unknown', 'metal', 'white', 'black'];
  const NUCLEO_CODIGO = [null, 'metal', 'white'];

  let D = null;              // datos generados
  const valores = {};        // valor de cada control
  const p0 = {};             // valor de cada control en la pose del modelo
  let cil = [];
  const vistas = new Set();
  let corriendo = false;
  let previo = 0;
  let pasoCla = -1, empujado = -1;
  const empuje = [0, 0, 0];
  let faseBanda = 0;

  function iniciarDatos() {
    if (D) return true;
    D = XK.planta2dDatos;
    if (!D) return false;
    const rec = c => {
      if (c.t === 'grupo') {
        if (c.prop) { p0[c.prop] = c.p0; if (valores[c.prop] === undefined) valores[c.prop] = c.p0; }
        (c.hijos || []).forEach(rec);
        (c.variantes || []).forEach(v => v.hijos.forEach(rec));
      }
    };
    for (const n in D.vistas) D.vistas[n].capas.forEach(rec);
    const cal = D.carreras || {};
    cil = CILINDROS.filter(c => valores[c[0]] !== undefined).map(c => {
      const k = cal[c[0]] || {};
      return { prop: c[0], src: c[1].replace('!', ''), inv: c[1][0] === '!', reposo: k.reposo !== undefined ? +k.reposo : c[2], activo: k.activo !== undefined ? +k.activo : c[3], t: c[4] };
    });
    // Sin datos todavía, cada cilindro en reposo (no en la pose del modelo)
    for (const c of cil) if (valores[c.prop] === p0[c.prop]) valores[c.prop] = c.reposo;
    return true;
  }

  function mmCarro(img) {
    const cm = D.cotas_carro || {};
    const pos = img.vd(1126);
    const nudos = ORDEN.filter(k => cm[k] !== undefined).map(k => [img.vd(COTAS[k]), +cm[k]]);
    let ok = nudos.length >= 2;
    for (let i = 1; i < nudos.length; i++) ok = ok && nudos[i][0] > nudos[i - 1][0];
    if (!ok) {
      const a = +(cm[2] || 1124), f = +(cm[5] || 108);
      return a + pos * (f - a) / 107500;
    }
    let i = 1;
    while (i < nudos.length - 1 && pos > nudos[i][0]) i++;
    const na = nudos[i - 1], nb = nudos[i];
    return na[1] + (nb[1] - na[1]) * (pos - na[0]) / (nb[0] - na[0]);
  }

  // ---------------------------------------------------------------- ciclo de los mecanismos
  function arrancar() {
    if (corriendo) return;
    corriendo = true;
    previo = performance.now();
    requestAnimationFrame(cuadro);
  }

  function cuadro(ahora) {
    for (const v of vistas) if (!v.el.isConnected) vistas.delete(v);
    if (!vistas.size) { corriendo = false; return; }
    requestAnimationFrame(cuadro);
    const dt = Math.min(0.1, (ahora - previo) / 1000);
    previo = ahora;
    const app = XK.app;
    const img = app && app.img;
    const vivo = !!(img && app.lastData && Date.now() - app.lastData < 3000);
    const cambiados = new Set();
    if (vivo) {
      const paso = img.vb(1237);
      if (paso !== pasoCla) {
        if (paso < 25) empujado = -1;
        const k = CARRIL_DEL_PASO[paso];
        if (k !== undefined && empujado !== k) { empujado = k; empuje[k] = 0.5; }
        pasoCla = paso;
      }
      for (const c of cil) {
        let on = senal(img, c.src) === 1;
        if (c.inv) on = !on;
        if (CERRADA[c.prop] && senal(img, CERRADA[c.prop]) === 1) on = true;
        const k = /^CLA_Empujador_(\d)/.exec(c.prop);
        if (k && empuje[+k[1] - 1] > 0) on = true;
        const meta = on ? c.activo : c.reposo;
        const v0 = valores[c.prop];
        if (v0 !== meta) {
          const p = Math.abs(c.activo - c.reposo) * dt / Math.max(c.t, 0.01);
          valores[c.prop] = Math.abs(meta - v0) <= p ? meta : v0 + Math.sign(meta - v0) * p;
          cambiados.add(c.prop);
        }
      }
      for (let i = 0; i < 3; i++) empuje[i] = Math.max(0, empuje[i] - dt);
      if (valores[CARRO] !== undefined) {
        const meta = mmCarro(img), v0 = valores[CARRO];
        if (Math.abs(meta - v0) > 0.05) {
          valores[CARRO] = v0 + (meta - v0) * (1 - Math.exp(-dt * 10));
          cambiados.add(CARRO);
        }
      }
      const hz = img.vw(1240) / 100;
      if (hz > 0.3) {
        // la cinta avanza unos 4 mm/s por Hz (encoder: mismo orden que la pieza del gemelo)
        faseBanda += dt * hz * 4.0 * (bit(img.vb(1246), 5) ? -1 : 1);
      }
    }
    for (const v of vistas) v.mover(cambiados);
  }

  // ---------------------------------------------------------------- seguimiento de las piezas
  // Los sensores dicen dónde hay una pieza; el color se arrastra con la pinza de Transporte (como rastreo.gd)
  const seg = { cuna: 'unknown', pinza: 'unknown', pinzaN: null, proc: 'unknown', procN: null, nido: 'unknown', nidoN: null, cinta: 'unknown', cintaN: null, cerrada: false };

  function estacionDelCarro(m) {
    let mejor = null, d = 3500;
    for (const k of ['A', 'P', 'E', 'S']) {
      const e = Math.abs(m.pos - m.cotas[k]);
      if (e < d) { d = e; mejor = k; }
    }
    return mejor;
  }

  function seguir(m) {
    const A = m.A, E = m.E, S = m.S;
    seg.cuna = m.demo && m.demo.cuna ? CODIGO[m.demo.cuna] : (A.data === 1 || bit(A.ib0, 7)) ? 'metal' : 'unknown';
    const negra = E.online && E.step >= 10 && E.data === 5;
    if (E.online && bit(E.ib0, 4) && E.step >= 10) {
      seg.nido = negra ? 'black' : (seg.nido === 'metal' ? 'metal' : 'white');
      if (E.step >= 100 && !negra && !seg.nidoN) seg.nidoN = 'unknown';
    }
    if (m.T.gripClosed !== seg.cerrada) {
      const est = estacionDelCarro(m);
      if (m.T.gripClosed) {
        if (est === 'A') { seg.pinza = seg.cuna; seg.pinzaN = null; }
        else if (est === 'P') { seg.pinza = seg.proc; seg.pinzaN = seg.procN; }
        else if (est === 'E') { seg.pinza = seg.nido; seg.pinzaN = seg.nidoN; seg.nidoN = null; }
      } else {
        if (est === 'P') { seg.proc = seg.pinza; seg.procN = seg.pinzaN; }
        else if (est === 'E') { seg.nido = seg.pinza; seg.nidoN = seg.pinzaN; }
        else if (est === 'S') { seg.cinta = seg.pinza; seg.cintaN = seg.pinzaN; }
      }
      seg.cerrada = m.T.gripClosed;
    }
    if (m.demo && m.demo.grip) seg.pinza = CODIGO[m.demo.grip];
    if (m.pieceType === 5) seg.pinza = m.T.gripClosed ? 'black' : seg.pinza;
    if (S.online && S.step >= 15 && S.pType) {
      const tipo = S.pType;
      seg.cinta = tipo === 5 ? 'black' : (tipo === 1 || tipo === 4) ? 'metal' : 'white';
      seg.cintaN = tipo === 5 ? null : (tipo === 1 || tipo === 3) ? 'metal' : 'white';
    }
  }

  // ---------------------------------------------------------------- vista
  function crearVista(nombre, opts) {
    opts = opts || {};
    const V = D.vistas[nombre];
    const E = V.ejes;
    const proy = (x, y, z) => [(x * E.x[0] + y * E.y[0] + z * E.z[0]) * 1000 + E.o[0], (x * E.x[1] + y * E.y[1] + z * E.z[1]) * 1000 + E.o[1]];
    const proyV = a => proy(a[0], a[1], a[2]);
    const [W, H] = V.tam;
    const uid = 'p2d' + (++crearVista.n);
    const caja = opts.caja || [0, 0, W, H];
    const svg = s('svg', { viewBox: caja.join(' '), class: 'p2d-svg', role: 'img', preserveAspectRatio: 'xMidYMid meet' });
    const overlay = h('div', { class: 'p2d-capa' });
    const el = h('div', { class: 'p2d-marco', style: { aspectRatio: caja[2] + ' / ' + caja[3] } }, [svg, overlay]);
    const pct = (x, y) => [((x - caja[0]) / caja[2] * 100).toFixed(2) + '%', ((y - caja[1]) / caja[3] * 100).toFixed(2) + '%'];

    const defs = s('defs');
    const lg = s('linearGradient', { id: uid + 'c', x1: '0', x2: '1', y1: '0', y2: '0' });
    [['0', '.42'], ['.22', '.08'], ['.45', '0'], ['.75', '.14'], ['1', '.5']].forEach(([o, a]) => lg.appendChild(s('stop', { offset: o, 'stop-color': '#000', 'stop-opacity': a })));
    defs.appendChild(lg);
    const clipB = s('clipPath', { id: uid + 'b' });
    defs.appendChild(clipB);
    svg.appendChild(defs);

    // ---- mesa (y la auxiliar del Brazo), con el color del tema
    const pg = pts => pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
    for (const M of [D.mundo.mesa_brazo, D.mundo.mesa]) {
      if (!M) continue;
      const yTop = M.y[1], yBaj = M.y[0];
      svg.appendChild(s('polygon', { class: 'p2d-mesa', points: pg([proy(M.x[0], yTop, M.z[0]), proy(M.x[1], yTop, M.z[0]), proy(M.x[1], yTop, M.z[1]), proy(M.x[0], yTop, M.z[1])]) }));
      for (let z = M.z[0] + M.paso_z; z < M.z[1] - 0.01; z += M.paso_z) {
        const a = proy(M.x[0], yTop, z), b = proy(M.x[1], yTop, z);
        if (Math.abs(E.z[1]) > 0.05) svg.appendChild(s('line', { class: 'p2d-mesa-l', x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
      }
      if (E.k < 0.99) svg.appendChild(s('polygon', { class: 'p2d-mesa-f', points: pg([proy(M.x[0], yTop, M.z[1]), proy(M.x[1], yTop, M.z[1]), proy(M.x[1], yBaj, M.z[1]), proy(M.x[0], yBaj, M.z[1])]) }));
    }

    // ---- capas
    const grupos = [];       // grupos con movimiento
    const porNodo = {};
    const anclas = {};
    const armar = (padre, c) => {
      if (c.t === 'img') {
        padre.appendChild(s('image', { href: c.url, x: c.x, y: c.y, width: c.w, height: c.h, preserveAspectRatio: 'none' }));
      } else if (c.t === 'ancla') {
        const g = s('g', { transform: 'translate(' + c.x + ',' + c.y + ')' });
        padre.appendChild(g);
        (anclas[c.id] = anclas[c.id] || []).push(g);
      } else if (c.t === 'grupo') {
        const g = s('g');
        padre.appendChild(g);
        if (c.nodo) porNodo[c.nodo] = g;
        if (c.variantes) {
          const vs = c.variantes.map(v => {
            const gv = s('g');
            g.appendChild(gv);
            v.hijos.forEach(x => armar(gv, x));
            return { ang: v.ang, g: gv };
          });
          grupos.push({ prop: c.prop, vs, activa: null });
        } else {
          (c.hijos || []).forEach(x => armar(g, x));
          if (c.prop && c.mov && (c.mov.tipo === 'lin' ? (c.mov.dx || c.mov.dy) : c.mov.visible)) grupos.push({ prop: c.prop, g, mov: c.mov, p0: c.p0, ult: null });
        }
      }
    };
    const raiz = s('g');
    svg.appendChild(raiz);
    V.capas.forEach(c => armar(raiz, c));

    // ---- sensores
    const leds = [];
    const capaLed = s('g', { class: 'p2d-leds' });
    svg.appendChild(capaLed);
    for (const se of V.sensores) {
      if (SIN_USO.includes(se.src)) continue;
      const g = (se.en && porNodo[se.en]) || capaLed;
      const c = s('circle', { cx: se.p[0], cy: se.p[1], r: opts.rotulos ? 5 : 6, class: 'p2d-led' });
      const m = /^PLC(\d) (I[\d.]+)$/.exec(se.src);
      let nombreS = '';
      if (m && XK.model.IO[PLC_EST[m[1]]]) { const f = XK.model.IO[PLC_EST[m[1]]].in.find(x => x[0] === m[2]); if (f) nombreS = f[1]; }
      c.appendChild(s('title', { text: se.src + (nombreS ? ' · ' + nombreS : '') }));
      g.appendChild(c);
      leds.push({ src: se.src, c, on: null });
      if (opts.rotulos && m) capaLed.appendChild(s('text', { x: se.p[0] + 7, y: se.p[1] + 3, class: 'p2d-rot', text: m[2] }));
    }

    // ---- piezas
    const P = D.piezas || {};
    const rBase = (P.base_od || 0.0306) * 500, altoBase = (P.base_alto || 0.038) * 1000;
    const rNuc = (P.nucleo_d || 0.021) * 500, altoNuc = (P.nucleo_alto || 0.022) * 1000;
    const k = E.k, c = Math.hypot(E.y[0], E.y[1]);
    const cuerpo = (r, alto) => {
      const hh = alto * c, ry = r * k;
      return 'M' + (-r) + ' 0 A' + r + ' ' + ry + ' 0 0 0 ' + r + ' 0 L' + r + ' ' + (-hh) + ' A' + r + ' ' + ry + ' 0 0 0 ' + (-r) + ' ' + (-hh) + ' Z';
    };
    function pieza(esNucleo) {
      const r = esNucleo ? rNuc : rBase, alto = esNucleo ? altoNuc : altoBase;
      const g = s('g', { class: 'p2d-pieza' });
      const hh = alto * c;
      const lado = c > 0.01 ? s('path', { d: cuerpo(r, alto) }) : null;
      const sombra = c > 0.01 ? s('path', { d: cuerpo(r, alto), fill: 'url(#' + uid + 'c)', stroke: 'none' }) : null;
      const tapa = k > 0.01 ? s('ellipse', { cx: 0, cy: -hh, rx: r, ry: r * k }) : null;
      const hueco = !esNucleo && k > 0.01 ? s('ellipse', { cx: 0, cy: -hh, rx: r * 0.72, ry: r * 0.72 * k, class: 'p2d-hueco' }) : null;
      const nuc = !esNucleo && k > 0.01 ? s('ellipse', { cx: 0, cy: -hh - 1, rx: rNuc * 0.9, ry: rNuc * 0.9 * k }) : null;
      [lado, sombra, tapa, hueco, nuc].forEach(x => { if (x) g.appendChild(x); });
      g.style.display = 'none';
      return {
        g,
        poner(tipo, nucleo) {
          g.style.display = '';
          const cl = 'sv-' + (tipo || 'unknown');
          if (g.dataset.t !== cl) {
            g.dataset.t = cl;
            if (lado) attr(lado, 'class', cl);
            if (tapa) attr(tapa, 'class', cl);
            if (esNucleo && tapa) attr(tapa, 'class', cl === 'sv-unknown' ? 'sv-core' : cl);
            if (esNucleo && lado) attr(lado, 'class', cl === 'sv-unknown' ? 'sv-core' : cl);
          }
          if (nuc) { nuc.style.display = nucleo ? '' : 'none'; if (nucleo) attr(nuc, 'class', nucleo === 'unknown' ? 'sv-core' : 'sv-' + nucleo); }
        },
        ocultar() { g.style.display = 'none'; }
      };
    }
    const en = (id, esNucleo) => { const lista = (anclas[id] || []).map(g => { const p = pieza(esNucleo); g.appendChild(p.g); return p; }); return { poner: (t, n) => lista.forEach(p => p.poner(t, n)), ocultar: () => lista.forEach(p => p.ocultar()) }; };
    const pila = (id, n, esNucleo) => {
      const paso = (esNucleo ? altoNuc : altoBase);
      const lista = [];
      for (const g of anclas[id] || []) {
        for (let i = 0; i < n; i++) {
          const p = pieza(esNucleo);
          p.g.setAttribute('transform', 'translate(' + (E.y[0] * paso * i) + ',' + (E.y[1] * paso * i) + ')');
          g.appendChild(p.g);
          lista.push(p);
        }
      }
      return lista;
    };
    const silo = pila('PT_ALI_Silo', 8, false);
    const siloN = pila('PT_ENS_Silo', 10, true);
    const cuna = en('PT_ALI_Cuna');
    const asiento = en('PT_PRO_Asiento');
    const nido = en('PT_ENS_Nido');
    const platoA = en('PT_ENS_Plato_A', true);
    const platoB = en('PT_ENS_Plato_B', true);
    const pinzaE = en('PT_ENS_Pinza', true);
    const pinzaT = en('PT_TRA_Pinza');

    // ---- cinta: rayas que avanzan y la pieza que va en ella
    const [bMn, bMx] = D.mundo.banda;
    const yB = bMx[1];
    const puntos = D.mundo.puntos;
    const cintaG = s('g');
    const entradaAncla = anclas.PT_CLA_Entrada && anclas.PT_CLA_Entrada[0];
    let rayas = null;
    if (entradaAncla && Math.abs(E.z[1]) > 0.05) {
      clipB.appendChild(s('polygon', { points: pg([proy(bMn[0], yB, bMn[2]), proy(bMx[0], yB, bMn[2]), proy(bMx[0], yB, bMx[2]), proy(bMn[0], yB, bMx[2])]) }));
      const gc = s('g', { 'clip-path': 'url(#' + uid + 'b)' });
      rayas = s('g', { class: 'p2d-rayas' });
      for (let z = bMn[2] - 0.04; z < bMx[2] + 0.04; z += 0.02) {
        const a = proy(bMn[0], yB, z), b = proy(bMx[0], yB, z);
        rayas.appendChild(s('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
      }
      gc.appendChild(rayas);
      entradaAncla.parentNode.insertBefore(gc, entradaAncla);
    }
    if (entradaAncla) entradaAncla.parentNode.insertBefore(cintaG, entradaAncla);
    const piezaCinta = pieza(false);
    const gPC = s('g', { class: 'p2d-mueve' });
    gPC.appendChild(piezaCinta.g);
    cintaG.appendChild(gPC);
    const pe = puntos.PT_CLA_Entrada, pf = puntos.PT_CLA_Fin;
    const zInsp = pe[2] + (pf[2] - pe[2]) * 2080 / 7769;

    // ---- rótulos de los carriles
    const rotCarril = [1, 2, 3].map(i => {
      const p = puntos['PT_CLA_Carril_' + i];
      const q = proy(p[0], p[1], p[2]);
      const t = s('text', { x: q[0] - 14, y: q[1] + 8, class: 'p2d-t', 'text-anchor': 'middle', text: '' });
      svg.appendChild(t);
      return t;
    });

    // ---- cadena portacables
    const cadena = D.cadena || {};
    let cadA = null, cadB = null, ultimoX = NaN;
    const anchoCad = Math.max(26, 30 * c + 76 * Math.hypot(E.z[0], E.z[1]) * 0.75);
    const zCad = 0.423;
    if (anclas.cadena && cadena.radio) {
      const g0 = anclas.cadena[0];
      cadA = s('path', { class: 'p2d-cad', 'stroke-width': anchoCad });
      cadB = s('path', { class: 'p2d-cad2', 'stroke-width': anchoCad * 0.42 });
      g0.append(cadA, cadB);
    }
    const ptCad = puntos.PT_TRA_Cadena;
    const moverCadena = () => {
      if (!cadA) return;
      const xm = ptCad[0] + (valores[CARRO] - p0[CARRO]) * 0.001;
      if (Math.abs(xm - ultimoX) < 2e-4) return;
      ultimoX = xm;
      const r = +cadena.radio, x0 = +cadena.x0, y0 = +cadena.z_bajo, st = +cadena.s_terminal;
      const xb = (st - Math.PI * r + x0 + xm) / 2;
      const ps = [proy(x0, y0, zCad), proy(xb, y0, zCad)];
      for (let i = 1; i <= 8; i++) { const a = Math.PI * i / 8; ps.push(proy(xb + r * Math.sin(a), y0 + r - r * Math.cos(a), zCad)); }
      ps.push(proy(xm, y0 + 2 * r, zCad));
      const d = 'M' + ps.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
      attr(cadA, 'd', d); attr(cadB, 'd', d);
    };

    // ---- baliza
    const lamparas = [];
    if (anclas.baliza) {
      const [lm, lx] = D.mundo.baliza;
      const cx = (lm[0] + lx[0]) / 2, cz = (lm[2] + lx[2]) / 2;
      const hM = 0.05, r = 32;
      const g0 = anclas.baliza[0];
      ['g', 'y', 'r'].forEach((col, i) => {
        const y = lx[1] - 0.007 - hM * (3 - i);
        const q = proy(cx, y, cz);
        const g = s('g', { transform: 'translate(' + q[0] + ',' + q[1] + ')' });
        const alto = 47;
        if (c > 0.01) {
          const l = s('path', { d: cuerpo(r, alto), class: 'sv-lamp-off' });
          g.append(l, s('path', { d: cuerpo(r, alto), fill: 'url(#' + uid + 'c)', stroke: 'none', 'pointer-events': 'none' }));
          lamparas.push({ col, el: l });
        }
        if (k > 0.01) {
          const t = s('ellipse', { cx: 0, cy: -alto * c, rx: r, ry: r * k, class: 'sv-lamp-off' });
          g.appendChild(t);
          lamparas.push({ col, el: t });
        }
        g0.appendChild(g);
      });
    }

    // ---- rótulos de las unidades (en HTML: se leen igual a cualquier tamaño)
    const etiquetas = {};
    if (!opts.sinEtiquetas) {
      for (const u in NOMBRES) {
        const bb = V.unidades[u];
        if (!bb) continue;
        const [nom, id, page] = NOMBRES[u];
        const dot = h('i', { class: 'p2d-dot' });
        const paso = h('small');
        const et = h('button', { class: 'p2d-et', type: 'button', title: 'Abrir ' + nom, onclick: () => opts.onOpen && opts.onOpen(id) }, [h('span', {}, [dot, nom]), paso]);
        let cx = u === 'TRA' ? bb[2] - 120 : (bb[0] + bb[2]) / 2, cy = bb[1];
        if (u === 'CLA') {
          if (nombre === 'tres4') { const q = proy(-0.98, 1.06, 0.36); cx = q[0]; cy = q[1]; }
          else if (nombre === 'arriba') cx = bb[0] + 110;
          else { cx = bb[0] + 300; cy = bb[1] - 12; }
        }
        const [l, t] = pct(cx, Math.max(cy, caja[1] + 2));
        et.style.left = l; et.style.top = t;
        if (cy - caja[1] < caja[3] * 0.11) et.classList.add('abajo');
        overlay.appendChild(et);
        etiquetas[id] = { dot, paso, el: et };
      }
      // Brazo: sobre su mesa auxiliar (o, sin ella, al final de la cinta)
      const bbS = V.unidades.CLA || [0, 0, 0, 0];
      const q = D.mundo.mesa_brazo ? proy(-1.30, 1.22, 0.12) : nombre === 'tres4' ? proy(-0.70, 1.05, 0.02) : nombre === 'arriba' ? [proy(pf[0], pf[1], pf[2])[0] + 40, bbS[1] + 40] : [bbS[0] + 150, bbS[1] + 40];
      const dot = h('i', { class: 'p2d-dot' });
      const paso = h('small');
      const et = h('button', { class: 'p2d-et', type: 'button', title: 'Abrir Brazo 4-DOF', onclick: () => opts.onOpen && opts.onOpen('R') }, [h('span', {}, [dot, 'Brazo']), paso]);
      const [l, t] = pct(q[0], q[1] - 40);
      et.style.left = l; et.style.top = t;
      overlay.appendChild(et);
      etiquetas.R = { dot, paso, el: et };
    }
    // Posición del carro
    const etCarro = opts.sinEtiquetas ? null : h('div', { class: 'p2d-carro' });
    if (etCarro) overlay.appendChild(etCarro);
    const ptCarro = puntos.PT_TRA_Cadena;

    // Cotas sobre el riel
    const zRiel = 0.72, yRiel = 0.735;
    const marcas = {};
    const cm = D.cotas_carro || {};
    for (const [n, kk] of [[2, 'A'], [4, 'P'], [3, 'E'], [5, 'S']]) {
      if (cm[n] === undefined || valores[CARRO] === undefined) continue;
      const xm = puntoCarro(cm[n]);
      const q = proy(xm, yRiel, zRiel);
      const lin = s('line', { x1: q[0], y1: q[1] - 8, x2: q[0], y2: q[1] + 6, class: 'p2d-tick' });
      const t = s('text', { x: q[0], y: q[1] + 26, class: 'p2d-t2', 'text-anchor': 'middle', text: '' });
      svg.append(lin, t);
      marcas[kk] = t;
    }
    function puntoCarro(mm) { return D.mundo.puntos.PT_TRA_Cadena[0] + (mm - p0[CARRO]) * 0.001 - (D.mundo.puntos.PT_TRA_Cadena[0] - 0.257); }

    function seguirCarro() {
      const xm = ptCarro[0] + (valores[CARRO] - p0[CARRO]) * 0.001 - 0.149;
      const q = proy(xm, 0.86, 0.42);
      const cw = opts.seguir[0], ch = opts.seguir[1];
      const x = Math.min(Math.max(q[0] - cw / 2, 0), W - cw), y = Math.min(Math.max(q[1] - ch * 0.62, 0), H - ch);
      svg.setAttribute('viewBox', x.toFixed(1) + ' ' + y.toFixed(1) + ' ' + cw + ' ' + ch);
    }

    function mover(cambiados) {
      if (opts.seguir && (cambiados === null || cambiados.has(CARRO))) seguirCarro();
      for (const g of grupos) {
        if (g.vs) {
          const v = valores[g.prop];
          let mejor = g.vs[0];
          for (const x of g.vs) if (Math.abs(x.ang - v) < Math.abs(mejor.ang - v)) mejor = x;
          if (g.activa !== mejor) {
            for (const x of g.vs) x.g.style.display = x === mejor ? '' : 'none';
            g.activa = mejor;
          }
          continue;
        }
        const v = valores[g.prop];
        if (g.ult === v) continue;
        g.ult = v;
        const d = v - g.p0;
        if (g.mov.tipo === 'lin') g.g.setAttribute('transform', 'translate(' + (g.mov.dx * d).toFixed(2) + ',' + (g.mov.dy * d).toFixed(2) + ')');
        else g.g.setAttribute('transform', 'rotate(' + (g.mov.grados * d).toFixed(2) + ' ' + g.mov.cx + ' ' + g.mov.cy + ')');
      }
      moverCadena();
      if (etCarro && (cambiados === null || cambiados.has(CARRO))) {
        const xm = ptCarro[0] + (valores[CARRO] - p0[CARRO]) * 0.001;
        const q = proy(xm - 0.149, 0.735, 0.76);
        const [l, t] = pct(q[0], q[1]);
        etCarro.style.left = l; etCarro.style.top = t;
      }
      if (rayas) rayas.setAttribute('transform', 'translate(' + (E.z[0] * -(faseBanda % 20)).toFixed(2) + ',' + (E.z[1] * -(faseBanda % 20)).toFixed(2) + ')');
    }

    function update(m) {
      const img = m.img;
      seguir(m);
      for (const l of leds) {
        const v = senal(img, l.src);
        if (v !== l.on) { l.on = v; attr(l.c, 'class', 'p2d-led' + (v === 1 ? ' on' : '')); }
      }
      // ---- piezas
      const A = m.A, Pr = m.P, En = m.E, Se = m.S;
      if (m.demo) silo.forEach((p, i) => { const q = m.demo.slots[i]; if (A.online && q) p.poner(CODIGO[q]); else p.ocultar(); });
      else {
        const n = !A.online ? 0 : bit(A.ib0, 5) ? 6 : bit(A.ib0, 6) ? 2 : 0;
        silo.forEach((p, i) => { if (i < n) p.poner(i === 0 && bit(A.ib0, 7) ? 'metal' : 'unknown'); else p.ocultar(); });
      }
      if (A.online && bit(A.ib0, 4)) cuna.poner(seg.cuna); else cuna.ocultar();
      if (Pr.online && bit(Pr.ib0, 0)) asiento.poner(seg.proc, seg.procN); else asiento.ocultar();
      const presente = En.online && (bit(En.ib0, 4) || (En.step >= 10 && En.data === 5));
      if (presente) nido.poner(En.data === 5 && En.step >= 10 ? 'black' : seg.nido, En.step >= 100 ? (seg.nidoN || 'unknown') : null); else nido.ocultar();
      const dm = m.demo;
      if (En.online && bit(En.ib0, 2)) platoA.poner(dm && dm.nestSilo ? NUCLEO_CODIGO[dm.nestSilo] : 'unknown'); else platoA.ocultar();
      if (En.online && bit(En.ib0, 3)) platoB.poner(dm && dm.nestGrip ? NUCLEO_CODIGO[dm.nestGrip] : 'unknown'); else platoB.ocultar();
      if (En.online && bit(En.qb0, 3) && En.step >= 60 && En.step <= 95) pinzaE.poner(dm && dm.eGrip ? NUCLEO_CODIGO[dm.eGrip] : 'unknown'); else pinzaE.ocultar();
      if (dm) siloN.forEach((p, i) => { if (En.online && i < dm.cores) p.poner((dm.coreMetal >> i) & 1 ? 'metal' : 'white'); else p.ocultar(); });
      else {
        const n = !En.online ? 0 : bit(En.ib0, 1) ? 6 : bit(En.ib0, 0) ? 1 : 0;
        siloN.forEach((p, i) => { if (i < n) p.poner('unknown'); else p.ocultar(); });
      }
      if (m.T.gripClosed) pinzaT.poner(seg.pinza, seg.pinzaN); else pinzaT.ocultar();
      // pieza en la cinta, según el paso del PLC 5
      let qz = null, qx = pe[0];
      const carril = Se.lane >= 1 && Se.lane <= 3 ? Se.lane : 0;
      if (Se.online) {
        if (Se.step === 0 && bit(Se.ib0, 3)) qz = pe[2];
        else if (Se.step === 10 || Se.step === 15) qz = zInsp;
        else if ((Se.step === 20 || Se.step === 25) && carril) qz = puntos['PT_CLA_Desv_' + carril][2] + 0.03;
        else if ((Se.step === 20 || Se.step === 25)) qz = pf[2] + 0.05;
        else if (CARRIL_DEL_PASO[Se.step] !== undefined) { const c1 = CARRIL_DEL_PASO[Se.step] + 1; qz = puntos['PT_CLA_Carril_' + c1][2]; qx = puntos['PT_CLA_Carril_' + c1][0] + 0.03; }
        else if (Se.step === 60) qz = pf[2];
      }
      if (qz === null) piezaCinta.ocultar();
      else {
        piezaCinta.poner(seg.cinta, seg.cintaN);
        const q = proy(qx, pe[1], qz);
        const v = 'translate(' + q[0].toFixed(1) + 'px,' + q[1].toFixed(1) + 'px)';
        if (gPC.style.transform !== v) gPC.style.transform = v;
      }
      rotCarril.forEach((t, i) => txt(t, XK.fmt([m.count.c1, m.count.c2, m.count.c3][i])));
      // ---- baliza
      const b = m.beacon;
      for (const l of lamparas) {
        const on = l.col === 'r' ? bit(b, 3) || bit(b, 4) : l.col === 'y' ? bit(b, 1) || bit(b, 2) : bit(b, 0);
        const titila = (l.col === 'r' && bit(b, 4)) || (l.col === 'y' && bit(b, 2));
        attr(l.el, 'class', on ? 'sv-lamp-' + l.col + ' p2d-luz' + (titila ? ' sv-blink' : '') : 'sv-lamp-off');
      }
      // ---- rótulos
      const clase = { ok: 'ok', run: 'ok', warn: 'warn', bad: 'bad', idle: 'idle' };
      for (const id in etiquetas) {
        const st = m.st[id], e = etiquetas[id];
        if (!st) continue;
        attr(e.dot, 'class', 'p2d-dot ' + (clase[st.kind] || '') + (st.blink ? ' sv-blink' : ''));
        txt(e.paso, id === 'R' ? st.label + ' · ' + fmt(m.count.robot) + ' piezas' : (st.step || st.label));
      }
      if (etCarro) txt(etCarro, fmt(m.pos) + ' p' + (m.T.homed ? '' : ' · sin referencia'));
      for (const kk in marcas) txt(marcas[kk], kk + ' ' + fmt(m.cotas[kk]));
    }

    const api = { el, update, mover };
    mover(null);
    vistas.add(api);
    arrancar();
    return api;
  }
  crearVista.n = 0;

  // Vista general con selector
  function plantaReal(onOpen) {
    if (!iniciarDatos()) return null;
    const lista = [['tres4', 'Tres cuartos'], ['arriba', 'Desde arriba'], ['frente', 'De frente']];
    let actual = XK.store.get('vista2d', 'tres4');
    if (!D.vistas[actual]) actual = 'tres4';
    const lugar = h('div', { class: 'p2d-lugar' });
    let vista = null, ultimo = null;
    const botones = lista.map(([id, t]) => h('button', { type: 'button', text: t, onclick: () => cambiar(id) }));
    const barra = h('div', { class: 'seg p2d-sel' }, botones);
    function cambiar(id) {
      actual = id;
      XK.store.set('vista2d', id);
      lista.forEach(([k], i) => cls(botones[i], 'on', k === id));
      lugar.textContent = '';
      vista = crearVista(id, { onOpen });
      lugar.appendChild(vista.el);
      if (ultimo) vista.update(ultimo);
    }
    cambiar(actual);
    return { el: lugar, barra, update(m) { ultimo = m; vista.update(m); } };
  }

  // Una unidad, recortada, con los sensores rotulados
  function unidadReal(unidad, nombreVista, margen) {
    if (!iniciarDatos()) return null;
    const V = D.vistas[nombreVista];
    const bb = V.unidades[unidad];
    if (!bb) return null;
    const mg = margen || [50, 40, 50, 40];
    const caja = [Math.max(bb[0] - mg[0], 0), Math.max(bb[1] - mg[1], 0)];
    caja.push(Math.min(bb[2] + mg[2], V.tam[0]) - caja[0], Math.min(bb[3] + mg[3], V.tam[1]) - caja[1]);
    return crearVista(nombreVista, { caja, rotulos: true, sinEtiquetas: true });
  }

  // Ventana de una unidad: el recorte con selector de vista, los sensores rotulados y un renglón de estado
  function panelUnidad(unidad, defecto, textos, margen) {
    if (!iniciarDatos()) return null;
    const lista = [['tres4', 'Tres cuartos'], ['arriba', 'Desde arriba'], ['frente', 'De frente']];
    const clave = 'vista2d_' + unidad;
    let actual = XK.store.get(clave, defecto || 'tres4');
    if (!D.vistas[actual]) actual = 'tres4';
    const lugar = h('div', { class: 'p2d-lugar p2d-recorte' });
    const ley = h('div', { class: 'p2d-ley' });
    let vista = null, ultimo = null;
    const botones = lista.map(([id, t]) => h('button', { type: 'button', text: t, onclick: () => cambiar(id) }));
    const barra = h('div', { class: 'p2d-barra' }, [h('div', { class: 'seg p2d-sel' }, botones)]);
    function cambiar(id) {
      actual = id;
      XK.store.set(clave, id);
      lista.forEach(([k], i) => cls(botones[i], 'on', k === id));
      lugar.textContent = '';
      vista = unidadReal(unidad, id, margen);
      lugar.appendChild(vista.el);
      if (ultimo) vista.update(ultimo);
    }
    cambiar(actual);
    const el = h('div', { class: 'p2d-panel' }, [barra, lugar, ley]);
    return {
      el,
      update(m) {
        ultimo = m;
        vista.update(m);
        if (textos) {
          const t = textos(m).filter(Boolean);
          if (ley.dataset.t !== t.join('|')) {
            ley.dataset.t = t.join('|');
            ley.textContent = '';
            t.forEach(x => ley.appendChild(h('span', { text: x })));
          }
        }
      }
    };
  }

  // El manipulador de cerca: la vista sigue al carro
  function manipuladorReal() {
    if (!iniciarDatos()) return null;
    return crearVista('tres4', { caja: [0, 0, 560, 420], seguir: [560, 420], rotulos: true, sinEtiquetas: true });
  }

  XK.planta2d = { plantaReal, unidadReal, panelUnidad, manipuladorReal, crearVista, iniciarDatos };
})(window.XK);
