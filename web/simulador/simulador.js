/* Simulador 3D de la planta XK-335B.
   Usa el modelo del gemelo (planta.glb, el mismo del SCADA y de Godot) y anima la secuencia de una pieza:
   Alimentación → Transporte → Ensamblaje → Procesamiento (no las negras) → Selección.
   Es una animación de la secuencia, no ejecuta los programas del PLC. */
import * as T from './three/three.module.min.js';
import { GLTFLoader } from './three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from './three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from './three/addons/environments/RoomEnvironment.js';

const $ = s => document.querySelector(s);

// ---------------------------------------------------------------- datos de la planta
// [mecanismo, nombre, reposo, activo, tiempo de carrera (s)] (carreras del gemelo; mandan las calibradas del modelo)
const CILINDROS = [
  ['ALI_Empujador_mm', 'Empujador', 70, 0, 0.5],
  ['ALI_Sujetador_mm', 'Sujetador', 30, 0, 0.25],
  ['TRA_Elevacion_mm', 'Elevación', 0, 40, 0.3],
  ['TRA_Giro_del_brazo_grados', 'Giro', 0, 90, 0.5],
  ['TRA_Brazo_adelante_atras_mm', 'Brazo', 0, 80, 0.3],
  ['TRA_Pinza_grados', 'Pinza', 28, 0, 0.15],
  ['ENS_Cilindro_de_material_1_mm', 'Retenedor', 50, 0, 0.2],
  ['ENS_Cilindro_de_material_2_mm', 'Liberador', 0, 50, 0.2],
  ['ENS_Mesa_giratoria_grados', 'Mesa giratoria', 0, 180, 0.6],
  ['ENS_Brazo_adelante_atras_mm', 'Brazo', 0, 93, 0.3],
  ['ENS_Brazo_arriba_abajo_mm', 'Bajar brazo', 0, 60.5, 0.3],
  ['ENS_Pinza_mm', 'Pinza', 0, 5, 0.12],
  ['PRO_Pinza_mm', 'Pinza', 0, 4.2, 0.15],
  ['PRO_Mesa_deslizante_mm', 'Mesa', 0, 91.2, 0.35],
  ['PRO_Prensa_mm', 'Prensa', 30, 0, 0.35],
  ['CLA_Empujador_1_mm', 'Desviador 1', 70, 0, 0.2],
  ['CLA_Empujador_2_mm', 'Desviador 2', 70, 0, 0.2],
  ['CLA_Empujador_3_mm', 'Desviador 3', 70, 0, 0.2]
];
const UNIDADES = [
  ['TRA', 'Transporte'], ['ALI', 'Alimentación'], ['PRO', 'Procesamiento'], ['ENS', 'Ensamblaje'], ['CLA', 'Selección']
];
const ESTACION = { ALI: 2, PRO: 4, ENS: 3, CLA: 5 };          // número de la estación de cada cota del carro
const CARRO = 'TRA_Carro_mm';
const V_CARRO = 220;                                        // mm/s
const V_CINTA = 0.12;                                       // m/s
const TIPOS = {
  metal: { nombre: 'metálica', color: 0xc9ccd2, metal: 0.85, rough: 0.25, rampa: 1 },
  blanca: { nombre: 'de plástico blanco', color: 0xf3f4f6, metal: 0, rough: 0.5, rampa: 2 },
  negra: { nombre: 'de plástico negro', color: 0x1c1c1f, metal: 0, rough: 0.55, rampa: 3 }
};
// Materiales del modelo (los mismos que ajustan el gemelo y el SCADA)
const MATS = {
  aluminio: [0xbdbfc4, 0.6, 0.35], aluminio_osc: [0x73787f, 0.5, 0.4], anodizado: [0x6b8fc7, 0.4, 0.35],
  cromo: [0xe0e3e8, 0.8, 0.15], acero: [0x9a9ca1, 0.7, 0.3], negro: [0x121214, 0.1, 0.6], goma: [0x0d0d0d, 0, 0.85],
  azul_racor: [0x1a59d9, 0, 0.4], naranja: [0xf2731a, 0, 0.45], verde: [0x269933, 0, 0.45], mesa: [0x474d57, 0.3, 0.55],
  tablero: [0xccd1d6, 0.5, 0.4], bronce: [0xcc944d, 0.7, 0.3], amarillo: [0xf2bf0d, 0, 0.45]
};
const Y = new T.Vector3(0, 1, 0);

