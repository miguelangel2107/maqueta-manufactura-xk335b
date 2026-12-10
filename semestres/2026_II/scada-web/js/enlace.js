/* =============================================================================
   SCADA XK-335B - Prueba de la conexion por Web Serial
   La misma prueba que xk_hub/diagnostico.py, para cuando el SCADA abre el puerto
   el mismo: escuchar, Modbus en cada velocidad y paridad y, si no contesta, PPI
   (una CPU en TERM o en STOP contesta por PPI y dice su modo y el error de MBUS_INIT).
   ============================================================================= */
'use strict';

(function (XK) {
  const BAUDS_MODBUS = [115200, 19200, 9600, 38400, 57600];
  const BAUDS_PPI = [9600, 19200, 187500];
  const ERRORES_MBUS = {
    1: 'error de memoria', 2: 'velocidad o paridad no válida', 3: 'dirección de esclavo no válida', 4: 'parámetro no válido',
    5: 'los registros (HoldStart, MaxHold) se pisan con la memoria de la librería Modbus', 6: 'error de paridad al recibir',
    7: 'error de CRC al recibir', 8: 'función no admitida', 9: 'dirección no válida en el pedido', 10: 'esclavo sin iniciar'
  };
  const EXCEPCIONES = { 1: 'función no admitida', 2: 'dirección fuera del rango', 3: 'valor no válido', 4: 'falla del esclavo' };
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  const hexa = (b, n) => Array.from(b.slice(0, n || 24), x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ') + (b.length > (n || 24) ? ' …' : '');

  class Puerto {
    constructor(port) { this.port = port; this.rx = []; this.abierto = false; }
    async ajustar(baud, parity) {
      await this.cerrar();
      await this.port.open({ baudRate: baud, dataBits: 8, stopBits: 1, parity, bufferSize: 4096 });
      this.abierto = true;
      this.rx = [];
      this.reader = this.port.readable.getReader();
      this.bucle = (async () => {
        try {
          while (true) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value) for (let i = 0; i < value.length; i++) this.rx.push(value[i]);
          }
        } catch (e) { /* puerto cerrado */ }
      })();
    }
    async cerrar() {
      if (!this.abierto) return;
      this.abierto = false;
      try { await this.reader.cancel(); } catch (e) { /* nada */ }
      try { await this.bucle; } catch (e) { /* nada */ }
      try { this.reader.releaseLock(); } catch (e) { /* nada */ }
      await this.port.close();
    }
    async escuchar(ms) { this.rx = []; await pausa(ms); return this.rx.slice(); }
    async preguntar(trama, ms) {
      this.rx = [];
      const w = this.port.writable.getWriter();
      await w.write(Uint8Array.from(trama));
      w.releaseLock();
      const fin = performance.now() + ms;
      let n = 0, quieto = 0;
      while (performance.now() < fin) {
        await pausa(10);
        if (this.rx.length !== n) { n = this.rx.length; quieto = performance.now(); }
        else if (n && performance.now() - quieto > 30) break;
      }
      return this.rx.slice();
    }
  }

  function tramaModbus(esclavo, offset, cantidad) {
    const b = [esclavo, 3, offset >> 8, offset & 255, cantidad >> 8, cantidad & 255];
    const c = XK.crc16(b, b.length);
    return b.concat([c & 255, c >> 8]);
  }

  function analizar(trama, rx, esclavo) {
    if (!rx.length) return { tipo: 'nada' };
    let r = rx, eco = false;
    if (r.length >= trama.length && trama.every((v, i) => r[i] === v)) {
      eco = true;
      r = r.slice(trama.length);
      if (!r.length) return { tipo: 'eco' };
    }
    for (let k = r.indexOf(esclavo); k >= 0; k = r.indexOf(esclavo, k + 1)) {
      const f = r.slice(k);
      if (f.length >= 5 && f[1] === 0x83 && (f[3] | (f[4] << 8)) === XK.crc16(f, 3)) return { tipo: 'excepcion', codigo: f[2], eco };
      if (f.length >= 5 && f[1] === 3 && f.length >= 5 + f[2]) {
        const n = f[2];
        if ((f[3 + n] | (f[4 + n] << 8)) === XK.crc16(f, 3 + n)) {
          const regs = [];
          for (let i = 0; i < n; i += 2) regs.push((f[3 + i] << 8) | f[4 + i]);
          return { tipo: 'ok', regs, eco };
        }
      }
    }
    return { tipo: 'basura', eco };
  }

  // ---------------------------------------------------------------- PPI
  const fcs = c => c.reduce((a, v) => a + v, 0) & 255;
  const sd1 = (da, sa, fc) => { const c = [da, sa, fc]; return [0x10, ...c, fcs(c), 0x16]; };
  const sd2 = (da, sa, fc, d) => { const c = [da, sa, fc, ...d]; return [0x68, c.length, c.length, 0x68, ...c, fcs(c), 0x16]; };

  function tramasPpi(b) {
    const out = [];
    let i = 0;
    while (i < b.length) {
      if (b[i] === 0x10 && i + 6 <= b.length && b[i + 5] === 0x16 && fcs(b.slice(i + 1, i + 4)) === b[i + 4]) {
        out.push({ tipo: 'SD1', da: b[i + 1], sa: b[i + 2], fc: b[i + 3], datos: [] });
        i += 6;
      } else if (b[i] === 0x68 && i + 4 <= b.length && b[i + 1] === b[i + 2] && b[i + 3] === 0x68 && b[i + 1] >= 3) {
        const le = b[i + 1];
        if (i + le + 6 <= b.length && b[i + le + 5] === 0x16 && fcs(b.slice(i + 4, i + 4 + le)) === b[i + 4 + le]) {
          out.push({ tipo: 'SD2', da: b[i + 4], sa: b[i + 5], fc: b[i + 6], datos: b.slice(i + 7, i + 4 + le) });
          i += le + 6;
        } else i++;
      } else if (b[i] === 0xDC && i + 3 <= b.length && b[i + 1] <= 126 && b[i + 2] <= 126) {
        out.push({ tipo: 'SD4', da: b[i + 1], sa: b[i + 2], fc: 0, datos: [] });
        i += 3;
      } else i++;
    }
    return out;
  }

  class SesionPpi {
    constructor(p, da) { this.p = p; this.da = da; this.fc = 0x6C; this.ref = 0x100; }
    sig() { const f = this.fc; this.fc = (f === 0x6C || f === 0x7C) ? 0x5C : 0x7C; return f; }
    async pedido(pdu) {
      let ack = false;
      for (let i = 0; i < 3 && !ack; i++) ack = (await this.p.preguntar(sd2(this.da, 0, this.sig(), pdu), 150)).includes(0xE5);
      if (!ack) return null;
      for (let i = 0; i < 12; i++) {
        const rx = await this.p.preguntar(sd1(this.da, 0, this.sig()), 100);
        const t = tramasPpi(rx).find(x => x.tipo === 'SD2' && x.datos[0] === 0x32);
        if (t) return t.datos;
        await pausa(20);
      }
      return null;
    }
    async leer(cuenta, db, area, bits) {
      this.ref++;
      const r = await this.pedido([0x32, 1, 0, 0, this.ref >> 8, this.ref & 255, 0, 14, 0, 0, 4, 1, 0x12, 10, 0x10, 2, cuenta >> 8, cuenta & 255, db >> 8, db & 255, area, (bits >> 16) & 255, (bits >> 8) & 255, bits & 255]);
      if (!r || r.length < 18 || r[1] !== 3 || r[14] !== 0xFF) return null;
      return r.slice(18, 18 + cuenta);
    }
  }

  async function leerCpu(p, da) {
    const info = { estacion: da, cpu: null, run: null, sm0_7: null, vb39: null };
    const s = new SesionPpi(p, da);
    const neg = await s.pedido([0x32, 1, 0, 0, 0xCC, 0xC1, 0, 8, 0, 0, 0xF0, 0, 0, 1, 0, 1, 3, 0xC0]);
    if (!neg) return info;
    const tipo = await s.leer(20, 0, 3, 0);
    if (tipo) info.cpu = String.fromCharCode(...tipo.slice(0, 16)).trim();
    const modo = await s.leer(1, 0, 3, 0x1E3 * 8);
    if (modo) info.run = modo[0] !== 0;
    const sm = await s.leer(1, 0, 5, 0);
    if (sm) info.sm0_7 = (sm[0] >> 7) & 1;
    const err = await s.leer(2, 1, 0x84, 38 * 8);
    if (err) info.vb39 = err[1];
    return info;
  }

  // ---------------------------------------------------------------- la prueba
  async function ejecutar(port, esclavo, onPaso) {
    const pasos = [];
    const nombre = 'el puerto';
    const paso = (id, titulo, estado, detalle) => { const d = { id, titulo, estado, detalle: detalle || '' }; pasos.push(d); if (onPaso) onPaso(d); };
    const fin = (tipo, titulo, detalle, config, ok, extra) => ({ ok: !!ok, puerto: nombre, pasos, config: config || null, extra: extra || {}, conclusion: { tipo, titulo, detalle } });
    const p = new Puerto(port);
    try {
      try { await p.ajustar(19200, 'even'); }
      catch (e) {
        paso('abrir', 'Abrir el puerto', 'mal', e.message);
        return fin('ocupado', 'El puerto está ocupado', 'Lo tiene otro programa: Micro/WIN, la máquina virtual, capturar_ppi.py, el concentrador u otra ventana. Ciérrelo y repita la prueba.');
      }
      paso('abrir', 'Abrir el puerto', 'ok');
      // escuchar
      let visto = null;
      for (const baud of [19200, 9600]) {
        await p.ajustar(baud, 'even');
        const rx = await p.escuchar(350);
        if (rx.length && !visto) visto = rx;
        const ts = tramasPpi(rx);
        if (ts.length) {
          paso('escucha', 'Escuchar el bus', 'mal', 'Tráfico PPI a ' + baud + ' bps: ' + hexa(rx));
          return fin('bus_ppi', 'El conversor está en la red PPI', 'Hay un maestro hablando. El SCADA va en el Puerto 0 del PLC 1, no en el Puerto 1 ni en la cadena entre los PLC.');
        }
      }
      paso('escucha', 'Escuchar el bus', visto ? 'aviso' : 'ok', visto ? 'Llegan bytes sin que nadie pregunte: ' + hexa(visto) : 'Silencio');
      // modbus
      let hayEco = false, basura = [];
      const pedido = tramaModbus(esclavo, 0, 1);
      for (const baud of BAUDS_MODBUS) {
        for (const par of ['none', 'even', 'odd']) {
          await p.ajustar(baud, par);
          const rx = await p.preguntar(pedido, 160);
          const r = analizar(pedido, rx, esclavo);
          const nom = { none: '8-N-1', even: '8-E-1', odd: '8-O-1' }[par];
          if (r.tipo === 'ok') {
            paso('modbus', 'Modbus', 'ok', 'Contesta a ' + baud + ' bps, ' + nom + ', dirección ' + esclavo + (r.eco ? ' (con eco)' : ''));
            const vida = await cuentaVida(p, esclavo);
            paso('vida', 'Contador de vida', vida ? 'ok' : 'aviso', vida ? 'Cambia: el programa corre' : 'No cambia en 0,6 s');
            return fin('ok', 'El PLC 1 contesta', baud + ' bps, ' + nom + ', dirección ' + esclavo + '.', { baud, paridad: par, esclavo }, true, { eco: !!r.eco, vida });
          }
          if (r.tipo === 'excepcion') {
            const t = EXCEPCIONES[r.codigo] || 'código ' + r.codigo;
            paso('modbus', 'Modbus', 'aviso', 'A ' + baud + ' bps el PLC rechaza la lectura: ' + t);
            return fin('excepcion', 'El PLC contesta pero rechaza la lectura', t + '. Revise MaxHold y HoldStart en MBUS_INIT del programa cargado.', { baud, paridad: par, esclavo });
          }
          if (r.tipo === 'eco' || r.eco) hayEco = true;
          if (r.tipo === 'basura') basura = basura.concat(rx);
        }
      }
      paso('modbus', 'Modbus', 'mal', 'Sin respuesta a ' + BAUDS_MODBUS.join(', ') + ' bps');
      // ppi
      for (const baud of BAUDS_PPI) {
        await p.ajustar(baud, 'even');
        const vistas = [];
        const lista = baud === 187500 ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
        for (const da of lista) {
          const rx = await p.preguntar(sd1(da, 0, 0x49), 60);
          if (tramasPpi(rx).some(t => t.tipo === 'SD1' && t.sa === da && t.da === 0)) vistas.push(da);
        }
        if (vistas.length) {
          paso('ppi', 'PPI', 'aviso', 'Contesta' + (vistas.length > 1 ? 'n' : '') + ' la estación ' + vistas.join(', ') + ' a ' + baud + ' bps');
          const info = await leerCpu(p, vistas.includes(1) ? 1 : vistas[0]);
          return conclusionPpi(info, paso, fin);
        }
      }
      paso('ppi', 'PPI', 'mal', 'Sin respuesta');
      if (hayEco) return fin('eco', 'El conversor transmite, pero el PLC no contesta', 'Vuelve lo que se manda (eco del conversor) y nada más. Revise el conector del Puerto 0 y que el PLC esté encendido.');
      if (basura.length || visto) return fin('basura', 'Llegan bytes que no forman trama', 'Recibido: ' + hexa(basura.length ? basura : visto, 16) + '. Puede ser A y B invertidos o ruido. Pin 3 del PLC va al A+ del conversor, pin 8 al B−, pin 5 a GND.');
      return fin('nada', 'No llega ningún byte', 'El puerto abre, pero el PLC no responde a nada. Revise: pin 3 del PLC al A+ del conversor, pin 8 al B−, pin 5 a GND; Puerto 0 del PLC 1; PLC encendido; que este COM sea el del conversor.');
    } finally {
      try { await p.cerrar(); } catch (e) { /* nada */ }
    }
  }

  async function cuentaVida(p, esclavo) {
    const pedido = tramaModbus(esclavo, 127, 1);
    const r1 = analizar(pedido, await p.preguntar(pedido, 160), esclavo);
    if (r1.tipo !== 'ok') return false;
    for (let i = 0; i < 6; i++) {
      await pausa(100);
      const r2 = analizar(pedido, await p.preguntar(pedido, 160), esclavo);
      if (r2.tipo === 'ok' && (r2.regs[0] >> 8) !== (r1.regs[0] >> 8)) return true;
    }
    return false;
  }

  function conclusionPpi(info, paso, fin) {
    const partes = ['Estación ' + info.estacion];
    if (info.cpu) partes.push(info.cpu);
    if (info.run !== null) partes.push(info.run ? 'RUN' : 'STOP');
    if (info.sm0_7 !== null) partes.push('selector en ' + (info.sm0_7 ? 'RUN' : 'TERM o STOP'));
    if (info.vb39 !== null) partes.push('VB39 = ' + info.vb39);
    paso('cpu', 'CPU', 'aviso', partes.join(' · '));
    if (info.cpu && !info.cpu.includes('226')) return fin('otro_plc', 'Esta no es la CPU del PLC 1', 'Contesta una ' + info.cpu + ' en la dirección ' + info.estacion + '. El PLC 1 es la CPU 226: conecte el conversor a su Puerto 0.', null, false, info);
    if (info.run === false) return fin('stop', 'El PLC está en STOP', 'Modbus solo corre en RUN. Ponga el selector en RUN (o pase a RUN desde Micro/WIN).', null, false, info);
    if (info.sm0_7 === 0) return fin('term', 'El selector del PLC 1 está en TERM', 'En TERM el Puerto 0 queda en PPI y no contesta Modbus. Póngalo en RUN.', null, false, info);
    if (info.vb39) return fin('mbus_error', 'MBUS_INIT falló con el error ' + info.vb39, (ERRORES_MBUS[info.vb39] || 'Error sin descripción') + '. El esclavo Modbus no arrancó: el puerto sigue en PPI.', null, false, info);
    return fin('solo_ppi', 'El PLC contesta por PPI, no por Modbus', 'Está en RUN y con el selector en RUN, pero este puerto sigue en PPI: puede ser el Puerto 1, o un programa sin MBUS_INIT.', null, false, info);
  }

  XK.enlace = { ejecutar, analizar, tramaModbus, tramasPpi };
})(window.XK);
