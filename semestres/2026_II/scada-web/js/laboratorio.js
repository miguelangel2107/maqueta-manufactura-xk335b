/* =============================================================================
   SCADA XK-335B - Laboratorio de la cinta de Selección (ETN-902 / ETN-1034)
   Ensayos en lazo abierto del motor de la cinta (variador Powtran + reductor 10:1) para identificar su
   modelo. El PLC 5 muestrea cada Ts por interrupción (encoder, consigna, frecuencia de salida y corriente)
   y guarda hasta 550 muestras; el PLC 1 las copia a su memoria y este SCADA las lee por el cable Modbus.
   Registros (40001 = VW1000 del PLC 1):
     128 orden (1 entrar, 2 salir, 4 iniciar, 5 parar, 6 marcha de prueba, 7 parar marcha; el PLC contesta
         0 aceptada o 3 no ahora)   129 estado (bit 0 laboratorio, 1 PLC 5 en laboratorio, 2 PLC 5 en red,
         3 muestras completas)   131..137 parámetros   138..145 estado del PLC 5   146 muestras copiadas
     2000 + 4k .. 2003 + 4k  muestra k: cuentas del encoder, consigna, f salida (0,01 Hz), corriente (0,01 A)
   ============================================================================= */
'use strict';

(function (XK) {
  const { h, txt, cls, bit, icon, ui, store } = XK;

  const ORD = { ENTRAR: 1, SALIR: 2, INICIAR: 4, PARAR: 5, MARCHA: 6, PARAR_MARCHA: 7 };
  const ESTADOS = ['Fuera del laboratorio', 'En reposo', 'Configurando el variador', 'Esperando a f0', 'Registrando',
    'Ensayo terminado', 'Ensayo cortado', 'Marcha de prueba'];
  const MAX_MUESTRAS = 550;

  // Datos del último ensayo: quedan al cambiar de ventana
  const LAB = {
    id: -1,              // número de ensayo del PLC 5
    ts: 10,              // ms
    muestras: [],        // [cuentas, consigna, salida, corriente] (crudos)
    params: null,        // parámetros escritos al iniciar
    fecha: null,
    idAnterior: -1,      // número del ensayo anterior al pedido (para reconocer el nuevo)
    leyendo: false
  };

  const defaults = { f0: 25, f1: 35, tipo: 'vuelta', ts: 10, espera: 2, pre: 1, esc: 2, total: 5, acel: 0.1, decel: 0.1,
    cuentasMm: 16.67, diametro: 0, reductor: 10 };

  function cfg() { return Object.assign({}, defaults, store.get('lab', {})); }
  function guardar(c) { store.set('lab', Object.assign(cfg(), c)); }

  const s16 = v => (v & 0x8000 ? v - 0x10000 : v);
  const hz = v => (v / 100).toFixed(2);

  function fPedida(k, p) {
    if (!p) return null;
    const fin = p.nEsc > 0 ? p.nPre + p.nEsc : Infinity;
    return k >= p.nPre && k < fin ? p.f1 : p.f0;
  }

  // ------------------------------------------------------------------ gráfico sencillo de líneas
  function grafico(alto) {
    const canvas = h('canvas', { class: 'canvas', style: { height: alto + 'px' } });
    return {
      el: canvas,
      dibujar(series, xMax, unidad) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth, hh = canvas.clientHeight;
        if (!w) return;
        canvas.width = w * dpr; canvas.height = hh * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        const css = getComputedStyle(document.documentElement);
        const col = n => css.getPropertyValue(n).trim();
        let min = Infinity, max = -Infinity;
        series.forEach(s => s.y.forEach(v => { if (v !== null && isFinite(v)) { if (v < min) min = v; if (v > max) max = v; } }));
        if (!isFinite(min)) { min = 0; max = 1; }
        if (max - min < 1e-6) { max += 1; min -= 1; }
        const pad = (max - min) * 0.08; min -= pad; max += pad;
        const padL = 46, padR = 8, padT = 8, padB = 22, gw = w - padL - padR, gh = hh - padT - padB;
        ctx.clearRect(0, 0, w, hh);
        ctx.font = '11px Segoe UI, system-ui, sans-serif';
        ctx.lineWidth = 1;
        ctx.strokeStyle = col('--border'); ctx.fillStyle = col('--muted');
        for (let i = 0; i <= 4; i++) {
          const y = padT + gh - gh * i / 4, v = min + (max - min) * i / 4;
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.fillText(v.toFixed(Math.abs(max - min) < 5 ? 2 : 0), 4, y + 4);
        }
        const xm = Math.max(xMax, 1e-3);
        for (let i = 0; i <= 5; i++) {
          const x = padL + gw * i / 5;
          ctx.fillText((xm * i / 5).toFixed(xm < 5 ? 2 : 1) + ' s', x - 12, hh - 6);
        }
        ctx.fillText(unidad, padL + 4, padT + 11);
        series.forEach(s => {
          ctx.strokeStyle = col(s.color); ctx.lineWidth = s.ancho || 1.6;
          ctx.setLineDash(s.trazos || []);
          ctx.beginPath();
          let dentro = false;
          s.y.forEach((v, i) => {
            if (v === null || !isFinite(v)) { dentro = false; return; }
            const x = padL + gw * (s.x[i] / xm), y = padT + gh - gh * (v - min) / (max - min);
            if (dentro) ctx.lineTo(x, y); else { ctx.moveTo(x, y); dentro = true; }
          });
          ctx.stroke();
        });
        ctx.setLineDash([]);
      }
    };
  }

  function leyenda(items) {
    return h('div', { class: 'lab-ley' }, items.map(([color, texto, trazos]) =>
      h('span', {}, [h('i', { style: { borderTopColor: 'var(' + color + ')', borderTopStyle: trazos ? 'dashed' : 'solid' } }), texto])));
  }

  // ------------------------------------------------------------------ CSV para MATLAB / Excel
  function csv() {
    const c = cfg(), p = LAB.params, ts = LAB.ts / 1000;
    const rpm = c.diametro > 0;
    const lin = [];
    lin.push('# Laboratorio de la cinta de Seleccion - celda XK-335B - ensayo ' + LAB.id);
    lin.push('# fecha: ' + (LAB.fecha ? LAB.fecha.toLocaleString('es-BO') : ''));
    if (p) lin.push('# Ts_ms=' + LAB.ts + '; f0_Hz=' + p.f0.toFixed(2) + '; f1_Hz=' + p.f1.toFixed(2) + '; n_pre=' + p.nPre + '; n_esc=' + p.nEsc
      + '; n_total=' + p.nTotal + '; espera_s=' + p.espera.toFixed(1) + '; rampa_acel_s=' + p.acel.toFixed(1) + '; rampa_decel_s=' + p.decel.toFixed(1));
    lin.push('# cuentas_por_mm=' + c.cuentasMm + '; reductor=' + c.reductor + (rpm ? '; diametro_rodillo_mm=' + c.diametro : ''));
    lin.push('# f_pedida: programa del ensayo (cambia en t = n_pre*Ts). f_consigna: la que el variador confirmo por Modbus.');
    lin.push('# f_salida y corriente: lecturas Modbus del variador (se refrescan cada 25 a 35 ms). cuentas: avance del');
    lin.push('# encoder en el intervalo que termina en esa muestra; velocidad = cuentas / Ts / cuentas_por_mm.');
    lin.push('k,t_s,f_pedida_Hz,f_consigna_Hz,f_salida_Hz,corriente_A,cuentas,velocidad_mm_s' + (rpm ? ',vel_rodillo_rpm,vel_motor_rpm' : ''));
    LAB.muestras.forEach((m, k) => {
      const cu = s16(m[0]);
      const v = cu / ts / c.cuentasMm;
      const fp = fPedida(k, p);
      let fila = [k, (k * ts).toFixed(4), fp === null ? '' : fp.toFixed(2), hz(m[1]), hz(m[2]), (m[3] / 100).toFixed(2), cu, v.toFixed(2)];
      if (rpm) {
        const rod = Math.abs(v) / (Math.PI * c.diametro) * 60;
        fila = fila.concat([rod.toFixed(2), (rod * c.reductor).toFixed(1)]);
      }
      lin.push(fila.join(','));
    });
    return lin.join('\r\n') + '\r\n';
  }

  function descargar() {
    if (!LAB.muestras.length) { XK.toast('Todavía no hay muestras', 'warn'); return; }
    const blob = new Blob([csv()], { type: 'text/csv' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'ensayo_cinta_' + LAB.id + '.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ------------------------------------------------------------------ página
  const laboratorio = {
    id: 'laboratorio', title: 'Laboratorio de la cinta', icon: 'lab', group: 'Laboratorio',
    ventanaPropia: true,    // fuera del menu del SCADA: se abre sola (laboratorio.html) desde el Centro de Control
    sub: 'Ensayos del motor de la cinta de Selección para su modelo matemático (ETN-902 / ETN-1034)',
    mount(root, app) {
      let c = cfg();
      let ultimo = null;          // últimos registros 128..146
      let encAnt = null;          // [posición, ms] para la velocidad en vivo
      let velVivo = null;
      let ocupado = false;

      // ---- estado del modo
      const aviso = h('div');
      const chip = ui.chip();
      const est = ui.kv([['plc1', 'PLC 1'], ['plc5', 'Selección (PLC 5)'], ['seg', 'Seguridad de Selección'], ['vfd', 'Variador'], ['ens', 'Ensayo']]);
      const bEntrar = h('button', { class: 'btn primary', onclick: () => orden(ORD.ENTRAR, 'Entrar al laboratorio') }, [icon('play'), 'Entrar al modo laboratorio']);
      const bSalir = h('button', { class: 'btn', onclick: () => orden(ORD.SALIR, 'Salir del laboratorio') }, [icon('stop'), 'Salir del modo laboratorio']);

      // ---- formulario del ensayo
      const num = (k, min, max, step) => {
        const el = h('input', { class: 'input', type: 'number', min, max, step, value: c[k] });
        el.addEventListener('change', () => { guardar({ [k]: +el.value }); c = cfg(); revisar(); });
        return el;
      };
      const iF0 = num('f0', 0, 50, 0.5), iF1 = num('f1', 0, 50, 0.5);
      const iEspera = num('espera', 0.1, 25.5, 0.1), iPre = num('pre', 0, 30, 0.05), iEsc = num('esc', 0, 60, 0.05), iTotal = num('total', 0.05, 60, 0.05);
      const iAcel = num('acel', 0.1, 25.5, 0.1), iDecel = num('decel', 0.1, 25.5, 0.1);
      const iTs = h('select', { class: 'input', onchange: e => { guardar({ ts: +e.target.value }); c = cfg(); revisar(); } },
        [5, 10, 20, 50, 100].map(v => h('option', { value: v, text: v + ' ms', selected: v === c.ts ? 'selected' : false })));
      const tipo = ui.segmented([['escalon', 'Escalón'], ['vuelta', 'Escalón y vuelta']], v => { guardar({ tipo: v }); c = cfg(); revisar(); });
      const campoEsc = field('Duración del escalón (s)', iEsc, 'Después vuelve a f0');
      const msgForm = h('p', { class: 'hint', style: { marginTop: '6px' } });
      const bIniciar = h('button', { class: 'btn primary', onclick: iniciar }, [icon('play'), 'Iniciar ensayo']);
      const bParar = h('button', { class: 'btn bad', onclick: () => orden(ORD.PARAR, 'Parar') }, [icon('stop'), 'Parar']);
      const bMarcha = h('button', { class: 'btn', onclick: marchaPrueba, title: 'Hace girar la cinta a f0 con las rampas del formulario, sin registrar' }, [icon('step'), 'Marcha a f0']);
      const bPararMarcha = h('button', { class: 'btn', onclick: () => orden(ORD.PARAR_MARCHA, 'Parar la marcha') }, [icon('pause'), 'Parar la marcha']);

      // ---- en vivo
      const vivo = ui.kv([['estado', 'Estado'], ['fc', 'Consigna en el variador'], ['fo', 'Frecuencia de salida'], ['i', 'Corriente'],
        ['v', 'Velocidad de la cinta (encoder)'], ['n', 'Muestras registradas'], ['cop', 'Muestras en el SCADA'], ['id', 'Ensayo']]);

      // ---- gráficos y descarga
      const gF = grafico(190), gV = grafico(170), gI = grafico(130);
      const resumen = h('p', { class: 'muted', style: { margin: '0 0 8px' } });
      const bCsv = h('button', { class: 'btn sm primary', onclick: descargar }, [icon('download'), 'Descargar CSV']);

      // ---- conversión
      const conv = (k, min, max, step) => {
        const el = h('input', { class: 'input', type: 'number', min, max, step, value: c[k] });
        el.addEventListener('change', () => { guardar({ [k]: +el.value }); c = cfg(); dibujar(); });
        return el;
      };

      root.append(
        head(app, this),
        aviso,
        h('div', { class: 'grid g-2', style: { marginTop: '16px' } }, [
          ui.card('Modo laboratorio', null, h('div', { class: 'stack', style: { gap: '12px' } }, [
            h('div', { class: 'btn-row' }, [chip.el]),
            est.el,
            h('div', { class: 'btn-row' }, [bEntrar, bSalir]),
            h('p', { class: 'hint', style: { margin: 0 }, text: 'En este modo la celda no arranca y el carro no se mueve: solo la cinta obedece al ensayo. La seta, el rearme y las alarmas de Selección siguen activos. Antes de entrar, rearme Selección (SB1 de su tablero).' })
          ])),
          ui.card('Valores en vivo', 'leídos cada 0,2 s', vivo.el)
        ]),
        h('div', { style: { marginTop: '16px' } }, [ui.card('Ensayo', 'escalón de frecuencia en lazo abierto', h('div', { class: 'stack', style: { gap: '12px' } }, [
          h('div', { class: 'btn-row' }, [tipo.el]),
          h('div', { class: 'grid g-3' }, [
            field('Frecuencia inicial f0 (Hz)', iF0, 'Punto de operación, de 0 a 50 Hz'),
            field('Frecuencia del escalón f1 (Hz)', iF1, 'De 0 a 50 Hz'),
            field('Periodo de muestreo Ts', iTs, 'Hasta 550 muestras por ensayo'),
            field('Espera a f0 antes de registrar (s)', iEspera, 'Para que la cinta llegue a régimen'),
            field('Registro antes del escalón (s)', iPre, 'Muestras a f0'),
            campoEsc,
            field('Duración total del registro (s)', iTotal, ''),
            field('Rampa de aceleración (s)', iAcel, 'Del variador, de 0 a 50 Hz'),
            field('Rampa de deceleración (s)', iDecel, 'Del variador, de 50 a 0 Hz')
          ]),
          msgForm,
          h('div', { class: 'btn-row' }, [bIniciar, bParar, bMarcha, bPararMarcha])
        ]))]),
        h('div', { style: { marginTop: '16px' } }, [ui.card('Registro del ensayo', null, h('div', {}, [
          resumen,
          h('h4', { class: 'lab-sub', text: 'Frecuencia' }), leyenda([['--warn', 'Pedida', true], ['--accent', 'Consigna en el variador'], ['--info', 'Salida del variador']]), gF.el,
          h('h4', { class: 'lab-sub', text: 'Velocidad de la cinta (encoder)' }), gV.el,
          h('h4', { class: 'lab-sub', text: 'Corriente del motor' }), gI.el
        ]), [bCsv])]),
        h('div', { style: { marginTop: '16px' } }, [ui.card('Conversión de unidades', 'para la velocidad del CSV', h('div', { class: 'grid g-3' }, [
          field('Cuentas del encoder por mm de banda', conv('cuentasMm', 0.1, 1000, 0.01), 'Encoder en cuadratura x4 (calibrado: unas 16,7)'),
          field('Diámetro del rodillo motriz (mm)', conv('diametro', 0, 500, 0.1), '0 = no calcular las rpm'),
          field('Relación del reductor', conv('reductor', 1, 200, 0.1), 'La cinta tiene un reductor 10:1')
        ]))])
      );

      function field(label, input, hint) {
        return h('div', { class: 'field' }, [h('label', { text: label }), input, hint ? h('small', { text: hint }) : null]);
      }

      // ---- parámetros del formulario -> registros
      function parametros() {
        const ts = c.ts, n = s => Math.round(s * 1000 / ts);
        const p = {
          f0: c.f0, f1: c.f1, ts, espera: c.espera, acel: c.acel, decel: c.decel,
          nPre: n(c.pre), nEsc: c.tipo === 'vuelta' ? n(c.esc) : 0, nTotal: n(c.total)
        };
        const err = [];
        if (!(p.f0 >= 0 && p.f0 <= 50) || !(p.f1 >= 0 && p.f1 <= 50)) err.push('las frecuencias van de 0 a 50 Hz');
        if (p.nTotal < 10) err.push('el registro necesita al menos 10 muestras');
        if (p.nTotal > MAX_MUESTRAS) err.push('con Ts = ' + ts + ' ms el registro dura como máximo ' + (MAX_MUESTRAS * ts / 1000) + ' s');
        if (p.nPre >= p.nTotal) err.push('el escalón tiene que empezar antes del final del registro');
        if (!(p.espera >= 0.1 && p.espera <= 25.5)) err.push('la espera va de 0,1 a 25,5 s');
        if (!(p.acel >= 0.1 && p.acel <= 25.5) || !(p.decel >= 0.1 && p.decel <= 25.5)) err.push('las rampas van de 0,1 a 25,5 s');
        return { p, err };
      }

      function revisar() {
        const { p, err } = parametros();
        tipo.update(c.tipo);
        cls(campoEsc, 'hidden', c.tipo !== 'vuelta');
        const bajo = Math.min(p.f0, p.f1) < 15;
        txt(msgForm, err.length ? 'Revise: ' + err.join('; ') + '.'
          : p.nTotal + ' muestras cada ' + p.ts + ' ms. El escalón a ' + p.f1 + ' Hz se pide en t = ' + (p.nPre * p.ts / 1000).toFixed(2) + ' s'
            + (p.nEsc ? ' y vuelve a ' + p.f0 + ' Hz en t = ' + ((p.nPre + p.nEsc) * p.ts / 1000).toFixed(2) + ' s.' : '.')
            + (bajo ? ' Atención: por debajo de unos 15 Hz la cinta parada no arranca; para identificar el modelo trabaje por encima.' : ''));
        cls(msgForm, 'bad-text', err.length > 0);
        return { p, err };
      }

      // ---- órdenes
      async function orden(codigo, nombre) {
        if (ocupado) return false;
        ocupado = true;
        try {
          await app.writeRegs(128, [codigo]);
          const t0 = Date.now();
          while (Date.now() - t0 < 4000) {
            await new Promise(r => setTimeout(r, 150));
            const r = await app.readRegs(128, 1);
            if (r[0] === 0) { XK.toast(nombre + ': aceptado'); return true; }
            if (r[0] === 3) { XK.toast(nombre + ': el PLC no lo acepta ahora (' + motivo(codigo) + ')', 'warn'); return false; }
          }
          XK.toast(nombre + ': el PLC 1 no respondió (¿cargado el AWL rev. 2026-11-03?)', 'bad');
          return false;
        } catch (e) {
          XK.toast(nombre + ': ' + e.message, 'bad');
          return false;
        } finally {
          ocupado = false;
          leer();
        }
      }

      function motivo(codigo) {
        if (codigo === ORD.ENTRAR) return 'el carro debe estar quieto, la celda en reposo, Selección en red y el PLC 1 con el selector en RUN';
        return 'entre primero al modo laboratorio y espere que Selección lo confirme';
      }

      async function escribirParametros(p) {
        const b = (hi, lo) => ((hi & 255) << 8) | (lo & 255);
        await app.writeRegs(131, [b(p.ts, Math.round(p.acel * 10)), b(Math.round(p.decel * 10), Math.round(p.espera * 10)),
          Math.round(p.f0 * 100), Math.round(p.f1 * 100), p.nPre, p.nEsc, p.nTotal]);
      }

      async function iniciar() {
        const { p, err } = revisar();
        if (err.length) { XK.toast('Revise los parámetros del ensayo', 'warn'); return; }
        try { await escribirParametros(p); } catch (e) { XK.toast('No se pudieron escribir los parámetros: ' + e.message, 'bad'); return; }
        const idAnterior = ultimo ? ultimo[15] >> 8 : -1;
        if (await orden(ORD.INICIAR, 'Iniciar ensayo')) {
          // El número del ensayo llega con el estado del PLC 5 (el siguiente distinto de idAnterior)
          LAB.params = p; LAB.fecha = new Date(); LAB.muestras = []; LAB.id = -2; LAB.idAnterior = idAnterior;
          dibujar();
        }
      }

      async function marchaPrueba() {
        const { p } = parametros();
        if (!(p.f0 >= 0 && p.f0 <= 50)) { XK.toast('f0 va de 0 a 50 Hz', 'warn'); return; }
        try { await escribirParametros(p); } catch (e) { XK.toast('No se pudieron escribir los parámetros: ' + e.message, 'bad'); return; }
        orden(ORD.MARCHA, 'Marcha a f0');
      }

      // ---- lectura del estado y de las muestras
      async function leer() {
        if (!document.body.contains(root) || app.page !== laboratorio) return;
        const no = app.labDisponible();
        mostrarAviso(no);
        if (no) { pintar(null); return; }
        try {
          const r = await app.readRegs(128, 19);
          ultimo = r;
          const enc = (r[16] << 16) | r[17];
          const ahora = performance.now();
          if (encAnt && ahora - encAnt[1] > 50) velVivo = (enc - encAnt[0]) / ((ahora - encAnt[1]) / 1000) / c.cuentasMm;
          encAnt = [enc, ahora];
          await traerMuestras(r);
          pintar(r);
        } catch (e) {
          ultimo = null;
          pintar(null, e.message);
        }
      }

      async function traerMuestras(r) {
        if (!(r[10] & 1)) return;                      // PLC 5 fuera del laboratorio: se conservan los datos
        const st5 = r[10] >> 8, id = r[15] >> 8, copiadas = r[18];
        if (LAB.id === -2 && id === LAB.idAnterior) return;   // el PLC 5 todavía no tomó el ensayo pedido
        if (id !== LAB.id && st5 >= 4 && st5 <= 6) {
          if (LAB.id !== -2) { LAB.params = null; LAB.fecha = new Date(); }   // ensayo iniciado desde otro lado
          LAB.id = id; LAB.ts = (r[15] & 255) || 10; LAB.muestras = [];
        }
        if (id !== LAB.id || LAB.leyendo || LAB.muestras.length >= copiadas) return;
        LAB.leyendo = true;
        try {
          let vueltas = 0;
          while (LAB.muestras.length < copiadas && vueltas < 8) {
            const k = LAB.muestras.length, cuantas = Math.min(30, copiadas - k);
            const v = await app.readRegs(2000 + 4 * k, 4 * cuantas);
            for (let i = 0; i < cuantas; i++) LAB.muestras.push(v.slice(4 * i, 4 * i + 4));
            vueltas++;
          }
        } finally {
          LAB.leyendo = false;
        }
        dibujar();
      }

      function mostrarAviso(no) {
        const key = no || '';
        if (aviso.dataset.key === key) return;
        aviso.dataset.key = key;
        aviso.textContent = '';
        if (no) aviso.appendChild(h('div', { class: 'callout warn' }, [icon('warn', 'co-icon'), h('div', {}, [h('b', { text: 'Laboratorio no disponible' }), h('span', { text: no })])]));
      }

      function pintar(r, error) {
        const ok = !!r;
        const lab1 = ok && bit(r[1], 0), lab5 = ok && (r[10] & 1), red5 = ok && bit(r[1], 2);
        const st5 = ok ? r[10] >> 8 : 0, fl = ok ? r[10] & 255 : 0;
        if (!ok) chip.update('idle', error ? 'Sin lectura' : 'Sin conexión');
        else if (lab1 && lab5) chip.update(st5 === 4 ? 'run' : 'ok', st5 === 4 ? 'Registrando' : 'Laboratorio activo', st5 === 4);
        else if (lab1) chip.update('warn', 'Esperando a Selección', true);
        else if (lab5) chip.update('warn', 'Saliendo del laboratorio', true);
        else chip.update('idle', 'Fuera del laboratorio');
        est.set('plc1', !ok ? (error || '—') : lab1 ? 'En laboratorio' : 'Operación normal');
        est.set('plc5', !ok ? '—' : !red5 ? 'Sin red' : lab5 ? 'En laboratorio' : 'Operación normal');
        est.set('seg', !ok || !lab5 ? '—' : bit(fl, 3) ? 'Seta pulsada' : bit(fl, 4) ? 'Sin rearmar: SB1 de Selección' : bit(fl, 6) ? 'Atasco' : 'Rearmada');
        est.set('vfd', !ok || !lab5 ? '—' : bit(fl, 2) ? 'Sin comunicación' : bit(fl, 1) ? 'Configurado' : 'Configurando');
        est.set('ens', !ok ? '—' : ESTADOS[lab5 ? st5 : 0] || '—');
        bEntrar.disabled = !ok || lab1 || ocupado;
        bSalir.disabled = !ok || (!lab1 && !lab5) || ocupado;
        const listo = ok && lab1 && lab5;
        bIniciar.disabled = !listo || st5 === 2 || st5 === 3 || st5 === 4;
        bParar.disabled = !listo || !(st5 >= 2 && st5 <= 4 || st5 === 7);
        bMarcha.disabled = !listo || st5 === 2 || st5 === 3 || st5 === 4;
        bPararMarcha.disabled = !listo || st5 !== 7;
        vivo.set('estado', !ok ? '—' : ESTADOS[lab5 ? st5 : 0]);
        vivo.set('fc', ok && lab5 ? hz(r[12]) + ' Hz' : '—');
        vivo.set('fo', ok && lab5 ? hz(r[13]) + ' Hz' : '—');
        vivo.set('i', ok && lab5 ? (r[14] / 100).toFixed(2) + ' A' : '—');
        vivo.set('v', ok && lab5 && velVivo !== null ? Math.abs(velVivo).toFixed(0) + ' mm/s' : '—');
        vivo.set('n', ok && lab5 ? String(r[11]) : '—');
        vivo.set('cop', String(LAB.muestras.length));
        vivo.set('id', LAB.id >= 0 ? 'nº ' + LAB.id + ' · Ts ' + LAB.ts + ' ms' : '—');
      }

      function dibujar() {
        const n = LAB.muestras.length, ts = LAB.ts / 1000;
        const x = LAB.muestras.map((m, k) => k * ts);
        const xMax = Math.max((LAB.params ? LAB.params.nTotal : n) * ts, ts);
        txt(resumen, n ? n + ' muestras de ' + (LAB.params ? LAB.params.nTotal : '—') + ' (Ts = ' + LAB.ts + ' ms).' : 'Sin muestras: inicie un ensayo.');
        gF.dibujar([
          { x, y: LAB.muestras.map((m, k) => fPedida(k, LAB.params)), color: '--warn', trazos: [5, 4] },
          { x, y: LAB.muestras.map(m => m[1] / 100), color: '--accent' },
          { x, y: LAB.muestras.map(m => m[2] / 100), color: '--info' }
        ], xMax, 'Hz');
        gV.dibujar([{ x, y: LAB.muestras.map(m => Math.abs(s16(m[0])) / ts / c.cuentasMm), color: '--ok' }], xMax, 'mm/s');
        gI.dibujar([{ x, y: LAB.muestras.map(m => m[3] / 100), color: '--bad' }], xMax, 'A');
        cls(bCsv, 'hidden', !n);
      }

      // Bucle propio mientras la ventana esté abierta (la imagen normal no trae estos registros)
      async function bucle() {
        while (document.body.contains(root) && app.page === laboratorio) {
          await leer();
          await new Promise(r => setTimeout(r, 200));
        }
      }

      revisar();
      dibujar();
      setTimeout(bucle, 50);
      const alCambiarTamano = () => { if (document.body.contains(root)) dibujar(); else window.removeEventListener('resize', alCambiarTamano); };
      window.addEventListener('resize', alCambiarTamano);
      return { update() {} };
    }
  };

  function head(app, page) {
    return h('div', { class: 'page-head' }, [
      h('div', { class: 'ph-text' }, [h('h2', { text: page.title }), h('p', { text: page.sub })])
    ]);
  }

  XK.pages.push(laboratorio);
})(window.XK);