// ---------------------------------------------------------------- estado de la simulación
const S = {
  t: 0, vel: 1, pausa: false, gen: 0, corriendo: false, continuo: false,
  objetivo: {}, valores: {}, velocidad: {}, esperas: [], tweens: [],
  piezas: [], cuenta: { total: 0, 1: 0, 2: 0, 3: 0 }, registro: 0
};
let P = null;          // la planta cargada
let sucio = true;

class Cancelado extends Error {}

// Promesa que se cumple cuando cond() es verdadera (se revisa en cada cuadro)
function hasta(cond) {
  const g = S.gen;
  return new Promise((ok, mal) => S.esperas.push({ cond, ok, mal, g }));
}
const esperar = s => { const fin = S.t + s; return hasta(() => S.t >= fin); };
function mover(prop, valor) {
  if (!P.mecs[prop]) return Promise.resolve();
  S.objetivo[prop] = valor;
  return hasta(() => S.valores[prop] === valor);
}
const cil = prop => P.cil.find(c => c.prop === prop);
const activar = prop => mover(prop, cil(prop).activo);
const reposar = prop => mover(prop, cil(prop).reposo);
const carroA = u => mover(CARRO, +P.datos.cotas_carro[ESTACION[u]]);

// ---------------------------------------------------------------- modelo
function poner(prop, v) {
  S.valores[prop] = v;
  for (const m of P.mecs[prop] || []) {
    const d = (v - m.p0) * m.c;
    if (m.tipo === 'lin') { m.node.position.set(0, d, 0); m.node.quaternion.identity(); }
    else { m.node.position.set(0, 0, 0); m.node.quaternion.setFromAxisAngle(Y, d); }
  }
  sucio = true;
}

async function cargar() {
  const gltf = await new GLTFLoader().loadAsync('web/simulador/planta.glb', e => {
    if (e.lengthComputable) $('#estado').textContent = `Cargando el modelo 3D… ${Math.round(e.loaded / e.total * 100)} %`;
  });
  const raiz = gltf.scene;
  raiz.updateMatrixWorld(true);
  const p = { raiz, mecs: {}, puntos: {}, unidades: {}, datos: {}, eslabones: [] };
  const mats = {};
  raiz.traverse(n => {
    const nombre = n.name || '';
    for (const [u] of UNIDADES) if (nombre.startsWith(u + '_Ensamble_Unidad')) p.unidades[u] = n;
    if (nombre.startsWith('PT_')) p.puntos[nombre] = n;
    const ex = n.userData || {};
    if (ex.xk_mec) (p.mecs[ex.xk_mec.prop] = p.mecs[ex.xk_mec.prop] || []).push({ node: n, tipo: ex.xk_mec.tipo, p0: +ex.xk_mec.p0, c: +ex.xk_mec.c });
    if (ex.xk_cadena) p.eslabones.push({ node: n, s: ex.xk_cadena.i !== undefined ? (ex.xk_cadena.i - 1) * 0.030 : (ex.xk_cadena.t === 2 ? -0.030 : 1.5) });
    if (ex.xk_datos) p.datos = ex.xk_datos;
    if (n.isMesh) {
      const lista = Array.isArray(n.material) ? n.material : [n.material];
      const nuevos = lista.map(m => {
        const nm = ((m && m.name) || '').replace(/^XK_/, '');
        if (mats[nm]) return mats[nm];
        let r = m;
        if (nm === 'acrilico') r = new T.MeshStandardMaterial({ color: 0xb3d9ff, transparent: true, opacity: 0.28, depthWrite: false, side: T.DoubleSide, roughness: 0.1 });
        else if (MATS[nm]) r = new T.MeshStandardMaterial({ color: MATS[nm][0], metalness: MATS[nm][1], roughness: MATS[nm][2] });
        mats[nm] = r;
        return r;
      });
      n.material = Array.isArray(n.material) ? nuevos : nuevos[0];
    }
  });
  const cal = p.datos.carreras || {};
  p.cil = CILINDROS.filter(c => p.mecs[c[0]]).map(c => {
    const k = cal[c[0]] || {};
    return { prop: c[0], nombre: c[1], reposo: k.reposo !== undefined ? +k.reposo : c[2], activo: k.activo !== undefined ? +k.activo : c[3], t: c[4] };
  });
  return p;
}

