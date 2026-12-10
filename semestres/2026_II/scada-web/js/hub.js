/* =============================================================================
   SCADA XK-335B - Cliente del concentrador xk-hub (WebSocket)
   El concentrador es el dueño del puerto serie del PLC 1: sondea los 128
   registros, los guarda en SQLite y los reparte a este SCADA y al gemelo.
   Expone stats y frameLog con la misma forma que ModbusClient, para que la
   ventana Comunicación funcione igual.
   ============================================================================= */
'use strict';

(function (XK) {
  const EMPTY_STATS = { tx: 0, rx: 0, crc: 0, timeouts: 0, exceptions: 0, latency: 0, lastOk: 0, consecutiveFail: 0 };

  class HubClient {
    constructor() {
      this.ws = null;
      this.open = false;          // WebSocket abierto
      this.canWrite = false;
      this.link = { open: false, ok: false, port: null, error: '', src: 'plc', cfg: {} };
      this.stats = Object.assign({}, EMPTY_STATS);
      this.frameLog = [];
      this.pending = new Map();
      this.nextId = 0;
      this.closed = false;
      this.onImage = null;        // (regs, msg)
      this.onLink = null;         // (link)
      this.onWriteRequest = null; // (offset, values) -> Promise; el simulador de este SCADA
      this.onPanel = null;        // (id_gemelo, on): botón del tablero pulsado en el gemelo (solo Demo)
      this.onPrueba = null;       // (paso): la prueba de la conexión avanza
      this.onSourceOff = null;    // (motivo): se le quitó la simulación a este SCADA
    }

    // ¿Esta página la sirve un xk-hub? Devuelve /api/salud o null
    static async probe() {
      if (!/^https?:$/.test(location.protocol)) return null;
      try {
        const r = await fetch('/api/salud', { cache: 'no-store' });
        if (!r.ok) return null;
        const j = await r.json();
        return j && j.app === 'xk-hub' ? j : null;
      } catch (e) { return null; }
    }

    connect() {
      this.closed = false;
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?cliente=scada');
      this.ws = ws;
      ws.onopen = () => { this.open = true; };
      ws.onmessage = ev => { try { this._message(JSON.parse(ev.data)); } catch (e) { console.error(e); } };
      ws.onclose = () => {
        const was = this.open;
        this.open = false;
        this.pending.forEach(p => p.reject(new Error('Se perdió la conexión con el concentrador')));
        this.pending.clear();
        if (was && this.onLink) this.onLink(this.link);
        if (!this.closed) setTimeout(() => this.connect(), 2000);
      };
    }

    close() { this.closed = true; if (this.ws) this.ws.close(); }

    _send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }

    _message(d) {
      if (d.t === 'img') { if (this.onImage) this.onImage(d.regs, d); }
      else if (d.t === 'link') {
        this.link = d;
        if (d.stats) this.stats = d.stats;
        if (d.frames) this.frameLog = d.frames;
        if (this.onLink) this.onLink(d);
      } else if (d.t === 'hello') {
        this.canWrite = !!d.write;
        this._message(d.link);
      } else if (d.t === 'write_res') {
        const p = this.pending.get(d.id);
        if (p) { this.pending.delete(d.id); d.ok ? p.resolve(true) : p.reject(new Error(d.error || 'Error de escritura')); }
      } else if (d.t === 'read_res') {
        const p = this.pending.get(d.id);
        if (p) { this.pending.delete(d.id); d.ok ? p.resolve(d.values) : p.reject(new Error(d.error || 'Error de lectura')); }
      } else if (d.t === 'read_req') {
        // El concentrador pide al simulador de este SCADA el bloque del laboratorio: la demostración no lo tiene
        this._send({ t: 'read_res', id: d.id, ok: false, error: 'La demostración del SCADA no simula el laboratorio; use el gemelo con los PLC virtuales' });
      } else if (d.t === 'write_req') {
        // El concentrador reenvía a este SCADA las órdenes de otros clientes mientras simula
        const done = (ok, error) => this._send({ t: 'write_res', id: d.id, ok, error });
        if (!this.onWriteRequest) return done(false, 'Sin simulador');
        Promise.resolve(this.onWriteRequest(d.offset, d.values)).then(() => done(true), e => done(false, e.message));
      } else if (d.t === 'mqtt_tomar_mando_res') {
        const p = this._tomar;
        this._tomar = null;
        if (p) d.ok ? p.resolve(true) : p.reject(new Error(d.error || 'La planta no dio el mando'));
      } else if (d.t === 'prueba') {
        if (this.onPrueba) this.onPrueba(d.paso);
      } else if (d.t === 'source_off') {
        if (this.onSourceOff) this.onSourceOff(d.motivo || '');
      } else if (d.t === 'panel') {
        // Botón del tablero del gemelo (ST2_SB1_Marcha, ST2_QS_Emergencia...): on = pulsado o enclavado
        if (this.onPanel) this.onPanel(d.id, !!d.on);
      }
    }

    // Misma firma que ModbusClient.writeMultiple
    writeMultiple(offset, values) {
      return new Promise((resolve, reject) => {
        if (!this.open) return reject(new Error('Sin conexión con el concentrador'));
        const id = ++this.nextId;
        this.pending.set(id, { resolve, reject });
        this._send({ t: 'write', id, offset, values });
        setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('El concentrador no respondió')); } }, 5000);
      });
    }

    // Lectura fuera de la imagen (bloque del laboratorio y espejo de muestras del PLC 1)
    readRegs(offset, count) {
      return new Promise((resolve, reject) => {
        if (!this.open) return reject(new Error('Sin conexión con el concentrador'));
        const id = ++this.nextId;
        this.pending.set(id, { resolve, reject });
        this._send({ t: 'read', id, offset, count });
        setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('El concentrador no respondió')); } }, 5000);
      });
    }

    // Planta por internet a través de este concentrador: "Pedir el mando" (se lo quita al que lo tenga,
    // salvo que la planta lo haya fijado a otro)
    tomarMando() {
      return new Promise((resolve, reject) => {
        if (!this.open) return reject(new Error('Sin conexión con el concentrador'));
        this._tomar = { resolve, reject };
        this._send({ t: 'mqtt_tomar_mando' });
        setTimeout(() => { if (this._tomar) { this._tomar = null; reject(new Error('La planta no respondió a tiempo')); } }, 8000);
      });
    }

    // Modo Demo: este SCADA pasa a ser la fuente de datos del concentrador
    startSim() { this._send({ t: 'source', src: 'sim' }); }
    stopSim() { this._send({ t: 'source', src: 'plc' }); }
    publishSim(img) {
      const regs = new Array(XK.model.REG_COUNT);
      for (let k = 0; k < regs.length; k++) regs[k] = img.reg(k);
      this._send({ t: 'img_in', regs });
    }
    logAlarm(e) { this._send({ t: 'alarma', alarma: e }); }

    async ports() {
      const r = await fetch('/api/puertos', { cache: 'no-store' });
      if (!r.ok) throw new Error('El concentrador no pudo listar los puertos');
      return r.json();
    }
    async connectPlc(cfg) {
      const r = await fetch('/api/conectar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    }
    async disconnectPlc() { await fetch('/api/desconectar', { method: 'POST' }); }
    // Prueba de la conexión (xk_hub/diagnostico.py): el concentrador suelta el puerto mientras dura
    async probar(puerto, esclavo) {
      const r = await fetch('/api/probar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ puerto, esclavo }) });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    }
  }

  XK.HubClient = HubClient;
})(window.XK);
