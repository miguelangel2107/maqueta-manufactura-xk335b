/* =============================================================================
   SCADA XK-335B - Planta 3D
   Visor liviano del modelo del gemelo (modelo/planta.glb, el mismo que usa Godot) con three.js, para
   el celular y el navegador. Lo mueve la misma imagen que el resto del SCADA (PLC por el concentrador,
   o la planta por internet con MQTT):
     - cada cilindro va a su extremo segun la salida de su PLC, con la velocidad del gemelo;
     - el carro, segun la posicion viva VD1126 repartida entre las cotas (VD1110..VD1122) y las del modelo;
     - la cadena portacables sigue al carro; los sensores encendidos se pintan de rojo;
     - la baliza de la planta (sobre Ensamblaje) con sus tres colores;
     - los desviadores de Seleccion, tambien con el paso del PLC 5 (su pulso casi nunca llega en la
       imagen: el PLC 5 va por PPI una vez por segundo).
   No simula piezas ni fisica: para eso esta el gemelo. three.js va en js/vendor (sirve sin internet
   con el concentrador) y se carga solo al abrir esta pagina.
   ============================================================================= */
'use strict';

(function (XK) {
  const { h, icon, cls, txt } = XK;

  // Byte de la imagen extendida donde el PLC 1 copia las E/S de cada estacion (Senales.IMAGE_BYTES)
  const IMAGE_BYTES = {
    1: { IB0: 1200, IB1: 1201, IB2: 1202, QB0: 1203, QB1: 1204 },
    2: { IB0: 1214, IB1: 1216, QB0: 1217, QB1: 1218 },
    3: { IB0: 1222, IB1: 1224, QB0: 1225, IB2: 1226, QB1: 1087 },
    4: { IB0: 1230, IB1: 1232, QB0: 1233, QB1: 1234 },
    5: { IB0: 1238, QB0: 1248 },
    6: { IB0: 1252 }
  };
  // Valor de una senal "PLC2 I0.4" o "VB1087.0"; -1 si no viaja en la imagen
  function senal(img, src) {
    let m = /^VB(\d+)\.(\d)$/.exec(src);
    if (m) return (img.vb(+m[1]) >> +m[2]) & 1;
    m = /^PLC(\d) ([IQ])(\d+)\.(\d)$/.exec(src);
    if (!m) return -1;
    const a = (IMAGE_BYTES[m[1]] || {})[m[2] + 'B' + m[3]];
    return a === undefined ? -1 : (img.vb(a) >> +m[4]) & 1;
  }

  // Cilindros: [control, senal que lo lleva a "activo" ("!" = invertida), reposo, activo, tiempo (s)].
  // Las carreras son las del gemelo (estacion_*.gd); las calibradas del modelo (XK_DATOS) mandan.
  const CILINDROS = [
    ['ALI_Empujador_mm', 'PLC2 Q0.1', 70, 0, 0.5],
    ['ALI_Sujetador_mm', 'PLC2 Q0.0', 30, 0, 0.25],
    ['PRO_Mesa_deslizante_mm', 'PLC4 Q0.2', 0, 91.2, 0.35],
    ['PRO_Prensa_mm', 'PLC4 Q0.3', 30, 0, 0.35],
    ['PRO_Pinza_mm', '!PLC4 Q0.0', 0, 4.2, 0.15],                 // Q0.0 = abierta
    ['ENS_Brazo_adelante_atras_mm', 'PLC3 Q0.5', 0, 93, 0.3],
    ['ENS_Brazo_arriba_abajo_mm', 'PLC3 Q0.4', 0, 60.5, 0.3],
    ['ENS_Pinza_mm', 'PLC3 Q0.3', 0, 5, 0.12],
    ['ENS_Mesa_giratoria_grados', 'PLC3 Q0.2', 0, 180, 0.35],
    ['ENS_Cilindro_de_material_2_mm', '!PLC3 Q0.0', 50, 0, 0.2],  // liberador
    ['ENS_Cilindro_de_material_1_mm', 'PLC3 Q0.1', 50, 0, 0.2],   // retenedor
    ['TRA_Elevacion_mm', 'PLC1 Q0.3', 0, 40, 0.3],
    ['TRA_Giro_del_brazo_grados', 'PLC1 Q0.4', 0, 90, 0.5],
    ['TRA_Brazo_adelante_atras_mm', 'PLC1 Q0.6', 0, 80, 0.3],
    ['TRA_Pinza_grados', 'PLC1 Q1.0', 28, 0, 0.15],
    ['CLA_Empujador_1_mm', 'PLC5 Q0.4', 70, 0, 0.2],
    ['CLA_Empujador_2_mm', 'PLC5 Q0.5', 70, 0, 0.2],
    ['CLA_Empujador_3_mm', 'PLC5 Q0.6', 70, 0, 0.2]
  ];
  // Sensor de cerrada de las pinzas: encendido la cierra aunque la valvula no lo diga (cerrada a mano)
  const CERRADA = { TRA_Pinza_grados: 'PLC1 I1.1', ENS_Pinza_mm: 'PLC3 I1.3' };
  // Sensores sin uso por ahora (los capacitivos de carril estan junto a la cinta en la planta)
  const SIN_USO = ['PLC1 I2.1', 'PLC1 I2.2', 'PLC1 I2.3'];
  const CARRO = 'TRA_Carro_mm';
  const ORDEN = [2, 4, 3, 5];
  const COTAS = { 2: 1110, 4: 1114, 3: 1118, 5: 1122 };
  const CARRIL_DEL_PASO = { 30: 0, 32: 0, 40: 1, 42: 1, 50: 2, 52: 2 };
  const UNIDADES = [['TRA', 'Transporte'], ['ALI', 'Alimentación'], ['PRO', 'Procesamiento'], ['ENS', 'Ensamblaje'], ['CLA', 'Selección']];
  // Materiales del modelo (colores.py), como los ajusta el gemelo
  const MATS = {
    aluminio: [0xbdbfc4, 0.6, 0.35], aluminio_osc: [0x73787f, 0.5, 0.4], anodizado: [0x6b8fc7, 0.4, 0.35],
    cromo: [0xe0e3e8, 0.8, 0.15], acero: [0x9a9ca1, 0.7, 0.3], negro: [0x121214, 0.1, 0.6], goma: [0x0d0d0d, 0, 0.85],
    azul_racor: [0x1a59d9, 0, 0.4], naranja: [0xf2731a, 0, 0.45], verde: [0x269933, 0, 0.45], mesa: [0x474d57, 0.3, 0.55],
    tablero: [0xccd1d6, 0.5, 0.4], bronce: [0xcc944d, 0.7, 0.3], amarillo: [0xf2bf0d, 0, 0.45]
  };

  const base = new URL('.', document.baseURI).href;
  let modulos = null;      // three.js y sus agregados (se cargan una vez)
  let planta = null;       // el modelo ya preparado (se reusa al volver a la pagina)

  async function cargarThree() {
    if (!modulos) {
      const T = await import(base + 'js/vendor/three/three.module.min.js');
      const [{ GLTFLoader }, { OrbitControls }, { RoomEnvironment }] = await Promise.all([
        import(base + 'js/vendor/three/addons/loaders/GLTFLoader.js'),
        import(base + 'js/vendor/three/addons/controls/OrbitControls.js'),
        import(base + 'js/vendor/three/addons/environments/RoomEnvironment.js')
      ]);
      modulos = { T, GLTFLoader, OrbitControls, RoomEnvironment };
    }
    return modulos;
  }

  // ---------------------------------------------------------------- modelo
  async function cargarPlanta(onProgress) {
    if (planta) return planta;
    const { T, GLTFLoader } = await cargarThree();
    const gltf = await new GLTFLoader().loadAsync(base + 'modelo/planta.glb', e => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    });
    const raiz = gltf.scene;
    raiz.updateMatrixWorld(true);
    const p = { T, raiz, mecs: {}, valores: {}, sensores: [], puntos: {}, unidades: {}, eslabones: [], datos: {}, baliza: [] };
    const mats = {};
    const matOn = new T.MeshStandardMaterial({ color: 0xff3322, emissive: 0xcc1100, emissiveIntensity: 0.6, roughness: 0.5 });
    p.matOn = matOn;
    raiz.traverse(n => {
      const nombre = n.name || '';
      for (const [u] of UNIDADES) if (nombre.startsWith(u + '_Ensamble_Unidad')) p.unidades[u] = n;
      if (nombre.startsWith('PT_')) p.puntos[nombre] = n;
      const ex = n.userData || {};
      if (ex.xk_mec) {
        const m = ex.xk_mec;
        (p.mecs[m.prop] = p.mecs[m.prop] || []).push({ node: n, tipo: m.tipo, p0: +m.p0, c: +m.c });
      }
      if (ex.xk_senal && !SIN_USO.includes(ex.xk_senal)) {
        const mallas = [];
        n.traverse(k => { if (k.isMesh) mallas.push([k, k.material]); });
        p.sensores.push({ src: ex.xk_senal, mallas, on: -2 });
      }
      if (ex.xk_cadena) {
        const k = ex.xk_cadena;
        p.eslabones.push({ node: n, s: k.i !== undefined ? (k.i - 1) * 0.030 : (k.t === 2 ? -0.030 : 1.5) });
      }
      if (ex.xk_datos) p.datos = ex.xk_datos;
      // materiales del gemelo (sin el entorno el metal del .glb se veia negro)
      if (n.isMesh) {
        const lista = Array.isArray(n.material) ? n.material : [n.material];
        const nuevos = lista.map(m => {
          const nm = ((m && m.name) || '').replace(/^XK_/, '');
          if (mats[nm]) return mats[nm];
          let r;
          if (nm === 'acrilico') r = new T.MeshStandardMaterial({ color: 0xb3d9ff, transparent: true, opacity: 0.28, depthWrite: false, side: T.DoubleSide, roughness: 0.1 });
          else if (MATS[nm]) r = new T.MeshStandardMaterial({ color: MATS[nm][0], metalness: MATS[nm][1], roughness: MATS[nm][2] });
          else r = m;
          mats[nm] = r;
          return r;
        });
        n.material = Array.isArray(n.material) ? nuevos : nuevos[0];
      }
    });
    for (const prop in p.mecs) p.valores[prop] = p.mecs[prop][0].p0;
    // carreras calibradas del modelo
    const cal = p.datos.carreras || {};
    p.cil = CILINDROS.filter(c => p.mecs[c[0]]).map(c => {
      const k = cal[c[0]] || {};
      return { prop: c[0], src: c[1].replace('!', ''), inv: c[1][0] === '!', reposo: k.reposo !== undefined ? +k.reposo : c[2], activo: k.activo !== undefined ? +k.activo : c[3], t: c[4] };
    });
    // Sin datos, cada cilindro en reposo (en la pose del modelo, el brazo de Transporte queda afuera de su carrera)
    for (const c of p.cil) poner(p, c.prop, c.reposo);
    prepararCadena(p);
    prepararBaliza(p);
    planta = p;
    return p;
  }

  // Cadena portacables: cada eslabon guarda su orientacion respecto al camino en el que esta armada
  function prepararCadena(p) {
    const { T } = p;
    const cd = p.datos.cadena || {};
    p.cad = { r: +(cd.radio || 0.065), x0: +(cd.x0 || -0.3888), y0: +(cd.z_bajo || 0.7438), st: +(cd.s_terminal || 1.5), x: NaN };
    let xm0 = 0;
    for (const e of p.eslabones) {
      e.rest = e.node.matrixWorld.clone();
      if (e.s > 1.49) xm0 = new T.Vector3().setFromMatrixPosition(e.rest).x;
    }
    for (const e of p.eslabones) {
      const pos = new T.Vector3().setFromMatrixPosition(e.rest);
      e.z = pos.z;
      const a = camino(p, e.s, xm0)[1];
      const sinPos = e.rest.clone().setPosition(0, 0, 0);
      e.rest = new T.Matrix4().makeRotationZ(-a).multiply(sinPos);
    }
  }

  function camino(p, s, xm) {
    const { r, x0, y0, st } = p.cad;
    const xb = (st - Math.PI * r + x0 + xm) / 2;
    const sb = xb - x0;
    if (s <= sb) return [x0 + s, y0, 0];
    if (s <= sb + Math.PI * r) { const a = (s - sb) / r; return [xb + r * Math.sin(a), y0 + r - r * Math.cos(a), a]; }
    return [xb - (s - sb - Math.PI * r), y0 + 2 * r, Math.PI];
  }

  function moverCadena(p) {
    const pt = p.puntos.PT_TRA_Cadena;
    if (!pt || !p.eslabones.length) return;
    const { T } = p;
    const xm = new T.Vector3().setFromMatrixPosition(pt.matrixWorld).x;
    if (Math.abs(xm - p.cad.x) < 1e-5) return;
    p.cad.x = xm;
    const m = new T.Matrix4(), inv = new T.Matrix4();
    for (const e of p.eslabones) {
      const c = camino(p, e.s, xm);
      m.makeRotationZ(c[2]).setPosition(c[0], c[1], e.z).multiply(e.rest);
      inv.copy(e.node.parent.matrixWorld).invert();
      e.node.matrix.multiplyMatrices(inv, m);
      e.node.matrix.decompose(e.node.position, e.node.quaternion, e.node.scale);
    }
  }

  // Baliza de la planta, como en el gemelo (EstacionEnsamblaje._baliza): la lampara del modelo (que trae la
  // pantalla verde) en gris oscuro y tres modulos en lo alto de la columna, verde abajo, ambar y roja arriba
  function prepararBaliza(p) {
    const { T, raiz } = p;
    const lamp = raiz.getObjectByName('ENS_Lampara-1');
    if (!lamp) return;
    const caja = new T.Box3().setFromObject(lamp);
    const c = caja.getCenter(new T.Vector3());
    const gris = new T.MeshStandardMaterial({ color: 0x333338, metalness: 0.3, roughness: 0.5 });
    // (el soporte y sus tornillos tambien vienen en verde)
    (raiz.getObjectByName('ENS_Lampara_Ensamble-1') || lamp).traverse(k => { if (k.isMesh) k.material = gris; });
    const h = 0.05;
    const geo = new T.CylinderGeometry(0.032, 0.032, h - 0.003, 40);
    [['VB1087.0', 0x1ad933], ['PLC3 Q0.7', 0xffb30d], ['PLC3 Q0.6', 0xf21a14]].forEach(([src, col], i) => {
      const apagado = new T.Color(col).multiplyScalar(0.4);       // (Color.darkened(0,6) del gemelo)
      const mat = new T.MeshStandardMaterial({ color: apagado, emissive: col, emissiveIntensity: 0, roughness: 0.3 });
      const mi = new T.Mesh(geo, mat);
      mi.position.set(c.x, caja.max.y - 0.007 - h * (2.5 - i), c.z);
      raiz.add(mi);
      p.baliza.push({ src, mat, col, apagado, on: null });
    });
  }

  // Un foco que titila llega muestreado (por PPI cada 0,2..1 s): con 3 cambios en 3 s se dibuja
  // titilando aqui, a 2 Hz si dos cambios llegaron a menos de 0,375 s y si no a 1 Hz (Senales.parpadeo)
  const titila = {};
  function parpadeo(src, on, ahora) {
    const d = titila[src] || (titila[src] = { v: on, t: [], sube: ahora });
    if (d.v !== on) { d.v = on; d.t.push(ahora); if (on) d.sube = ahora; }
    while (d.t.length && ahora - d.t[0] > 3000) d.t.shift();
    if (d.t.length < 3 || ahora - d.t[d.t.length - 1] > 1200) return on;
    let medio = 500;
    for (let i = 1; i < d.t.length; i++) if (d.t[i] - d.t[i - 1] < 375) medio = 250;
    return Math.floor((ahora - d.sube) / medio) % 2 === 0;
  }

  // Posicion del carro (mm del control) desde la del servo, repartida entre las cotas (EstacionTransporte)
  function mmCarro(p, img) {
    const cm = p.datos.cotas_carro || {};
    const pos = img.vd(1126);
    const nudos = ORDEN.filter(k => cm[k] !== undefined).map(k => [img.vd(COTAS[k]), +cm[k]]);
    let ok = nudos.length >= 2;
    for (let i = 1; i < nudos.length; i++) ok = ok && nudos[i][0] > nudos[i - 1][0];
    if (!ok) {
      const a = +(cm[2] || 1124), s = +(cm[5] || 108);
      return a + pos * (s - a) / 107500;
    }
    let i = 1;
    while (i < nudos.length - 1 && pos > nudos[i][0]) i++;
    const na = nudos[i - 1], nb = nudos[i];
    return na[1] + (nb[1] - na[1]) * (pos - na[0]) / (nb[0] - na[0]);
  }

  function poner(p, prop, v) {
    p.valores[prop] = v;
    for (const m of p.mecs[prop] || []) {
      const d = (v - m.p0) * m.c;
      if (m.tipo === 'lin') { m.node.position.set(0, d, 0); m.node.quaternion.identity(); }
      else { m.node.position.set(0, 0, 0); m.node.quaternion.setFromAxisAngle(Y, d); }
    }
  }
  let Y = null;

  // ---------------------------------------------------------------- pagina
  const pagina = {
    id: 'vista3d', title: 'Planta 3D', sub: 'La celda en 3D, movida por la imagen del PLC 1 (aquí o por internet)', icon: 'cube', group: 'Operación',
    mount(root, app) {
      const estado = h('div', { class: 'v3d-estado', text: 'Cargando el visor…' });
      const lienzo = h('div', { class: 'v3d-lienzo' }, [estado]);
      const nota = h('div', { class: 'v3d-nota' });
      const vistas = h('div', { class: 'btn-row v3d-vistas' });
      const marco = h('section', { class: 'card v3d-card' }, [lienzo, vistas]);
      // pantalla completa (en el iPhone no hay para un elemento: la tarjeta tapa la pagina)
      const completa = h('button', { class: 'btn sm v3d-completa', title: 'Pantalla completa', onclick: () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (marco.classList.contains('v3d-max')) cls(marco, 'v3d-max', false);
        else if (marco.requestFullscreen) marco.requestFullscreen().catch(() => cls(marco, 'v3d-max', true));
        else cls(marco, 'v3d-max', true);
      } }, [icon('expand'), 'Pantalla completa']);
      vistas.completa = completa;
      root.append(
        h('div', { class: 'page-head' }, [
          h('div', { class: 'ph-text' }, [h('h2', { text: this.title }), h('p', { text: this.sub })])
        ]),
        marco,
        h('p', { class: 'hint', text: 'Un dedo gira, dos dedos acercan o desplazan (con el ratón: arrastrar, rueda y botón derecho). Los cilindros siguen las salidas de cada PLC y los sensores encendidos se ven en rojo. Las estaciones 2 a 5 llegan por la red PPI, con hasta un segundo de atraso; el carro, al ritmo de la imagen. Sin piezas: para eso está el gemelo.' }),
        nota
      );
      iniciar(lienzo, estado, vistas, app).catch(e => {
        console.error(e);
        txt(estado, 'No se pudo abrir el visor 3D: ' + (e && e.message ? e.message : e));
      });
      return { update() {} };
    }
  };

  async function iniciar(lienzo, estado, vistas, app) {
    const { T, OrbitControls, RoomEnvironment } = await cargarThree();
    Y = Y || new T.Vector3(0, 1, 0);
    const p = await cargarPlanta(f => txt(estado, 'Cargando el modelo… ' + Math.round(f * 100) + ' %'));
    if (!lienzo.isConnected) return;
    const renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    lienzo.appendChild(renderer.domElement);
    const escena = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    escena.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
    escena.add(new T.HemisphereLight(0xffffff, 0x445566, 0.8));
    const sol = new T.DirectionalLight(0xffffff, 1.6);
    sol.position.set(1.5, 4, 2.5);
    escena.add(sol);
    escena.add(p.raiz);
    let sucio = true;
    const fondo = () => {
      const c = getComputedStyle(document.documentElement).getPropertyValue('--surface-3').trim();
      escena.background = new T.Color(c || '#e8ecf0');
      sucio = true;
    };
    fondo();
    const camara = new T.PerspectiveCamera(40, 1, 0.02, 50);
    const controles = new OrbitControls(camara, renderer.domElement);
    controles.enableDamping = true;
    controles.dampingFactor = 0.12;
    controles.maxPolarAngle = Math.PI * 0.49;
    controles.addEventListener('change', () => { sucio = true; });

    // encuadre: toda la celda o una unidad, desde el frente (donde esta el operario)
    const enfocar = objs => {
      const caja = new T.Box3();
      for (const o of [].concat(objs)) caja.union(new T.Box3().setFromObject(o));
      const c = caja.getCenter(new T.Vector3());
      const r = caja.getSize(new T.Vector3()).length() / 2;
      // de frente y un poco desde arriba; en el celular vertical, en diagonal desde Alimentacion (la celda es
      // larga: de frente quedaba como una tira)
      const vert = camara.aspect < 1;
      const fov = Math.min(camara.fov, T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(camara.fov / 2)) * camara.aspect)));
      const d = r / Math.sin(T.MathUtils.degToRad(fov / 2)) * (vert ? 0.8 : 0.95);
      const dir = (vert ? new T.Vector3(0.95, 0.85, 0.75) : new T.Vector3(0.12, 0.6, 1)).normalize();
      camara.position.copy(c).addScaledVector(dir, d);
      controles.target.copy(c);
      camara.near = Math.max(0.01, d / 200);
      camara.far = d * 20;
      camara.updateProjectionMatrix();
      controles.update();
      sucio = true;
    };
    const tam = () => {
      const w = lienzo.clientWidth, hh = lienzo.clientHeight;
      if (!w || !hh) return;
      renderer.setSize(w, hh, false);
      camara.aspect = w / hh;
      camara.updateProjectionMatrix();
      sucio = true;
    };
    const ro = new ResizeObserver(tam);
    ro.observe(lienzo);
    tam();
    vistas.innerHTML = '';
    const boton = (nombre, obj) => vistas.appendChild(h('button', { class: 'btn sm', onclick: () => enfocar(obj) }, [nombre]));
    const celda = Object.values(p.unidades);         // las cinco unidades, sin la mesa
    boton('Toda la celda', celda.length ? celda : p.raiz);
    for (const [u, nombre] of UNIDADES) if (p.unidades[u]) boton(nombre, p.unidades[u]);
    if (vistas.completa) vistas.appendChild(vistas.completa);
    enfocar(celda.length ? celda : p.raiz);
    estado.remove();

    // ---- ciclo: mecanismos hacia lo que dice la imagen; se dibuja solo si algo cambio
    const empuje = [0, 0, 0];
    let pasoCla = -1, empujado = -1;
    let previo = performance.now();
    let sinDatos = null;
    const aviso = h('div', { class: 'v3d-sin-datos', text: 'Sin datos de la planta' });
    lienzo.appendChild(aviso);
    const mo = new MutationObserver(fondo);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    function cuadro(ahora) {
      if (!lienzo.isConnected) {               // se cambio de pagina: se libera el visor
        ro.disconnect(); mo.disconnect(); controles.dispose(); pmrem.dispose(); renderer.dispose();
        escena.remove(p.raiz);
        return;
      }
      requestAnimationFrame(cuadro);
      const dt = Math.min(0.1, (ahora - previo) / 1000);
      previo = ahora;
      const img = app.img;
      const vivo = !!(img && app.lastData && Date.now() - app.lastData < 3000);
      if (sinDatos !== !vivo) { sinDatos = !vivo; cls(aviso, 'hidden', vivo); }
      if (vivo) {
        // desviadores de Seleccion por el paso del PLC 5
        const paso = img.vb(1237);
        if (paso !== pasoCla) {
          if (paso < 25) empujado = -1;
          const k = CARRIL_DEL_PASO[paso];
          if (k !== undefined && empujado !== k) { empujado = k; empuje[k] = 0.5; }
          pasoCla = paso;
        }
        for (const c of p.cil) {
          let on = senal(img, c.src) === 1;
          if (c.inv) on = !on;
          if (CERRADA[c.prop] && senal(img, CERRADA[c.prop]) === 1) on = true;
          const k = /^CLA_Empujador_(\d)/.exec(c.prop);
          if (k && empuje[+k[1] - 1] > 0) on = true;
          const meta = on ? c.activo : c.reposo;
          const v0 = p.valores[c.prop];
          if (v0 !== meta) {
            const paso = Math.abs(c.activo - c.reposo) * dt / Math.max(c.t, 0.01);
            poner(p, c.prop, Math.abs(meta - v0) <= paso ? meta : v0 + Math.sign(meta - v0) * paso);
            sucio = true;
          }
        }
        for (let i = 0; i < 3; i++) empuje[i] = Math.max(0, empuje[i] - dt);
        if (p.mecs[CARRO]) {
          const meta = mmCarro(p, img), v0 = p.valores[CARRO];
          if (Math.abs(meta - v0) > 0.05) {
            poner(p, CARRO, v0 + (meta - v0) * (1 - Math.exp(-dt * 10)));
            sucio = true;
          }
        }
        for (const s of p.sensores) {
          const v = senal(img, s.src);
          if (v !== s.on) {
            s.on = v;
            for (const [malla, orig] of s.mallas) malla.material = v === 1 ? p.matOn : orig;
            sucio = true;
          }
        }
      }
      const t = Date.now();
      for (const b of p.baliza) {
        const on = vivo && parpadeo(b.src, senal(img, b.src) === 1, t);
        if (on !== b.on) {
          b.on = on;
          b.mat.emissiveIntensity = on ? 1.6 : 0;
          if (on) b.mat.color.setHex(b.col); else b.mat.color.copy(b.apagado);
          sucio = true;
        }
      }
      if (controles.update()) sucio = true;
      if (sucio) {
        p.raiz.updateMatrixWorld(true);
        moverCadena(p);
        renderer.render(escena, camara);
        sucio = false;
      }
    }
    requestAnimationFrame(cuadro);
  }

  // despues de "Planta"
  XK.pages.splice(1, 0, pagina);
  XK.planta3d = () => planta;      // (diagnostico desde la consola)
})(window.XK);