// Cadena portacables (como en el SCADA): cada eslabón sigue el camino según la posición del carro
function prepararCadena() {
  const cd = P.datos.cadena || {};
  P.cad = { r: +(cd.radio || 0.065), x0: +(cd.x0 || -0.3888), y0: +(cd.z_bajo || 0.7438), st: +(cd.s_terminal || 1.5), x: NaN };
  let xm0 = 0;
  for (const e of P.eslabones) {
    e.rest = e.node.matrixWorld.clone();
    if (e.s > 1.49) xm0 = new T.Vector3().setFromMatrixPosition(e.rest).x;
  }
  for (const e of P.eslabones) {
    const pos = new T.Vector3().setFromMatrixPosition(e.rest);
    e.z = pos.z;
    const a = camino(e.s, xm0)[1];
    e.rest = new T.Matrix4().makeRotationZ(-a).multiply(e.rest.clone().setPosition(0, 0, 0));
  }
}
function camino(s, xm) {
  const { r, x0, y0, st } = P.cad;
  const xb = (st - Math.PI * r + x0 + xm) / 2;
  const sb = xb - x0;
  if (s <= sb) return [x0 + s, y0, 0];
  if (s <= sb + Math.PI * r) { const a = (s - sb) / r; return [xb + r * Math.sin(a), y0 + r - r * Math.cos(a), a]; }
  return [xb - (s - sb - Math.PI * r), y0 + 2 * r, Math.PI];
}
function moverCadena() {
  const pt = P.puntos.PT_TRA_Cadena;
  if (!pt || !P.eslabones.length) return;
  const xm = new T.Vector3().setFromMatrixPosition(pt.matrixWorld).x;
  if (Math.abs(xm - P.cad.x) < 1e-5) return;
  P.cad.x = xm;
  const m = new T.Matrix4(), inv = new T.Matrix4();
  for (const e of P.eslabones) {
    const c = camino(e.s, xm);
    m.makeRotationZ(c[2]).setPosition(c[0], c[1], e.z).multiply(e.rest);
    inv.copy(e.node.parent.matrixWorld).invert();
    e.node.matrix.multiplyMatrices(inv, m);
    e.node.matrix.decompose(e.node.position, e.node.quaternion, e.node.scale);
  }
}

// ---------------------------------------------------------------- piezas
function nuevaPieza(tipo) {
  const d = P.datos.piezas || {};
  const od = +(d.base_od || 0.0306), alto = +(d.base_alto || 0.038);
  const k = TIPOS[tipo];
  const g = new T.Group();
  const cuerpo = new T.Mesh(new T.CylinderGeometry(od / 2, od / 2, alto, 40),
    new T.MeshStandardMaterial({ color: k.color, metalness: k.metal, roughness: k.rough }));
  cuerpo.position.y = alto / 2;
  g.add(cuerpo);
  const hueco = new T.Mesh(new T.CircleGeometry(+(d.base_id || 0.0266) / 2, 32),
    new T.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }));
  hueco.rotation.x = -Math.PI / 2;
  hueco.position.y = alto + 0.0003;
  g.add(hueco);
  g.userData = { tipo, alto };
  P.raiz.add(g);
  S.piezas.push(g);
  return g;
}
function nuevoNucleo() {
  const d = P.datos.piezas || {};
  const n = new T.Mesh(new T.CylinderGeometry(+(d.nucleo_d || 0.021) / 2, +(d.nucleo_d || 0.021) / 2, +(d.nucleo_alto || 0.022), 32),
    new T.MeshStandardMaterial({ color: 0xd4a73a, metalness: 0.7, roughness: 0.3 }));
  n.geometry.translate(0, +(d.nucleo_alto || 0.022) / 2, 0);
  P.raiz.add(n);
  S.piezas.push(n);
  return n;
}
const mundo = nombre => { P.raiz.updateMatrixWorld(true); return P.puntos[nombre].getWorldPosition(new T.Vector3()); };
// Deja el objeto en un punto del modelo y lo cuelga de él (se mueve con su mecanismo)
function colocar(obj, punto, dy = 0) {
  P.raiz.updateMatrixWorld(true);
  P.raiz.attach(obj);
  const w = mundo(punto);
  obj.position.copy(P.raiz.worldToLocal(w.add(new T.Vector3(0, dy, 0))));
  obj.quaternion.identity();
  obj.updateMatrixWorld(true);
  P.puntos[punto].attach(obj);
  sucio = true;
}
// Lleva el objeto en línea recta hasta un punto, a v m/s
function desplazar(obj, punto, v = V_CINTA, dy = 0) {
  P.raiz.updateMatrixWorld(true);
  P.raiz.attach(obj);
  const desde = obj.position.clone();
  const hastaP = P.raiz.worldToLocal(mundo(punto).add(new T.Vector3(0, dy, 0)));
  const tw = { obj, desde, hasta: hastaP, dur: Math.max(desde.distanceTo(hastaP) / v, 0.05), t: 0, fin: false };
  S.tweens.push(tw);
  return hasta(() => tw.fin);
}

