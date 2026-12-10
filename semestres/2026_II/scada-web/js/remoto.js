/* =============================================================================
   SCADA XK-335B - Planta por internet (MQTT por WebSocket, sin concentrador)
   El SCADA se conecta directo al broker (por defecto el publico de HiveMQ) y
   ve la planta que comparte un concentrador xk-hub en modo "planta" (puente.py):
   el mismo protocolo que el gemelo remoto, con la celda y la clave.
     xk335b/<celda>/estado  JSON retenido (en linea, fuente, mando)
     xk335b/<celda>/img     tramas binarias firmadas (imagen completa cada 2 s y
                            diferencias en medio)
     xk335b/<celda>/cmd     mandos firmados (latido, write, key)
     xk335b/<celda>/res     respuestas de la planta a cada remoto
   La clave nunca viaja: firma (HMAC-SHA256) los mandos y comprueba las tramas.
   WebCrypto necesita https (Cloudflare Pages) o localhost.
   Expone la misma forma que XK.HubClient (open, canWrite, link, stats,
   frameLog, onImage, onLink, writeMultiple...), asi el resto del SCADA lo usa
   en el modo 'hub' sin cambios.
   ============================================================================= */
'use strict';

(function (XK) {
  const BROKER = 'wss://broker.hivemq.com:8884/mqtt';
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codigo = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALFABETO[b % ALFABETO.length]).join('');
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

  // JSON con las claves ordenadas y sin espacios: el mismo texto que json.dumps(sort_keys=True,
  // separators=(',', ':'), ensure_ascii=False) del concentrador, que es lo que se firma
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }

  // ------------------------------------------------------------------ MQTT 3.1.1 sobre WebSocket
  function cadena(s) {
    const b = typeof s === 'string' ? enc.encode(s) : s;
    const o = new Uint8Array(2 + b.length);
    o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2);
    return o;
  }
  function unir(partes) {
    const n = partes.reduce((a, p) => a + p.length, 0);
    const o = new Uint8Array(n);
    let i = 0;
    partes.forEach(p => { o.set(p, i); i += p.length; });
    return o;
  }
  function paquete(tipo, flags, cuerpo) {
    const largo = [];
    let n = cuerpo.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; largo.push(d); } while (n);
    return unir([Uint8Array.of((tipo << 4) | flags), Uint8Array.from(largo), cuerpo]);
  }

  class MqttWs {
    constructor(url, clientId, onMensaje, onEstado, alConectar) {
      Object.assign(this, { url, clientId, onMensaje, onEstado, alConectar });
      this.conectado = false; this.error = ''; this.parar = false; this.ids = 0; this.buf = new Uint8Array(0);
      this.espera = 1000; this.rx = 0; this.tx = 0;
    }
    iniciar() { this.parar = false; this._abrir(); }
    detener() {
      this.parar = true;
      clearInterval(this.ping);
      if (this.ws) { try { this.ws.send(paquete(14, 0, new Uint8Array(0))); } catch (e) { /* */ } this.ws.close(); }
    }
    _estado(ok, err) { this.conectado = ok; this.error = err || ''; if (this.onEstado) this.onEstado(ok, this.error); }
    _abrir() {
      let ws;
      try { ws = new WebSocket(this.url, ['mqtt']); } catch (e) { this._estado(false, e.message); return this._reintentar(); }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        const cuerpo = unir([cadena('MQTT'), Uint8Array.of(4, 0x02, 0, 30), cadena(this.clientId)]);
        this._send(paquete(1, 0, cuerpo));
      };
      ws.onmessage = ev => { this.rx += ev.data.byteLength; this.buf = unir([this.buf, new Uint8Array(ev.data)]); this._procesar(); };
      ws.onerror = () => { this.error = 'No se pudo conectar con el broker'; };
      ws.onclose = () => {
        clearInterval(this.ping);
        const err = this.error || 'Se perdió la conexión con el broker';
        this.buf = new Uint8Array(0);
        this._estado(false, err);
        if (!this.parar) this._reintentar();
      };
    }
    _reintentar() { setTimeout(() => { if (!this.parar) this._abrir(); }, this.espera); this.espera = Math.min(this.espera * 2, 15000); }
    _send(p) { if (this.ws && this.ws.readyState === 1) { this.ws.send(p); this.tx += p.length; return true; } return false; }
    _procesar() {
      const b = this.buf;
      let i = 0;
      while (b.length - i >= 2) {
        let mult = 1, largo = 0, j = i + 1, d;
        do { if (j >= b.length) { this.buf = b.slice(i); return; } d = b[j++]; largo += (d & 127) * mult; mult *= 128; } while (d & 128);
        if (b.length < j + largo) break;
        const cab = b[i], cuerpo = b.subarray(j, j + largo);
        i = j + largo;
        const tipo = cab >> 4;
        if (tipo === 2) {                                  // CONNACK
          if (cuerpo[1] !== 0) { this.error = 'El broker rechazó la conexión (' + cuerpo[1] + ')'; this.ws.close(); return; }
          this.espera = 1000;
          this._estado(true, '');
          this.ping = setInterval(() => this._send(paquete(12, 0, new Uint8Array(0))), 15000);
          if (this.alConectar) this.alConectar();
        } else if (tipo === 3) {                           // PUBLISH
          const qos = (cab >> 1) & 3;
          const n = (cuerpo[0] << 8) | cuerpo[1];
          const topico = dec.decode(cuerpo.subarray(2, 2 + n));
          let p = 2 + n;
          if (qos) { this._send(paquete(4, 0, cuerpo.slice(p, p + 2))); p += 2; }
          try { this.onMensaje(topico, cuerpo.slice(p)); } catch (e) { console.error(e); }
        }
      }
      this.buf = b.slice(i);
    }
    publicar(topico, datos, qos) {
      if (!this.conectado) return false;
      const carga = typeof datos === 'string' ? enc.encode(datos) : datos;
      this.ids = this.ids % 65535 + 1;
      const id = qos ? Uint8Array.of(this.ids >> 8, this.ids & 255) : new Uint8Array(0);
      return this._send(paquete(3, (qos || 0) << 1, unir([cadena(topico), id, carga])));
    }
    suscribir(topico, qos) {
      this.ids = this.ids % 65535 + 1;
      return this._send(paquete(8, 2, unir([Uint8Array.of(this.ids >> 8, this.ids & 255), cadena(topico), Uint8Array.of(qos || 0)])));
    }
  }

  // ------------------------------------------------------------------ cliente remoto (forma de HubClient)
  class RemotoClient {
    constructor(cfg) {
      this.cfg = Object.assign({ broker: BROKER, nombre: 'SCADA', pedir_mando: true }, cfg);
      this.remoto = true;
      this.open = false;
      this.canWrite = false;
      this.base = 'xk335b/' + this.cfg.celda + '/';
      this.yo = codigo(8);
      this.ids = 0;
      this.esperas = new Map();
      this.regs = null;
      this.seqRx = null;
      this.planta = {};
      this.imgVisto = 0;
      this.tramas = [];
      this.rtt = null;
      this.cola = Promise.resolve();
      this.stats = { tx: 0, rx: 0, crc: 0, timeouts: 0, exceptions: 0, latency: 0, lastOk: 0, consecutiveFail: 0 };
      this.frameLog = [];
      this.link = { open: false, ok: false, port: null, error: '', src: 'plc', cfg: {}, mqtt: {} };
      this.onImage = null; this.onLink = null; this.onWriteRequest = null; this.onPanel = null;
    }

    async connect() {
      if (!crypto.subtle) {
        this.link.error = 'El navegador no permite firmar: abra la página por https (Cloudflare Pages) o localhost';
        if (this.onLink) this.onLink(this.link);
        return;
      }
      const llave = await crypto.subtle.digest('SHA-256', enc.encode('xk335b:' + this.cfg.clave));
      this.key = await crypto.subtle.importKey('raw', llave, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      this.mqtt = new MqttWs(this.cfg.broker || BROKER, 'xk335b-w-' + codigo(10),
        (t, d) => this._mensaje(t, d), (ok, err) => this._estadoBroker(ok, err), () => this._alConectar());
      this.mqtt.iniciar();
      this.latido = setInterval(() => this._latido(), 1000);
      this.revisar = setInterval(() => this._actualizarLink(), 1000);
    }

    close() {
      clearInterval(this.latido); clearInterval(this.revisar);
      if (this.mqtt) this.mqtt.detener();
      this.esperas.forEach(p => p.reject(new Error('Se cerró la conexión remota')));
      this.esperas.clear();
      this.open = false; this.canWrite = false;
    }

    async _firma(bytes) { return new Uint8Array(await crypto.subtle.sign('HMAC', this.key, bytes)).slice(0, 8); }

    _estadoBroker(ok, err) {
      this.open = ok;
      this.link.error = ok ? '' : err;
      this._actualizarLink();
    }

    _alConectar() {
      this.mqtt.suscribir(this.base + 'estado', 1);
      this.mqtt.suscribir(this.base + 'img', 0);
      this.mqtt.suscribir(this.base + 'res', 1);
      this._latido();
    }

    _mensaje(topico, datos) {
      if (topico === this.base + 'img') this.cola = this.cola.then(() => this._img(datos)).catch(e => console.error(e));
      else if (topico === this.base + 'estado') {
        try { this.planta = datos.length ? JSON.parse(dec.decode(datos)) : {}; } catch (e) { return; }
        this._actualizarLink();
      } else if (topico === this.base + 'res') this._res(datos);
    }

    async _img(d) {
      if (d.length < 20 || d[0] !== 0x58) return;
      const trama = d.subarray(0, d.length - 8);
      const f = await this._firma(trama);
      if (hex(f) !== hex(d.subarray(d.length - 8))) { this.stats.crc++; return; }
      const v = new DataView(trama.buffer, trama.byteOffset, trama.byteLength);
      const tipo = trama[1], src = trama[2], seq = v.getUint16(4), tp = v.getUint32(6), ciclo = v.getUint16(10);
      if (tipo === 1 && trama.length === 12 + 256) {
        this.regs = [];
        for (let k = 0; k < 128; k++) this.regs.push(v.getUint16(12 + 2 * k));
      } else if (tipo === 2 && this.regs && this.seqRx !== null && seq === ((this.seqRx + 1) & 0xFFFF)) {
        let j = 28;
        for (let k = 0; k < 128; k++) {
          if (trama[12 + (k >> 3)] & (1 << (k & 7))) {
            if (j + 2 > trama.length) return;
            this.regs[k] = v.getUint16(j); j += 2;
          }
        }
      } else {
        // trama perdida: se pide una completa (a lo sumo una vez por segundo)
        this.seqRx = null;
        if (Date.now() - (this.pideKey || 0) > 1000) { this.pideKey = Date.now(); this._mandar({ t: 'key' }); }
        return;
      }
      this.seqRx = seq;
      this.imgVisto = Date.now();
      this.tramas.push(this.imgVisto);
      this.stats.rx++;
      this.stats.lastOk = this.imgVisto;
      this.link.src = src ? 'sim' : 'plc';
      if (this.onImage) this.onImage(this.regs.slice(), { regs: this.regs, src: this.link.src, cycle_ms: ciclo, tp, remota: true });
    }

    async _mandar(msg) {
      if (!this.mqtt || !this.mqtt.conectado) return false;
      msg.de = this.yo; msg.id = msg.id || ++this.ids; msg.ts = Date.now();
      msg.firma = hex(await this._firma(enc.encode(canon(msg))));
      this.stats.tx++;
      return this.mqtt.publicar(this.base + 'cmd', JSON.stringify(msg), 1);
    }

    _latido() {
      this._mandar({ t: 'latido', nombre: this.cfg.nombre, quiere_mando: !!this.cfg.pedir_mando, t0: Math.round(performance.now()) });
    }

    async _res(datos) {
      let r;
      try { r = JSON.parse(dec.decode(datos)); } catch (e) { return; }
      if (!r || r.para !== this.yo) return;
      const f = r.firma;
      delete r.firma;
      if (f !== hex(await this._firma(enc.encode(canon(r))))) return;
      if (r.t === 'pong') {
        if (typeof r.t0 === 'number') {
          const rtt = Math.round(performance.now()) - r.t0;
          this.rtt = this.rtt === null ? rtt : Math.round(this.rtt * 0.7 + rtt * 0.3);
          this.stats.latency = this.rtt;
        }
        return;
      }
      const p = this.esperas.get(r.id);
      if (p) { this.esperas.delete(r.id); r.ok ? p.resolve(true) : p.reject(new Error(r.error || 'La planta rechazó el mando')); }
    }

    // Estado en la forma de link del concentrador (port = 'internet' mientras está conectado al broker)
    estado() {
      const ahora = Date.now();
      this.tramas = this.tramas.filter(t => ahora - t < 2000);
      const online = !!this.planta.online && ahora - this.imgVisto < 3000;
      return {
        modo: 'remoto', celda: this.cfg.celda, conectado: !!(this.mqtt && this.mqtt.conectado), error: this.link.error,
        planta_online: online, planta_src: this.planta.src, planta_plc: this.planta.plc_ok, planta_nombre: this.planta.nombre || '',
        tramas_s: this.tramas.length / 2, rtt_ms: this.rtt, mando: this.planta.mando === this.yo,
        mando_de: this.planta.mando_nombre, mando_permitido: this.planta.mando_remoto !== false,
        mando_fijo: !!this.planta.mando_fijo
      };
    }

    _actualizarLink() {
      const e = this.estado();
      this.canWrite = e.conectado && e.planta_online && e.mando && e.mando_permitido;
      Object.assign(this.link, { open: e.conectado, ok: e.planta_online, port: e.conectado ? 'internet' : null, mqtt: e });
      if (e.conectado && !e.planta_online) this.link.error = 'La planta «' + this.cfg.celda + '» no está en línea';
      else if (e.conectado) this.link.error = '';
      if (this.onLink) this.onLink(this.link);
    }

    // "Pedir el mando": la planta se lo quita al que lo tenga, salvo que ella lo haya fijado a otro
    tomarMando() {
      return new Promise((resolve, reject) => {
        const e = this.estado();
        if (!e.conectado) return reject(new Error('Sin conexión con el broker'));
        if (!e.planta_online) return reject(new Error('La planta no está en línea'));
        this.cfg.pedir_mando = true;
        const id = ++this.ids;
        this.esperas.set(id, { resolve, reject });
        this._mandar({ t: 'tomar_mando', id });
        setTimeout(() => { if (this.esperas.has(id)) { this.esperas.delete(id); reject(new Error('La planta no respondió a tiempo')); } }, 8000);
      });
    }

    // Misma firma que HubClient.writeMultiple: el mando viaja a la planta y espera su respuesta
    writeMultiple(offset, values) {
      return new Promise((resolve, reject) => {
        const e = this.estado();
        if (!e.conectado) return reject(new Error('Sin conexión con el broker'));
        if (!e.planta_online) return reject(new Error('La planta no está en línea'));
        if (!e.mando) return reject(new Error(e.mando_de ? 'El mando lo tiene ' + e.mando_de : 'Este equipo no tiene el mando'));
        const id = ++this.ids;
        this.esperas.set(id, { resolve, reject });
        this._mandar({ t: 'write', id, offset, values });
        setTimeout(() => { if (this.esperas.has(id)) { this.esperas.delete(id); reject(new Error('La planta no respondió a tiempo')); } }, 5000);
      });
    }

    // Lo del concentrador local que no aplica por internet
    startSim() {} stopSim() {} publishSim() {} logAlarm() {}
    async ports() { return []; }
    async connectPlc() { throw new Error('Por internet el PLC lo conecta la planta'); }
    async disconnectPlc() { this.close(); }
  }

  RemotoClient.BROKER = BROKER;
  XK.RemotoClient = RemotoClient;
  XK.remotoCanon = canon;
})(window.XK);
