/* =============================================================================
   SCADA XK-335B - Aplicacion
   - Navegacion entre ventanas (#/planta, #/transporte, ...)
   - Conexion por el concentrador xk-hub (si esta pagina la sirve) o, si no,
     Modbus RTU directo por Web Serial; modo demostracion y ventanas enlazadas
   - Planta por internet (remoto.js): MQTT por WebSocket con la celda y la clave
     de una planta que comparte un concentrador (por ejemplo, desde el celular
     con esta pagina publicada en Cloudflare Pages)
   - Motor de alarmas con historial y seguimiento de produccion
   ============================================================================= */
'use strict';

(function (XK) {
  const { h, txt, cls, attr, bit, icon, store, fmt, model } = XK;
  const params = new URLSearchParams(location.search);

  const app = {
    mode: 'off',                 // off | serial | demo | linked | hub
    isPopup: params.has('ventana'),
    client: null,
    hub: null,                   // XK.HubClient cuando la pagina la sirve xk-hub, o XK.RemotoClient por internet
    servidoPorHub: false,
    hubSrc: 'plc',               // fuente de la ultima imagen del concentrador (plc | sim)
    sim: null,
    img: new model.MemImage(),
    last: null,                  // ultimo modelo decodificado
    lastData: 0,
    cycleMs: 0,
    page: null,
    pageApi: null,
    children: new Set(),
    settings: Object.assign({ slave: 1, baud: 'auto', parity: 'none', poll: 200, timeout: 450, theme: 'auto' }, store.get('settings', {})),
    sessionConfirmed: false
  };
  XK.app = app;
  // Antes 19200 era el valor por defecto y no estaba 115200: con el PLC 1 a 115200 el puerto abría y no llegaba nada
  if (app.settings.baud === 19200 && !store.get('baudElegida', false)) app.settings.baud = 'auto';
  app.settings.theme = 'light';   // siempre arranca en claro; el botón cambia el tema durante la visita
  const BAUDS_AUTO = [115200, 19200];

  // ------------------------------------------------------------------ tema
  function applyTheme() {
    const t = app.settings.theme;
    const dark = t === 'dark' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  app.saveSettings = patch => {
    Object.assign(app.settings, patch);
    store.set('settings', app.settings);
    if ('theme' in patch) applyTheme();
    XK.toast('Preferencia guardada');
  };

  // ------------------------------------------------------------------ alarmas
  const alarms = app.alarms = {
    active: new Map(),
    history: store.get('alarmHistory', []),
    update(m) {
      for (const def of model.ALARMS) {
        let on = false;
        try { on = !!def.test(m); } catch (e) { on = false; }
        const cur = this.active.get(def.id);
        if (on && !cur) {
          this.active.set(def.id, { def, since: Date.now(), acked: def.sev === 'info', detail: def.detail ? def.detail(m) : '' });
          if (!app.isPopup) this.log({ t: Date.now(), id: def.id, st: def.stName, title: def.title, sev: def.sev, on: true });
          if (def.sev === 'bad' && !app.isPopup) XK.toast(def.title, 'bad');
        } else if (!on && cur) {
          this.active.delete(def.id);
          if (!app.isPopup) this.log({ t: Date.now(), id: def.id, st: def.stName, title: def.title, sev: def.sev, on: false, dur: Date.now() - cur.since });
        } else if (on && cur && def.detail) cur.detail = def.detail(m);
      }
    },
    log(e) {
      this.history.push(e);
      if (this.history.length > 1000) this.history.splice(0, this.history.length - 1000);
      store.set('alarmHistory', this.history);
      if (app.hub && app.hub.open) app.hub.logAlarm(e);
    },
    list() {
      const order = { bad: 0, warn: 1, info: 2 };
      return Array.from(this.active.values()).sort((a, b) => order[a.def.sev] - order[b.def.sev] || b.since - a.since);
    },
    count(sev) { let n = 0; this.active.forEach(a => { if (!sev || a.def.sev === sev) n++; }); return n; },
    unacked() { let n = 0; this.active.forEach(a => { if (!a.acked && a.def.sev !== 'info') n++; }); return n; },
    ackAll() { this.active.forEach(a => { a.acked = true; }); },
    clearHistory() { this.history = []; store.set('alarmHistory', []); },
    exportCsv() {
      const rows = [['fecha', 'unidad', 'evento', 'severidad', 'descripcion', 'duracion_s']].concat(this.history.map(e => [XK.fmtDateTime(e.t), e.st, e.on ? 'aparece' : 'se resuelve', e.sev, e.title, e.dur ? Math.round(e.dur / 1000) : '']));
      const csv = rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
      const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), download: 'alarmas_xk335b.csv' });
      document.body.appendChild(a); a.click(); a.remove();
    }
  };

  // ------------------------------------------------------------------ produccion
  const prod = app.prod = {
    start: Date.now(),
    base: null,                  // total al iniciar la sesion
    samples: [],                 // { t, total } cada 10 s
    events: [],                  // instantes en que aumento el total
    lastTotal: null,
    update(m) {
      const total = m.count.total;
      if (this.base === null || total < this.lastTotal) { this.base = total; this.lastTotal = total; }
      if (total > this.lastTotal) { for (let i = this.lastTotal; i < total; i++) this.events.push(Date.now()); this.lastTotal = total; }
      const now = Date.now();
      if (!this.samples.length || now - this.samples[this.samples.length - 1].t > 10000) this.samples.push({ t: now, total: total - this.base });
      const cut = now - 3 * 3600e3;
      while (this.samples.length && this.samples[0].t < cut) this.samples.shift();
      while (this.events.length && this.events[0] < cut) this.events.shift();
    },
    sessionCount() { return this.lastTotal === null ? 0 : this.lastTotal - this.base; },
    rate() {
      const now = Date.now(), win = 15 * 60e3;
      const recent = this.events.filter(t => t > now - win);
      const span = Math.min(win, now - this.start);
      if (span < 60e3) return null;
      return recent.length / (span / 3600e3);
    },
    avgCycle() {
      const e = this.events.slice(-11);
      if (e.length < 2) return null;
      return (e[e.length - 1] - e[0]) / (e.length - 1);
    },
    resetSession() { this.base = null; this.lastTotal = null; this.events = []; this.samples = []; this.start = Date.now(); },
    drawChart(canvas) {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth, hh = canvas.clientHeight;
      if (!w) return;
      canvas.width = w * dpr; canvas.height = hh * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      const css = getComputedStyle(document.documentElement);
      const col = n => css.getPropertyValue(n).trim();
      const now = Date.now(), bins = 24, binMs = 5 * 60e3;
      const counts = new Array(bins).fill(0);
      this.events.forEach(t => { const i = bins - 1 - Math.floor((now - t) / binMs); if (i >= 0 && i < bins) counts[i]++; });
      const max = Math.max(4, ...counts);
      const padL = 28, padB = 22, gw = w - padL - 6, gh = hh - padB - 8;
      ctx.clearRect(0, 0, w, hh);
      ctx.font = '11px Segoe UI, system-ui, sans-serif';
      ctx.fillStyle = col('--muted'); ctx.strokeStyle = col('--border');
      for (let i = 0; i <= 4; i++) {
        const y = 8 + gh - gh * i / 4;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - 6, y); ctx.stroke();
        ctx.fillText(String(Math.round(max * i / 4)), 4, y + 4);
      }
      const bw = gw / bins;
      ctx.fillStyle = col('--accent');
      counts.forEach((c, i) => {
        const bh = gh * c / max;
        const x = padL + i * bw + 2, y = 8 + gh - bh;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, bw - 4, bh, 3); else ctx.rect(x, y, bw - 4, bh);
        ctx.fill();
      });
      ctx.fillStyle = col('--muted');
      ctx.fillText('hace 2 h', padL, hh - 6);
      ctx.fillText('ahora', w - 40, hh - 6);
    }
  };

  // ------------------------------------------------------------------ escrituras
  app.canWrite = () => app.mode === 'serial' || app.mode === 'demo' || app.mode === 'linked' || (app.mode === 'hub' && app.hub.open && app.hub.canWrite);
  // Por qué ahora no se puede mandar (para el aviso): por internet casi siempre es que el mando lo tiene
  // otro equipo (la planta lo da a un solo remoto a la vez), no que falte la conexión
  // Estado del enlace por internet si se ve una planta remota: directo por MQTT (RemotoClient) o a través del
  // concentrador de este equipo en modo remoto (scada_sin_gemelo.bat con MODO=remoto); null si no
  app.estadoRemoto = () => {
    if (app.mode !== 'hub' || !app.hub) return null;
    if (app.hub.remoto) return app.hub.estado();
    const e = app.hub.link && app.hub.link.mqtt;
    return e && e.modo === 'remoto' ? e : null;
  };
  app.motivoSinMando = () => {
    const e = app.estadoRemoto();
    if (e) {
      if (!e.conectado) return 'Sin conexión con el broker de internet';
      if (e.planta_online === false) return 'La planta no está en línea';
      if (e.mando_permitido === false) return 'La planta no acepta mandos remotos (se habilita en su ventana Red)';
      if (!e.mando) return (e.mando_de ? 'Solo puede mirar: el mando lo tiene ' + e.mando_de : 'Solo puede mirar: este equipo no tiene el mando')
        + (e.mando_fijo ? ' (se lo dio la planta)' : '. Pulse «Pedir el mando» arriba.');
    }
    if (app.mode === 'hub' && app.hub && !app.hub.open) return 'Sin conexión con el concentrador';
    return 'Conecte el PLC o active el modo demostración';
  };

  async function writeRegs(offset, values) {
    if (app.mode === 'demo') { app.sim.write(offset, values); return true; }
    if (app.mode === 'serial') return app.client.writeMultiple(offset, values);
    if (app.mode === 'linked') return linkedWrite(offset, values);
    if (app.mode === 'hub') return app.hub.writeMultiple(offset, values);
    throw new Error('Sin conexión con el PLC');
  }
  app.writeRegs = writeRegs;

  // Laboratorio de la cinta: registros fuera de la imagen (40129..40200 y 42001..44400). Solo con el PLC por el
  // cable (Web Serial o concentrador de este PC) o con el gemelo con PLC virtuales; nunca por internet.
  app.labDisponible = () => {
    if (app.mode === 'serial') return '';
    if (app.mode === 'hub' && app.hub) {
      if (app.hub.remoto || app.estadoRemoto()) return 'El laboratorio no funciona por internet: use el PC conectado por cable al PLC 1';
      if (!app.hub.open) return 'Sin conexión con el concentrador';
      if (!app.hub.canWrite) return 'Este equipo no puede mandar: abra el SCADA en el PC del concentrador';
      return '';
    }
    if (app.mode === 'demo') return 'La demostración no simula el laboratorio: conecte el PLC 1 por cable o use el gemelo con los PLC virtuales';
    if (app.mode === 'linked') return 'Abra el laboratorio en la ventana principal del SCADA';
    return 'Conecte el PLC 1 por cable (o abra el gemelo con los PLC virtuales)';
  };
  app.readRegs = (offset, count) => {
    const no = app.labDisponible();
    if (no) return Promise.reject(new Error(no));
    if (app.mode === 'serial') return app.client.readHolding(offset, count);
    return app.hub.readRegs(offset, count);
  };
  app.writeDint = (vaddr, value) => writeRegs((vaddr - 1000) / 2, [(value >>> 16) & 0xFFFF, value & 0xFFFF]);
  app.writeWord = (vaddr, value) => writeRegs((vaddr - 1000) / 2, [value & 0xFFFF]);

  // Pulso de mando en 40001: 1 durante ~350 ms y luego 0 (el PLC detecta el flanco)
  // Planta por internet: pide el mando (se lo quita al remoto que lo tenga, salvo que la planta lo haya fijado)
  app.tomarMando = async () => {
    if (!app.hub || !app.hub.tomarMando) return;
    try {
      await app.hub.tomarMando();
      XK.toast('Ahora usted tiene el mando de la planta', 'ok');
    } catch (e) {
      XK.toast('No se pudo tomar el mando: ' + e.message, 'bad');
    }
    renderChrome();
  };

  app.pulse = async (mask, label, opts) => {
    opts = opts || {};
    if (!app.canWrite()) { XK.toast(app.motivoSinMando(), 'bad'); return; }
    if (opts.confirm && !app.sessionConfirmed) {
      const chk = h('input', { type: 'checkbox' });
      const ok = await XK.confirmDialog({
        title: label, ok: 'Pulsar',
        text: 'Equivale a pulsar el botón físico del tablero de Transporte: la máquina se moverá. Compruebe que nadie esté dentro de la celda.',
        body: h('label', { class: 'chk' }, [chk, 'No volver a preguntar en esta sesión'])
      });
      if (!ok) return;
      if (chk.checked) app.sessionConfirmed = true;
    }
    try {
      await writeRegs(0, [mask]);
      await new Promise(r => setTimeout(r, 350));
      await writeRegs(0, [0]);
      if (!opts.quiet) XK.toast(label + ': enviado');
    } catch (e) {
      XK.toast('No se pudo enviar «' + label + '»: ' + e.message, 'bad');
    }
  };

  // Destino de cada tipo de pieza (VB1100..VB1104 del PLC 1): 1..3 carril, 4 Brazo
  app.setDestinos = async d => {
    if (!app.canWrite()) return XK.toast(app.motivoSinMando(), 'bad');
    const r = model.regsDestinos(d);
    try {
      await writeRegs(r.offset, r.values);
      XK.toast('Destinos guardados: se aplican a la próxima pieza', 'ok');
    } catch (e) { XK.toast('No se pudo cambiar el destino: ' + e.message, 'bad'); }
  };

  app.setVfdMode = async v => {
    if (!app.canWrite()) return XK.toast(app.motivoSinMando(), 'bad');
    const ok = await XK.confirmDialog({ title: 'Cambiar el modo del variador', text: v === 1 ? 'Modo 1: marcha por Q0.0/Q0.1 y consigna analógica (AQW0). Se aplica en cuanto la cinta esté detenida.' : 'Modo 2: órdenes y consigna por Modbus RS-485. Se aplica en cuanto la cinta esté detenida.', ok: 'Cambiar a modo ' + v });
    if (!ok) return;
    try { await app.writeWord(1016, v); XK.toast('Modo ' + v + ' pedido al variador', 'ok'); } catch (e) { XK.toast('No se pudo escribir: ' + e.message, 'bad'); }
  };
  app.setBeltDir = async v => {
    if (!app.canWrite()) return XK.toast(app.motivoSinMando(), 'bad');
    const ok = await XK.confirmDialog({ title: 'Cambiar el sentido de la cinta', text: (v === 1 ? 'Forward' : 'Reverse') + '. Se aplica en la siguiente marcha, con la cinta detenida. Si la cinta empieza a ir hacia atrás, vuelva al sentido anterior.', ok: 'Cambiar' });
    if (!ok) return;
    try { await app.writeWord(1014, v); XK.toast('Sentido ' + (v === 1 ? 'Forward' : 'Reverse') + ' pedido', 'ok'); } catch (e) { XK.toast('No se pudo escribir: ' + e.message, 'bad'); }
  };

  // ------------------------------------------------------------------ conexion serie
  app.connect = async () => {
    if (app.isPopup) return XK.toast('Conecte desde la ventana principal');
    if (app.hub && app.hub.remoto) return app.conectarRemoto();
    if (app.hub) return connectHub();
    if (!XK.ModbusClient.supported()) return app.conectarRemoto();   // celular: la planta por internet
    await app.disconnect(true);
    const c = new XK.ModbusClient();
    try {
      await c.connect({ slave: app.settings.slave, baud: baudInicial(), parity: app.settings.parity, timeoutMs: app.settings.timeout });
    } catch (e) {
      if (e && e.name === 'NotFoundError') return; // el usuario cerro el selector de puertos
      if (e && e.name === 'InvalidStateError') XK.toast('El puerto ya está abierto en otra ventana o programa', 'bad');
      else XK.toast('No se pudo abrir el puerto: ' + e.message, 'bad');
      return;
    }
    usarCliente(c);
    XK.toast('Puerto abierto. Leyendo el PLC 1…');
    render();
  };

  function baudInicial() {
    return app.settings.baud === 'auto' ? (store.get('baudOk', 0) || BAUDS_AUTO[0]) : app.settings.baud;
  }

  function usarCliente(c) {
    app.client = c;
    app.mode = 'serial';
    c.onDisconnect = () => { if (app.mode === 'serial') { app.mode = 'off'; XK.toast('Se perdió el puerto serie (¿cable USB desconectado?)', 'bad'); render(); } };
    pollLoop(c);
  }

  app.disconnect = async (silent) => {
    if (app.hub) return disconnectHub(silent);
    const was = app.mode;
    app.mode = 'off';
    if (app.demoTimer) { app.demoTimer.stop(); app.demoTimer = null; }
    if (app.client) { const c = app.client; app.client = null; await c.disconnect(); }
    if (!silent && was !== 'off') XK.toast('Desconectado');
    render();
  };

  async function pollLoop(c) {
    let fallos = 0;
    while (app.mode === 'serial' && app.client === c) {
      if (app.probando) { await new Promise(r => setTimeout(r, 200)); continue; }
      const t0 = performance.now();
      try {
        const a = await c.readHolding(0, 64);
        const b = await c.readHolding(64, 64);
        app.img.setRegs(0, a);
        app.img.setRegs(64, b);
        app.cycleMs = Math.round(performance.now() - t0);
        fallos = 0;
        store.set('baudOk', c.baud);
        onImage();
      } catch (e) {
        app.linkError = e.message;
        renderChrome();
        // Sin respuesta: se prueba la otra velocidad, como el concentrador
        fallos++;
        if (fallos >= 3 && app.settings.baud === 'auto' && !app.probando && app.mode === 'serial' && app.client === c) {
          fallos = 0;
          const i = BAUDS_AUTO.indexOf(c.baud);
          try { await c.reopen(BAUDS_AUTO[(i + 1) % BAUDS_AUTO.length]); render(); } catch (err) { app.linkError = err.message; }
        }
      }
      await new Promise(r => setTimeout(r, app.settings.poll));
    }
  }

  // ------------------------------------------------------------------ prueba de la conexion
  // Con el concentrador la hace xk-hub; por Web Serial, enlace.js con el puerto de esta ventana.
  app.puertoActual = () => (app.hub && app.hub.link ? (app.hub.link.port || (app.hub.link.cfg && app.hub.link.cfg.puerto)) : null);
  app.probarConexion = async (puerto, onPaso) => {
    if (app.isPopup) throw new Error('Pruebe desde la ventana principal');
    if (app.hub && !app.hub.remoto) {
      if (!puerto) throw new Error('Elija el puerto');
      stopDemo();
      app.hub.onPrueba = onPaso;
      try { return await app.hub.probar(puerto, app.settings.slave); } finally { app.hub.onPrueba = null; }
    }
    if (!XK.ModbusClient.supported()) throw new Error('Este navegador no tiene Web Serial. Use Chrome o Edge en un PC.');
    let port = null;
    const previo = app.mode === 'serial' ? app.client : null;
    if (previo) { port = previo.port; app.probando = true; await previo.cerrarParaPrueba(); }
    else port = await navigator.serial.requestPort();
    try { return await XK.enlace.ejecutar(port, app.settings.slave, onPaso); }
    finally {
      if (previo) { try { await previo.reabrirTrasPrueba(port); } catch (e) { app.linkError = e.message; } }
      app.probando = false;
      if (!previo) app.puertoProbado = port;
    }
  };
  // Aplica lo que encontró la prueba y conecta
  app.usarConfig = async (puerto, cfg) => {
    if (app.hub && !app.hub.remoto) {
      await app.hub.connectPlc({ puerto, baud: cfg.baud, esclavo: cfg.esclavo, paridad: cfg.paridad, timeout_ms: app.settings.timeout });
      XK.toast('Conectando ' + puerto + ' a ' + cfg.baud + ' bps');
      render();
      return;
    }
    app.settings.baud = 'auto';
    app.settings.parity = cfg.paridad;
    store.set('settings', app.settings);
    store.set('baudOk', cfg.baud);
    if (app.mode === 'serial' && app.client) { await app.client.reopen(cfg.baud, cfg.paridad); render(); return; }
    await app.disconnect(true);
    const c = new XK.ModbusClient();
    await c.connect({ port: app.puertoProbado, slave: cfg.esclavo, baud: cfg.baud, parity: cfg.paridad, timeoutMs: app.settings.timeout });
    usarCliente(c);
    render();
  };

  // ------------------------------------------------------------------ demostracion
  // Reloj del Demo: un Web Worker dispara el ciclo porque el navegador frena mucho menos sus temporizadores
  // que los de una pestaña tapada. Sin Worker (algun navegador con file://) se usa setInterval.
  function demoClock(fn, ms) {
    try {
      const src = 'let t=null;onmessage=e=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data);};';
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      w.onmessage = fn;
      w.postMessage(ms);
      return { stop: () => { w.postMessage(0); w.terminate(); } };
    } catch (e) {
      const id = setInterval(fn, ms);
      return { stop: () => clearInterval(id) };
    }
  }

  app.startDemo = async () => {
    if (app.isPopup) return;
    if (app.hub) stopDemo(); else await app.disconnect(true);
    app.sim = app.sim || new XK.Simulator();
    app.mode = 'demo';
    app.img = app.sim.img;
    let last = performance.now();
    const step = () => {
      const now = performance.now();
      // El tiempo real transcurrido se simula en pasos de 50 ms: si el navegador frena la pestaña
      // (ventana tapada, gemelo a pantalla completa) la planta no se atrasa ni salta maniobras
      let left = Math.min(10, (now - last) / 1000);
      last = now;
      while (left > 1e-6) { const d = Math.min(0.05, left); app.sim.tick(d); left -= d; }
      app.img = app.sim.img;
      app.cycleMs = 0;
      if (app.hub) app.hub.publishSim(app.sim.img);
      onImage();
    };
    app.demoTimer = demoClock(step, 200);
    if (app.hub) app.hub.startSim();
    XK.toast('Modo demostración: datos simulados. Pulse Marcha para ver el ciclo.');
    render();
  };

  // ------------------------------------------------------------------ concentrador xk-hub
  // El concentrador es el dueño del puerto COM y comparte los datos con el gemelo.
  // En modo Demo este SCADA le envía su imagen simulada para que el gemelo la vea.
  function startHub(info) {
    const hub = app.hub = new XK.HubClient();
    app.client = hub;
    app.mode = 'hub';
    hub.onImage = (regs, msg) => {
      if (app.mode !== 'hub') return;
      app.img.setRegs(0, regs);
      app.cycleMs = msg.cycle_ms || 0;
      app.hubSrc = msg.src;
      onImage();
    };
    hub.onLink = () => render();
    hub.onSourceOff = motivo => {         // alguien conectó el PLC real: este Demo termina
      if (app.mode !== 'demo') return;
      if (app.demoTimer) { app.demoTimer.stop(); app.demoTimer = null; }
      app.mode = 'hub';
      app.img = new model.MemImage();
      app.lastData = 0;
      if (motivo) XK.toast(motivo);
      render();
    };
    hub.onPanel = (id, on) => {           // tablero del gemelo: solo actua sobre el simulador del Demo
      if (app.mode !== 'demo' || !app.sim) return false;
      const ok = app.sim.panel(id, on);
      app.refreshNow();
      return ok;
    };
    hub.onWriteRequest = (offset, values) => {
      if (app.mode !== 'demo') throw new Error('El SCADA ya no está en modo demostración');
      app.sim.write(offset, values);
    };
    hub.connect();
    txt(els.sideNote, 'Concentrador xk-hub ' + (info.version || ''));
    render();
  }

  // ------------------------------------------------------------------ planta por internet (MQTT)
  function startRemoto(cfg) {
    if (app.hub) { app.hub.close && app.hub.remoto && app.hub.close(); }
    stopDemo();
    if (app.demoTimer) { app.demoTimer.stop(); app.demoTimer = null; }
    const hub = app.hub = new XK.RemotoClient(cfg);
    app.client = hub;
    app.mode = 'hub';
    app.img = new model.MemImage();
    app.lastData = 0;
    hub.onImage = (regs, msg) => {
      if (app.mode !== 'hub' || app.hub !== hub) return;
      app.img.setRegs(0, regs);
      app.cycleMs = msg.cycle_ms || 0;
      app.hubSrc = msg.src;
      onImage();
    };
    hub.onLink = () => render();
    hub.connect();
    txt(els.sideNote, 'Por internet · celda ' + cfg.celda);
    render();
  }

  app.conectarRemoto = async () => {
    if (app.isPopup) return XK.toast('Conecte desde la ventana principal');
    const g = store.get('remoto', {});
    const campo = (rot, val, extra) => h('input', Object.assign({ class: 'input', value: val || '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }, extra || {}));
    const celda = campo('Celda', g.celda, { placeholder: 'p. ej. k7q2xm' });
    const clave = campo('Clave', g.clave, { type: 'password', placeholder: 'clave de la celda' });
    const nombre = campo('Nombre', g.nombre || 'Celular', {});
    const broker = campo('Broker', g.broker || XK.RemotoClient.BROKER, {});
    const mando = h('input', { type: 'checkbox' });
    mando.checked = g.pedir_mando !== false;
    const recordar = h('input', { type: 'checkbox' });
    recordar.checked = g.recordar !== false;
    const fila = (rot, el) => h('div', { class: 'field' }, [h('label', { text: rot }), el]);
    const ok = await XK.confirmDialog({
      title: 'Planta por internet', ok: 'Conectar',
      text: 'Escriba la celda y la clave que muestra la planta (ventana Red del gemelo o scada_sin_gemelo.bat). La clave no viaja: firma los mandos.',
      body: [fila('Celda', celda), fila('Clave', clave), fila('Su nombre', nombre),
        h('label', { class: 'chk' }, [mando, 'Pedir el mando (sin marcar: solo mirar)']),
        h('label', { class: 'chk' }, [recordar, 'Recordar en este equipo y conectar al abrir']),
        h('details', {}, [h('summary', { text: 'Broker' }), broker])]
    });
    if (!ok) return;
    const cfg = { celda: celda.value.trim().toLowerCase(), clave: clave.value.trim(), nombre: nombre.value.trim() || 'Celular',
      broker: broker.value.trim() || XK.RemotoClient.BROKER, pedir_mando: mando.checked };
    if (!cfg.celda || !cfg.clave) return XK.toast('Falta la celda o la clave', 'bad');
    store.set('remoto', recordar.checked ? Object.assign({ recordar: true }, cfg) : { recordar: false, celda: cfg.celda, nombre: cfg.nombre });
    store.set('remoto_auto', recordar.checked);
    startRemoto(cfg);
    XK.toast('Conectando con la planta «' + cfg.celda + '»…');
  };

  function stopDemo() {
    if (app.demoTimer) { app.demoTimer.stop(); app.demoTimer = null; }
    if (app.mode !== 'demo') return;
    app.hub.stopSim();
    app.mode = 'hub';
    app.img = new model.MemImage();
    app.lastData = 0;
  }

  async function connectHub() {
    stopDemo();
    let ports;
    try { ports = await app.hub.ports(); } catch (e) { XK.toast(e.message, 'bad'); return; }
    const anterior = app.hub.link.cfg && app.hub.link.cfg.puerto;
    if (anterior && !ports.some(p => p.puerto === anterior)) ports.unshift({ puerto: anterior, descripcion: 'el último usado' });
    if (!ports.length) {
      XK.confirmDialog({ title: 'No hay puertos serie', text: 'Conecte el conversor USB-RS485 al PC. Si Windows no lo reconoce, instale su controlador (por ejemplo CH340). Si está en la máquina virtual, quite el filtro USB de VirtualBox.', ok: 'Entendido' });
      return;
    }
    const cur = app.hub.link.cfg && app.hub.link.cfg.puerto;
    const hay = ports.some(p => p.puerto === cur);
    // Sin puerto recordado se propone el conversor USB (los COM de la placa o de Bluetooth no sirven)
    const usb = ports.filter(p => p.usb);
    const elegido = hay ? cur : (usb.length ? usb[0].puerto : ports[0].puerto);
    const sel = h('select', { class: 'input' }, ports.map(p => h('option', { value: p.puerto, text: p.puerto + ' – ' + p.descripcion, selected: p.puerto === elegido ? 'selected' : false })));
    const salida = h('div', { class: 'prueba-caja' });
    const probar = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      probar.disabled = true;
      txt(probar, 'Probando…');
      const r = await XK.ui.correrPrueba(salida, app, sel.value);
      probar.disabled = false;
      txt(probar, 'Probar otra vez');
      if (r && r.ok && r.config) cfgProbada = r.config;
    } }, ['Probar la conexión']);
    let cfgProbada = null;
    const ok = await XK.confirmDialog({
      title: 'Conectar el PLC 1', ok: 'Conectar',
      body: [h('div', { class: 'field' }, [h('label', { text: 'Puerto' }), sel]), h('div', { style: { marginTop: '10px' } }, [probar]), salida]
    });
    if (!ok) return;
    const fijo = app.settings.baud !== 'auto';
    const cfg = cfgProbada || (fijo ? { baud: app.settings.baud, paridad: app.settings.parity, esclavo: app.settings.slave } : { esclavo: app.settings.slave, paridad: app.settings.parity });
    try {
      await app.hub.connectPlc({ puerto: sel.value, baud: cfg.baud, esclavo: cfg.esclavo, paridad: cfg.paridad, timeout_ms: app.settings.timeout });
      XK.toast('Abriendo ' + sel.value + '. Leyendo el PLC 1…');
    } catch (e) { XK.toast('No se pudo conectar: ' + e.message, 'bad'); }
    render();
  }

  async function disconnectHub(silent) {
    if (app.mode === 'demo') { stopDemo(); if (!silent) XK.toast('Modo demostración terminado'); render(); return; }
    if (app.hub.remoto) {
      app.hub.close();
      app.hub = null; app.client = null; app.mode = 'off'; app.lastData = 0;
      if (!silent) { store.set('remoto_auto', false); XK.toast('Desconectado de la planta por internet'); }
      txt(els.sideNote, 'Web Serial · sin servidor');
      render();
      return;
    }
    try { await app.hub.disconnectPlc(); } catch (e) { /* el concentrador no responde */ }
    app.lastData = 0;
    if (!silent) XK.toast('Puerto del PLC cerrado');
    render();
  }

  // ------------------------------------------------------------------ ventanas aparte
  app.openPopup = pageId => {
    const url = location.pathname + '?ventana=1#/' + pageId;
    const w = window.open(url, 'xk335b_' + pageId, 'width=1280,height=860');
    if (w) app.children.add(w);
    else XK.toast('El navegador bloqueó la ventana emergente: permítala para este sitio', 'bad');
  };

  function broadcast() {
    if (!app.children.size) return;
    const msg = { xk335b: 'img', bytes: Array.from(app.img.bytes), mode: app.mode, stamp: app.img.stamp, stats: app.client ? app.client.stats : null };
    app.children.forEach(w => { if (w.closed) app.children.delete(w); else w.postMessage(msg, '*'); });
  }

  const pendingWrites = new Map();
  let writeId = 0;
  function linkedWrite(offset, values) {
    return new Promise((resolve, reject) => {
      if (!window.opener || window.opener.closed) return reject(new Error('La ventana principal está cerrada'));
      const id = ++writeId;
      pendingWrites.set(id, { resolve, reject });
      window.opener.postMessage({ xk335b: 'write', id, offset, values }, '*');
      setTimeout(() => { if (pendingWrites.has(id)) { pendingWrites.delete(id); reject(new Error('Sin respuesta de la ventana principal')); } }, 3000);
    });
  }

  window.addEventListener('message', async ev => {
    const d = ev.data;
    if (!d || typeof d !== 'object' || !d.xk335b) return;
    if (d.xk335b === 'hello' && ev.source) { app.children.add(ev.source); return; }
    if (d.xk335b === 'write' && ev.source && app.children.has(ev.source)) {
      try { await writeRegs(d.offset, d.values); ev.source.postMessage({ xk335b: 'writeResult', id: d.id, ok: true }, '*'); }
      catch (e) { ev.source.postMessage({ xk335b: 'writeResult', id: d.id, ok: false, err: e.message }, '*'); }
      return;
    }
    if (!app.isPopup || ev.source !== window.opener) return;
    if (d.xk335b === 'img') {
      app.mode = d.mode === 'off' ? 'off' : 'linked';
      app.parentMode = d.mode;
      app.img.bytes.set(d.bytes);
      app.img.stamp = d.stamp;
      app.linkedStats = d.stats;
      onImage();
    } else if (d.xk335b === 'writeResult') {
      const p = pendingWrites.get(d.id);
      if (p) { pendingWrites.delete(d.id); d.ok ? p.resolve(true) : p.reject(new Error(d.err)); }
    }
  });

  // ------------------------------------------------------------------ ciclo de datos
  function onImage() {
    const m = model.decode(app.img);
    app.last = m;
    app.lastData = Date.now();
    app.linkError = '';
    alarms.update(m);
    prod.update(m);
    renderChrome();
    if (app.pageApi) {
      try { app.pageApi.update(m); } catch (e) { console.error(e); }
    }
    cls(document.getElementById('nodata'), 'hidden', true);
    avisoSimulacion();
    broadcast();
  }

  // El concentrador da la imagen de una simulación (gemelo u otro SCADA en Demo) aunque haya un puerto abierto:
  // se dice de quién es y se ofrece volver al PLC. Antes se veía «demo» sin saber por qué.
  function avisoSimulacion() {
    const box = els.simAviso;
    if (!box) return;
    const hl = app.hub && !app.hub.remoto ? app.hub.link : null;
    const ver = app.mode === 'hub' && hl && hl.src === 'sim';
    cls(box, 'hidden', !ver);
    if (!ver) return;
    const quien = hl.sim_de === 'gemelo' ? 'Datos de los PLC virtuales del gemelo' : hl.sim_de === 'scada' ? 'Datos del Demo de otra ventana del SCADA' : 'Datos de una simulación';
    const texto = quien + (hl.port ? ', no de ' + hl.port : '');
    if (box.dataset.t !== texto) {
      box.dataset.t = texto;
      box.textContent = '';
      box.append(h('span', { text: texto }), h('button', { class: 'btn sm', onclick: () => app.connect() }, [icon('plug'), 'Usar el PLC']));
    }
  }

  // Repinta al momento tras un mando del Demo (forzado, SB1, piezas) sin esperar al siguiente ciclo
  app.refreshNow = () => {
    if (app.mode !== 'demo' || !app.sim) return;
    app.img = app.sim.img;
    if (app.hub) app.hub.publishSim(app.sim.img);
    onImage();
  };

  function stale() { return !app.lastData || Date.now() - app.lastData > 3000; }

  // ------------------------------------------------------------------ estructura
  const els = {};
  function buildShell() {
    const root = document.getElementById('app');
    if (app.isPopup) root.classList.add('popup');
    if (XK.SOLO) root.classList.add('solo');
    // barra lateral
    const nav = h('nav', { class: 'nav' });
    let group = '';
    els.navLinks = {};
    XK.pages.forEach(p => {
      if (p.ventanaPropia && XK.SOLO !== p.id) return;
      if (p.group !== group) { group = p.group; nav.appendChild(h('div', { class: 'nav-group', text: group })); }
      const st = model.STATIONS.find(s => s.page === p.id);
      const extra = p.id === 'alarmas' ? h('span', { class: 'nav-badge hidden', text: '0' }) : st ? h('span', { class: 'nav-dot' }) : null;
      const a = h('a', { href: '#/' + p.id }, [icon(p.icon), h('span', { text: p.title }), extra]);
      els.navLinks[p.id] = { a, extra, st };
      nav.appendChild(a);
    });
    const side = h('aside', { class: 'sidebar' }, [
      h('div', { class: 'brand' }, [h('div', { class: 'brand-mark', text: 'XK' }), h('div', { class: 'brand-text' }, [h('div', { class: 'brand-title', text: 'Celda XK-335B' }), h('div', { class: 'brand-sub', text: 'SCADA de la celda' })])]),
      nav,
      h('div', { class: 'sidebar-foot' }, [h('div', { text: 'PLC 1 · Modbus RTU' }), els.sideNote = h('div', { class: 'faint', text: 'Web Serial · sin servidor' })])
    ]);
    // barra superior
    els.title = h('h1', { text: '' });
    els.conn = h('span', { class: 'conn-pill' }, [h('span', { class: 'led' }), h('span', { text: 'Desconectado' })]);
    els.connBtn = h('button', { class: 'btn primary', onclick: () => connectedNow() ? app.disconnect() : app.connect() }, [icon('plug'), h('span', { text: 'Conectar PLC' })]);
    els.demoBtn = h('button', { class: 'btn hide-sm', onclick: () => app.startDemo(), title: 'Explorar el SCADA con datos simulados' }, [icon('demo'), 'Demo']);
    els.mandoBtn = h('button', { class: 'btn warn hidden', onclick: () => app.tomarMando(), title: 'La planta da el mando a un solo equipo a la vez: este botón se lo quita al que lo tiene (salvo que la planta lo haya fijado)' }, [icon('target'), 'Pedir el mando']);
    els.netBtn = h('button', { class: 'btn hidden', onclick: () => app.conectarRemoto(), title: 'Ver y mandar una planta que se comparte por internet (MQTT)' }, [icon('plug'), 'Por internet']);
    els.cunaBtn = h('button', { class: 'btn hidden hide-md', title: 'Demo: retira la base de la cuna de Alimentación (por ejemplo para mover los cilindros en Manual)',
      onclick: () => { if (app.mode === 'demo' && app.sim) { app.sim.clearCradle(); app.refreshNow(); XK.toast('Base retirada de la cuna'); } } }, ['Quitar pieza de la cuna']);
    els.beacon = h('span', { class: 'beacon h', title: 'Baliza de planta' }, [h('i', { class: 'r' }), h('i', { class: 'y' }), h('i', { class: 'g' })]);
    els.clock = h('span', { class: 'muted num hide-sm' });
    els.theme = h('button', { class: 'btn icon ghost', title: 'Cambiar tema claro / oscuro', onclick: () => app.saveSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }) }, [icon('moon')]);
    const top = h('header', { class: 'topbar' }, [els.title, h('div', { class: 'spacer' }), els.beacon, els.clock, els.conn, app.isPopup ? null : els.cunaBtn, app.isPopup ? null : els.demoBtn, app.isPopup ? null : els.mandoBtn, app.isPopup ? null : els.netBtn, app.isPopup ? null : els.connBtn, els.theme]);
    // principal y pie
    els.main = h('main', { class: 'main' });
    els.simAviso = h('div', { class: 'sim-aviso hidden' });
    els.nodata = h('div', { id: 'nodata', class: 'nodata' });
    els.ticker = h('span', { class: 'ticker' });
    els.footStats = h('span', { class: 'num' });
    els.footTime = h('span', { class: 'num' });
    const foot = h('footer', { class: 'footer' }, [els.footStats, els.footTime, els.ticker]);
    root.append(side, top, els.main, foot);
  }

  let bannerKey = '';
  function noDataBanner(force) {
    const box = els.nodata;
    const supported = XK.ModbusClient.supported() || !!app.hub;
    const hl = app.hub ? app.hub.link : null;
    let title, textMsg, waiting = app.mode === 'serial';
    if (app.isPopup) { title = 'Ventana aparte'; textMsg = 'Recibe los datos de la ventana principal. Si la cerró, vuelva a abrirla.'; }
    else if (app.mode === 'hub' && app.hub.remoto) {
      waiting = true;
      const e = hl.mqtt || {};
      if (!e.conectado) { title = 'Conectando con el broker…'; textMsg = (hl.error ? hl.error + '. ' : '') + 'Revise la conexión a internet.'; }
      else { title = 'Esperando a la planta «' + app.hub.cfg.celda + '»…'; textMsg = 'La planta debe estar compartiendo (ventana Red del gemelo o scada_sin_gemelo.bat) con esta misma celda y clave.'; }
    }
    else if (app.mode === 'hub' && !app.hub.open) { waiting = true; title = 'Sin conexión con el concentrador'; textMsg = 'xk-hub no responde. Vuelva a abrir el gemelo o iniciar_scada.bat; mientras tanto puede usar el modo demostración.'; }
    else if (app.mode === 'hub' && hl.probando) { waiting = true; title = 'Probando la conexión…'; textMsg = ''; }
    else if (app.mode === 'hub' && hl.port) { waiting = true; title = 'El PLC 1 no contesta en ' + hl.port + (hl.baud ? ' · ' + hl.baud + ' bps' : ''); textMsg = hl.error || 'Compruebe que el selector físico del PLC 1 esté en RUN y el cableado A/B del conversor.'; }
    else if (app.mode === 'hub') { title = 'Sin conexión'; textMsg = 'Pulse «Conectar PLC» y elija el puerto del conversor USB-RS485, o pruebe el modo demostración.'; }
    else if (app.mode === 'serial') { title = 'El PLC 1 no contesta' + (app.client && app.client.baud ? ' · ' + app.client.baud + ' bps' : ''); textMsg = app.linkError || 'Compruebe que el selector físico del PLC 1 esté en RUN y el cableado A/B del conversor.'; }
    else { title = 'Sin conexión'; textMsg = supported ? 'Pulse «Conectar PLC» y elija el puerto del conversor USB-RS485, «Por internet» para una planta compartida, o pruebe el modo demostración.' : 'Conéctese a una planta compartida por internet con su celda y clave, o pruebe el modo demostración.'; }
    const key = app.mode + title + textMsg;
    if (!force && key === bannerKey && box.firstChild) return;
    bannerKey = key;
    box.textContent = '';
    box.appendChild(h('div', { class: 'callout ' + (waiting ? 'warn' : 'info') }, [icon('info', 'co-icon'), h('div', { style: { flex: 1 } }, [h('b', { text: title }), h('span', { text: textMsg })]),
      app.isPopup ? null : h('div', { class: 'btn-row' }, [
        !waiting && supported ? h('button', { class: 'btn primary sm', onclick: () => app.connect() }, [icon('plug'), 'Conectar PLC']) : null,
        waiting && (app.mode === 'serial' || (app.mode === 'hub' && !app.hub.remoto && app.hub.open && !hl.probando)) ? h('button', { class: 'btn primary sm', onclick: () => { app.pedirPrueba = true; app.navigate('comunicacion'); if (app.page && app.page.id === 'comunicacion' && app.pageApi && app.pageApi.probar) app.pageApi.probar(); } }, [icon('pulse'), 'Probar la conexión']) : null,
        !app.servidoPorHub && !(app.hub && app.hub.remoto && waiting) ? h('button', { class: 'btn sm' + (supported ? '' : ' primary'), onclick: () => app.conectarRemoto() }, [icon('plug'), 'Por internet']) : null,
        h('button', { class: 'btn sm', onclick: () => app.startDemo() }, [icon('demo'), 'Modo demostración'])
      ])]));
  }

  // ------------------------------------------------------------------ navegacion
  function route() {
    const id = XK.SOLO || (location.hash.replace(/^#\/?/, '') || 'planta').split('?')[0];
    const page = XK.pages.find(p => p.id === id && (!p.ventanaPropia || XK.SOLO === p.id)) || XK.pages[0];
    if (app.page === page) return;
    app.page = page;
    els.main.textContent = '';
    els.main.appendChild(els.simAviso);
    els.main.appendChild(els.nodata);
    const holder = h('div');
    els.main.appendChild(holder);
    try { app.pageApi = page.mount(holder, app); } catch (e) { console.error(e); app.pageApi = null; }
    els.main.scrollTop = 0;
    txt(els.title, page.title);
    document.title = page.title + ' · SCADA XK-335B';
    Object.entries(els.navLinks).forEach(([pid, l]) => cls(l.a, 'active', pid === page.id));
    noDataBanner(true);
    if (app.last && !stale()) { try { app.pageApi.update(app.last); } catch (e) { console.error(e); } cls(els.nodata, 'hidden', true); }
  }
  app.navigate = id => { location.hash = '#/' + id; };

  // ------------------------------------------------------------------ barras
  function renderChrome() {
    const m = app.last;
    avisoSimulacion();
    cls(els.cunaBtn, 'hidden', app.mode !== 'demo');
    const live = !stale();
    // conexion
    const pill = els.conn;
    let kind = '', label = 'Desconectado';
    if (app.mode === 'serial') { kind = live ? 'ok' : 'bad'; label = live ? 'PLC 1 en línea · ' + (app.client.baud / 1000) + ' k' : 'PLC sin respuesta'; }
    else if (app.mode === 'demo') { kind = 'demo'; label = 'Demostración'; }
    else if (app.mode === 'linked') { kind = live ? 'linked' : 'bad'; label = live ? (app.parentMode === 'demo' ? 'Enlazada (demo)' : 'Enlazada') : 'Sin datos'; }
    else if (app.mode === 'hub' && app.hub.remoto) {
      const e = app.hub.link.mqtt || {};
      if (!e.conectado) { kind = 'bad'; label = 'Sin internet'; }
      else if (live) { kind = app.hubSrc === 'sim' ? 'linked' : 'ok'; label = app.hubSrc === 'sim' ? 'Planta (simulación)' : 'Planta por internet'; }
      else { kind = 'bad'; label = 'Esperando a la planta'; }
    }
    else if (app.mode === 'hub') {
      const hl = app.hub.link;
      if (!app.hub.open) { kind = 'bad'; label = 'Concentrador sin conexión'; }
      else if (live && app.hubSrc === 'sim') { kind = 'linked'; label = hl.sim_de === 'gemelo' ? 'PLC virtuales (gemelo)' : 'Simulación'; }
      else if (live) { kind = 'ok'; label = 'PLC 1 en línea · ' + (hl.port || '') + (hl.baud ? ' · ' + (hl.baud / 1000) + ' k' : ''); }
      else if (hl.probando) { kind = 'linked'; label = 'Probando la conexión'; }
      else if (hl.port) { kind = 'bad'; label = 'PLC sin respuesta'; }
    }
    pill.className = 'conn-pill ' + kind;
    txt(pill.lastChild, label);
    cls(pill.firstChild, 'on', live && app.mode !== 'off');
    cls(pill.firstChild, 'blink', live && (app.mode === 'serial' || app.mode === 'hub'));
    const connected = connectedNow();
    const sinSerie = !XK.ModbusClient.supported() && !app.servidoPorHub;
    txt(els.connBtn.lastChild, connected ? 'Desconectar' : sinSerie ? 'Por internet' : 'Conectar PLC');
    cls(els.netBtn, 'hidden', app.servidoPorHub || sinSerie || connected);
    // "Pedir el mando": por internet, con la planta en línea y el mando en otro equipo
    const em = app.estadoRemoto();
    cls(els.mandoBtn, 'hidden', !(em && em.conectado && em.planta_online !== false && em.mando_permitido !== false && !em.mando && !em.mando_fijo));
    els.connBtn.className = 'btn ' + (connected ? '' : 'primary');
    // baliza
    const lamps = els.beacon.children;
    const b = m && live ? m.beacon : 0;
    lamps[0].className = 'r' + (bit(b, 3) || bit(b, 4) ? ' on' : '') + (bit(b, 4) ? ' blink' : '');
    lamps[1].className = 'y' + (bit(b, 1) || bit(b, 2) ? ' on' : '') + (bit(b, 2) ? ' blink' : '');
    lamps[2].className = 'g' + (bit(b, 0) ? ' on' : '');
    // navegacion: puntos de estado y contador de alarmas
    Object.values(els.navLinks).forEach(l => {
      if (l.st && l.extra) {
        const k = m && live ? m.st[l.st.id].kind : '';
        l.extra.className = 'nav-dot ' + ({ ok: 'ok', run: 'ok', warn: 'warn', bad: 'bad', idle: 'idle' }[k] || '');
      }
    });
    const badge = els.navLinks.alarmas.extra;
    const n = alarms.count('bad') + alarms.count('warn');
    txt(badge, String(n));
    cls(badge, 'hidden', !n);
    badge.style.background = alarms.count('bad') ? 'var(--bad)' : 'var(--warn)';
    // pie
    const s = app.client ? app.client.stats : app.linkedStats;
    const er = app.mode === 'hub' && app.hub.remoto ? app.hub.link.mqtt || {} : null;
    txt(els.footStats, app.mode === 'demo' ? 'Datos simulados'
      : er ? 'Por internet · ' + er.tramas_s + ' img/s · ida y vuelta ' + (er.rtt_ms === null || er.rtt_ms === undefined ? '—' : er.rtt_ms + ' ms') + ' · mando: '
        + (!er.mando_permitido ? 'la planta no acepta' : er.mando ? 'usted' : er.mando_de ? er.mando_de : 'nadie')
      : s ? 'TX ' + fmt(s.tx) + ' · RX ' + fmt(s.rx) + ' · errores ' + fmt(s.crc + s.timeouts + s.exceptions) + ' · ' + s.latency + ' ms'
        + (app.mode === 'hub' && app.hub.link.lecturas_s ? ' · ' + fmt(app.hub.link.lecturas_s, 0) + ' img/s' : '') : 'Sin enlace');
    txt(els.footTime, app.lastData ? 'Actualizado ' + XK.fmtTime(app.lastData) : '');
    const top = alarms.list()[0];
    txt(els.ticker, top ? top.def.title : (m && live ? 'Sin alarmas' : ''));
    cls(els.ticker, 'bad', !!top && top.def.sev === 'bad');
    document.title = (n ? '(' + n + ') ' : '') + (app.page ? app.page.title : 'SCADA') + ' · SCADA XK-335B';
  }

  function connectedNow() {
    return app.mode === 'serial' || app.mode === 'demo' || (app.mode === 'hub' && (app.hub.remoto || !!app.hub.link.port));
  }

  function render() {
    renderChrome();
    const showBanner = stale();
    if (showBanner) noDataBanner();
    cls(els.nodata, 'hidden', !showBanner);
  }

  // ------------------------------------------------------------------ inicio
  function init() {
    applyTheme();
    if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    buildShell();
    window.addEventListener('hashchange', route);
    route();
    render();
    setInterval(() => {
      txt(els.clock, new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
      if (stale()) render();
      if (stale() && app.pageApi && app.pageApi.tick) { try { app.pageApi.tick(); } catch (e) { console.error(e); } }
    }, 1000);
    if (app.isPopup) {
      const hello = () => { if (window.opener && !window.opener.closed && stale()) window.opener.postMessage({ xk335b: 'hello' }, '*'); };
      hello();
      setInterval(hello, 2000);
    }
    if (app.isPopup) return;
    XK.HubClient.probe().then(info => {
      // Servido por el concentrador: el puerto COM lo abre xk-hub
      if (info) { app.servidoPorHub = true; return startHub(info); }
      // Planta por internet recordada en este equipo
      const g = store.get('remoto', {});
      if (store.get('remoto_auto', false) && g.celda && g.clave) return startRemoto(g);
      render();
      // Reconexion automatica si el navegador ya tiene permiso sobre un puerto
      if (XK.ModbusClient.supported() && store.get('autoconnect', false)) {
        navigator.serial.getPorts().then(ports => { if (ports.length === 1) autoConnect(ports[0]); });
      }
    });
  }

  async function autoConnect(port) {
    const c = new XK.ModbusClient();
    try {
      await c.connect({ port, slave: app.settings.slave, baud: baudInicial(), parity: app.settings.parity, timeoutMs: app.settings.timeout });
      usarCliente(c); render();
    } catch (e) { /* el usuario conectara a mano */ }
  }

  // Recordar que se uso el puerto para reconectar sola la proxima vez
  const origConnect = app.connect;
  app.connect = async () => { await origConnect(); if (app.mode === 'serial') store.set('autoconnect', true); };
  const origDisconnect = app.disconnect;
  app.disconnect = async silent => { if (!silent) store.set('autoconnect', false); await origDisconnect(silent); };

  document.addEventListener('DOMContentLoaded', init);
})(window.XK);