// ---------------------------------------------------------------- secuencia
const EST_ACT = {};
function paso(texto, unidad) {
  $('#pasoActual').textContent = texto;
  if (unidad) marcarUnidad(unidad);
  const li = document.createElement('li');
  li.textContent = texto;
  $('#registro').appendChild(li);
  S.registro++;
  while ($('#registro').children.length > 60) $('#registro').firstChild.remove();
}
function marcarUnidad(u) {
  for (const k in EST_ACT) EST_ACT[k].classList.toggle('activa', k === u);
}

async function bajarYTomar(pieza) {
  await activar('TRA_Brazo_adelante_atras_mm');
  await activar('TRA_Elevacion_mm');
  await activar('TRA_Pinza_grados');
  colocar(pieza, 'PT_TRA_Pinza', -pieza.userData.alto / 2);
  await reposar('TRA_Elevacion_mm');
  await reposar('TRA_Brazo_adelante_atras_mm');
}
async function bajarYDejar(pieza, punto) {
  await activar('TRA_Brazo_adelante_atras_mm');
  await activar('TRA_Elevacion_mm');
  await reposar('TRA_Pinza_grados');
  colocar(pieza, punto);
  await reposar('TRA_Elevacion_mm');
  await reposar('TRA_Brazo_adelante_atras_mm');
}

async function ciclo(tipo) {
  const k = TIPOS[tipo];
  // Alimentación
  paso(`Alimentación: el empujador saca una pieza ${k.nombre} del silo`, 'ALI');
  const pieza = nuevaPieza(tipo);
  colocar(pieza, 'PT_ALI_Silo');
  await Promise.all([carroA('ALI'), reposar('TRA_Giro_del_brazo_grados')]);
  await activar('ALI_Empujador_mm');
  await desplazar(pieza, 'PT_ALI_Cuna', 0.15);
  colocar(pieza, 'PT_ALI_Cuna');
  await reposar('ALI_Empujador_mm');
  await activar('ALI_Sujetador_mm');
  // Transporte la recoge
  paso('Transporte: el carro toma la pieza en Alimentación', 'TRA');
  await reposar('ALI_Sujetador_mm');
  await bajarYTomar(pieza);
  // Ensamblaje
  paso('Transporte: lleva la pieza a Ensamblaje', 'TRA');
  await carroA('ENS');
  await bajarYDejar(pieza, 'PT_ENS_Nido');
  paso('Ensamblaje: el silo de núcleos suelta uno sobre la mesa giratoria', 'ENS');
  const nucleo = nuevoNucleo();
  colocar(nucleo, 'PT_ENS_Silo');
  await activar('ENS_Cilindro_de_material_2_mm');
  await desplazar(nucleo, 'PT_ENS_Plato_A', 0.2);
  colocar(nucleo, 'PT_ENS_Plato_A');
  await reposar('ENS_Cilindro_de_material_2_mm');
  paso('Ensamblaje: la mesa gira el núcleo hacia el brazo', 'ENS');
  await activar('ENS_Mesa_giratoria_grados');
  paso('Ensamblaje: el brazo toma el núcleo y lo coloca en la pieza', 'ENS');
  await activar('ENS_Brazo_arriba_abajo_mm');
  await activar('ENS_Pinza_mm');
  colocar(nucleo, 'PT_ENS_Pinza', -0.011);
  await reposar('ENS_Brazo_arriba_abajo_mm');
  await activar('ENS_Brazo_adelante_atras_mm');
  await activar('ENS_Brazo_arriba_abajo_mm');
  await reposar('ENS_Pinza_mm');
  P.raiz.attach(nucleo);
  nucleo.position.set(0, pieza.userData.alto - 0.016, 0);
  pieza.add(nucleo);
  nucleo.position.set(0, pieza.userData.alto - 0.016, 0);
  nucleo.quaternion.identity();
  await reposar('ENS_Brazo_arriba_abajo_mm');
  await Promise.all([reposar('ENS_Brazo_adelante_atras_mm'), reposar('ENS_Mesa_giratoria_grados')]);
  paso('Transporte: toma la pieza ensamblada', 'TRA');
  await bajarYTomar(pieza);
  // Procesamiento (las negras no pasan por la prensa)
  if (tipo !== 'negra') {
    paso('Transporte: lleva la pieza a Procesamiento', 'TRA');
    await carroA('PRO');
    await bajarYDejar(pieza, 'PT_PRO_Asiento');
    paso('Procesamiento: la pinza sujeta la pieza y la mesa la lleva a la prensa', 'PRO');
    await activar('PRO_Pinza_mm');
    await activar('PRO_Mesa_deslizante_mm');
    paso('Procesamiento: prensado', 'PRO');
    await activar('PRO_Prensa_mm');
    await esperar(0.4);
    await reposar('PRO_Prensa_mm');
    await reposar('PRO_Mesa_deslizante_mm');
    await reposar('PRO_Pinza_mm');
    paso('Transporte: toma la pieza prensada', 'TRA');
    await bajarYTomar(pieza);
  } else {
    paso('La pieza es negra: no pasa por la prensa', 'TRA');
  }
  // Selección
  paso('Transporte: lleva la pieza a Selección y la deja en la cinta', 'TRA');
  await carroA('CLA');
  await activar('TRA_Giro_del_brazo_grados');
  await bajarYDejar(pieza, 'PT_CLA_Entrada');
  const vuelta = (async () => { await reposar('TRA_Giro_del_brazo_grados'); await carroA('ALI'); })();
  paso(`Selección: la cinta lleva la pieza al desviador ${k.rampa}`, 'CLA');
  await desplazar(pieza, `PT_CLA_Desv_${k.rampa}`);
  paso(`Selección: el desviador ${k.rampa} la empuja a la rampa ${k.rampa}`, 'CLA');
  await activar(`CLA_Empujador_${k.rampa}_mm`);
  await desplazar(pieza, `PT_CLA_Carril_${k.rampa}`, 0.25);
  await reposar(`CLA_Empujador_${k.rampa}_mm`);
  S.cuenta.total++;
  S.cuenta[k.rampa]++;
  pintarContadores();
  paso(`Pieza ${k.nombre} clasificada en la rampa ${k.rampa}`, 'CLA');
  await vuelta;
  // las piezas viejas se quitan de la rampa
  setTimeout(() => quitar(pieza), 1500);
}

function quitar(obj) {
  obj.removeFromParent();
  S.piezas = S.piezas.filter(p => p !== obj && p.parent !== obj);
  sucio = true;
}

function elegirTipo() {
  const v = $('#tipo').value;
  return v === 'azar' ? ['metal', 'blanca', 'negra'][Math.floor(Math.random() * 3)] : v;
}

async function correr(continuo) {
  if (S.corriendo) return;
  S.corriendo = true;
  S.continuo = continuo;
  S.pausa = false;
  botones();
  try {
    do { await ciclo(elegirTipo()); } while (S.continuo);
    paso('Ciclo terminado');
    marcarUnidad(null);
  } catch (e) {
    if (!(e instanceof Cancelado)) { console.error(e); paso('Error en la simulación: ' + e.message); }
  }
  S.corriendo = false;
  S.continuo = false;
  botones();
}

function reiniciar() {
  S.gen++;
  for (const e of S.esperas) e.mal(new Cancelado());
  S.esperas = [];
  S.tweens = [];
  S.corriendo = false;
  S.continuo = false;
  S.pausa = false;
  for (const p of S.piezas) p.removeFromParent();
  S.piezas = [];
  for (const c of P.cil) { poner(c.prop, c.reposo); S.objetivo[c.prop] = c.reposo; }
  const a = +P.datos.cotas_carro[2];
  poner(CARRO, a); S.objetivo[CARRO] = a;
  $('#pasoActual').textContent = '';
  marcarUnidad(null);
  botones();
  pintarManual();
}

// ---------------------------------------------------------------- interfaz
function botones() {
  $('#btnCiclo').disabled = S.corriendo;
  $('#btnContinuo').disabled = S.corriendo;
  $('#btnPausa').disabled = !S.corriendo;
  $('#btnPausa').textContent = S.pausa ? '▶ Seguir' : '❚❚ Pausa';
  $('#btnContinuo').textContent = '⟳ Continuo';
  $('#manual').classList.toggle('bloqueado', S.corriendo);
}

function pintarContadores() {
  $('#contadores').innerHTML = [['total', 'Total'], [1, 'Rampa 1'], [2, 'Rampa 2'], [3, 'Rampa 3']]
    .map(([k, t]) => `<div><b>${S.cuenta[k]}</b><span>${t}</span></div>`).join('');
}

function pintarUnidades() {
  const ul = $('#unidades');
  ul.innerHTML = '';
  for (const [u, nombre] of UNIDADES) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="led"></span>${nombre}${u === 'TRA' ? '<small id="carroMm"></small>' : ''}`;
    ul.appendChild(li);
    EST_ACT[u] = li;
  }
}

function pintarManual() {
  const cont = $('#manual');
  cont.innerHTML = '';
  const grupo = (titulo, botonesG) => {
    const g = document.createElement('div');
    g.className = 'grupo';
    g.textContent = titulo;
    const f = document.createElement('div');
    f.className = 'fila';
    botonesG.forEach(b => f.appendChild(b));
    cont.append(g, f);
  };
  const boton = (texto, on, accion) => {
    const b = document.createElement('button');
    b.className = 'btn' + (on ? ' on' : '');
    b.textContent = texto;
    b.addEventListener('click', () => { accion(); setTimeout(pintarManual, 30); });
    return b;
  };
  const cotas = P.datos.cotas_carro;
  grupo('Carro', [['ALI', 'Alimentación'], ['PRO', 'Procesamiento'], ['ENS', 'Ensamblaje'], ['CLA', 'Selección']]
    .map(([u, n]) => boton(n, S.objetivo[CARRO] === +cotas[ESTACION[u]], () => { S.objetivo[CARRO] = +cotas[ESTACION[u]]; })));
  for (const [u, nombre] of UNIDADES) {
    const lista = P.cil.filter(c => c.prop.startsWith(u + '_'));
    if (!lista.length) continue;
    grupo(nombre, lista.map(c => {
      const on = S.objetivo[c.prop] === c.activo;
      return boton(c.nombre, on, () => { S.objetivo[c.prop] = on ? c.reposo : c.activo; });
    }));
  }
}

// ---------------------------------------------------------------- arranque
async function iniciar() {
  P = await cargar();
  const lienzo = $('#lienzo');
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  lienzo.prepend(renderer.domElement);
  const escena = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  escena.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
  escena.add(new T.HemisphereLight(0xffffff, 0x445566, 0.8));
  const sol = new T.DirectionalLight(0xffffff, 1.6);
  sol.position.set(1.5, 4, 2.5);
  escena.add(sol);
  escena.add(P.raiz);
  const fondo = () => {
    const oscuro = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    escena.background = new T.Color(oscuro ? 0x1b2433 : 0xe8ecf0);
    sucio = true;
  };
  fondo();
  new MutationObserver(fondo).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const camara = new T.PerspectiveCamera(40, 1, 0.02, 50);
  const controles = new OrbitControls(camara, renderer.domElement);
  controles.enableDamping = true;
  controles.dampingFactor = 0.12;
  controles.maxPolarAngle = Math.PI * 0.49;
  controles.addEventListener('change', () => { sucio = true; });

  const enfocar = objs => {
    const caja = new T.Box3();
    for (const o of [].concat(objs)) caja.union(new T.Box3().setFromObject(o));
    const c = caja.getCenter(new T.Vector3());
    const r = caja.getSize(new T.Vector3()).length() / 2;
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
    const w = lienzo.clientWidth, h = lienzo.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camara.aspect = w / h;
    camara.updateProjectionMatrix();
    sucio = true;
  };
  new ResizeObserver(tam).observe(lienzo);
  tam();

  const vistas = $('#vistas');
  const celda = Object.values(P.unidades);
  const boton = (nombre, obj) => {
    const b = document.createElement('button');
    b.className = 'btn btn-sm';
    b.textContent = nombre;
    b.addEventListener('click', () => enfocar(obj));
    vistas.appendChild(b);
  };
  boton('Toda la celda', celda.length ? celda : P.raiz);
  for (const [u, nombre] of UNIDADES) if (P.unidades[u]) boton(nombre, P.unidades[u]);

  for (const prop in P.mecs) { S.valores[prop] = P.mecs[prop][0].p0; S.objetivo[prop] = S.valores[prop]; }
  prepararCadena();
  pintarUnidades();
  pintarContadores();
  reiniciar();
  enfocar(celda.length ? celda : P.raiz);
  $('#estado').remove();

  // controles del panel
  $('#btnCiclo').addEventListener('click', () => correr(false));
  $('#btnContinuo').addEventListener('click', () => correr(true));
  $('#btnPausa').addEventListener('click', () => { S.pausa = !S.pausa; botones(); });
  $('#btnReiniciar').addEventListener('click', () => { reiniciar(); paso('Planta reiniciada'); });
  $('#vel').addEventListener('input', e => { S.vel = +e.target.value; $('#velTxt').textContent = S.vel + '×'; });

  let previo = performance.now();
  function cuadro(ahora) {
    requestAnimationFrame(cuadro);
    const real = Math.min(0.1, (ahora - previo) / 1000);
    previo = ahora;
    if (!S.pausa) {
      const dt = real * S.vel;
      S.t += dt;
      // mecanismos hacia su objetivo
      for (const c of P.cil) {
        const meta = S.objetivo[c.prop], v0 = S.valores[c.prop];
        if (meta === undefined || v0 === meta) continue;
        const d = Math.abs(c.activo - c.reposo) * dt / Math.max(c.t, 0.01);
        poner(c.prop, Math.abs(meta - v0) <= d ? meta : v0 + Math.sign(meta - v0) * d);
      }
      const mc = S.objetivo[CARRO], vc = S.valores[CARRO];
      if (mc !== undefined && mc !== vc) {
        const d = V_CARRO * dt;
        poner(CARRO, Math.abs(mc - vc) <= d ? mc : vc + Math.sign(mc - vc) * d);
      }
      // piezas que se desplazan
      for (const tw of S.tweens) {
        tw.t = Math.min(tw.dur, tw.t + dt);
        tw.obj.position.lerpVectors(tw.desde, tw.hasta, tw.t / tw.dur);
        if (tw.t >= tw.dur) tw.fin = true;
        sucio = true;
      }
      // esperas cumplidas (o canceladas por un reinicio)
      const pendientes = [];
      for (const e of S.esperas) {
        if (e.g !== S.gen) e.mal(new Cancelado());
        else if (e.cond()) e.ok();
        else pendientes.push(e);
      }
      S.esperas = pendientes;
      S.tweens = S.tweens.filter(tw => !tw.fin);
    }
    const mm = $('#carroMm');
    if (mm) mm.textContent = Math.round(S.valores[CARRO]) + ' mm';
    if (controles.update()) sucio = true;
    if (sucio) {
      P.raiz.updateMatrixWorld(true);
      moverCadena();
      renderer.render(escena, camara);
      sucio = false;
    }
  }
  requestAnimationFrame(cuadro);
  window.SIM = { S, P, poner, enfocar };     // para revisar desde la consola
}

// tema claro/oscuro, como en la página principal
$('#btnTema').addEventListener('click', () => {
  const actual = document.documentElement.dataset.theme
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const nuevo = actual === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nuevo;
  try { localStorage.setItem('tema', nuevo); } catch (e) { /* sin almacenamiento */ }
});

iniciar().catch(e => {
  console.error(e);
  $('#estado').textContent = 'No se pudo abrir el simulador 3D: ' + (e && e.message ? e.message : e);
});
