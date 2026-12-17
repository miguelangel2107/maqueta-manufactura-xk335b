# Planta de referencia de la cinta para generar datos SINTÉTICOS con parámetros conocidos. No es una medida.
#
#   tau dv/dt = sat(G f(t - theta) - v, +-s_max) - v0 - d(t)
#
# v: velocidad de la banda (mm/s). f: salida del variador (Hz), con rampa. G: mm/s por Hz en sincronismo.
# s = G f - v: velocidad de deslizamiento referida a la banda, proporcional al par del motor en la zona lineal.
# v0: caída por rozamiento. d: par de carga expresado como caída de velocidad (mm/s). s_max: par máximo.
# Zona muerta: parada no arranca bajo fa; en marcha, bajo fp se queda sin par.
# Corriente: I^2 = I0^2 + (kI s)^2.
#
#   python python/planta_cinta.py datos_sinteticos      (escribe los 18 CSV del plan y verdad.json)
import csv
import json
import math
import re
import sys
from pathlib import Path

import numpy as np

VERDAD = dict(G=10.4, v0=12.0, tau=0.12, theta=0.020, fa=15.0, fp=12.0, s_max=90.0, I0=0.22, kI=0.0060,
              cuentas_mm=16.67, excentricidad=0.006, circunf_mm=157.0, lat_min=0.040, lat_max=0.060,
              tel_min=0.025, tel_max=0.035, ruido_I=0.004)

# Perturbaciones de los ensayos P: (inicio, fin, nivel en mm/s, rampa de subida en s)
PERT = {'P1': (3.0, 8.0, 8.0, 0.15), 'P2': (3.0, 8.0, 25.0, 0.15), 'P3': (3.0, 8.0, 25.0, 0.15),
        'P4': (3.0, 8.0, 25.0, 0.15), 'P5': (3.0, 8.0, 35.0, 5.0)}


def perturbacion(spec, t, rng_fase=(0.0, 0.0)):
    """Nivel con rampa de subida y soltada rápida; 8 % de vibración (rozamiento irregular)."""
    if spec is None:
        return 0.0
    ini, fin, niv, sube = spec
    if t < ini or t > fin:
        return 0.0
    b = min(1.0, (t - ini) / max(sube, 1e-3))
    return niv * b * (1.0 + 0.08 * math.sin(2 * math.pi * 4.3 * t + rng_fase[0]) + 0.05 * math.sin(2 * math.pi * 11.0 * t + rng_fase[1]))


class Planta:
    """Motor y banda. Paso fijo dt. `avanzar(f_salida, d)` devuelve la velocidad. Se usa en lazo cerrado también."""

    def __init__(self, p=None, dt=0.001, v_ini=0.0, f_ini=0.0):
        self.p = dict(VERDAD if p is None else p)
        self.dt = dt
        self.v = v_ini
        self.n_ret = max(1, int(round(self.p['theta'] / dt)))
        self.ret = [f_ini] * self.n_ret
        self.i_ret = 0
        self.s = 0.0

    def avanzar(self, f, d=0.0):
        p = self.p
        fd = self.ret[self.i_ret]
        self.ret[self.i_ret] = f
        self.i_ret = (self.i_ret + 1) % self.n_ret
        parada = self.v <= 1e-6
        if (parada and abs(fd) < p['fa']) or (not parada and abs(fd) < p['fp']):
            self.s = 0.0                      # sin par útil
        else:
            self.s = max(-p['s_max'], min(p['s_max'], p['G'] * fd - self.v))
        par = self.s - p['v0'] - d
        if self.v <= 1e-6 and par <= 0:
            self.v = 0.0
            return self.v
        # tau dv/dt = G f - v - v0 - d cuando no satura; exacto para el tramo lineal, Euler al saturar
        self.v = max(0.0, self.v + self.dt / p['tau'] * par)
        return self.v

    def corriente(self, f):
        p = self.p
        return 0.0 if abs(f) < 0.5 else math.hypot(p['I0'], p['kI'] * self.s)


class Variador:
    """Frecuencia de salida con rampa: 50 Hz / t_rampa."""

    def __init__(self, acel=0.1, decel=0.1, f=0.0):
        self.acel, self.decel, self.f = acel, decel, f

    def avanzar(self, meta, dt):
        tr = self.acel if abs(meta) > abs(self.f) else self.decel
        paso = 50.0 * dt / tr
        self.f += max(-paso, min(paso, meta - self.f))
        return self.f


def simular_ensayo(fila, p=None, seed=1, pert=None, dt=0.001):
    """Un ensayo del plan. Devuelve las columnas del CSV del SCADA."""
    p = dict(VERDAD if p is None else p)
    rng = np.random.default_rng(seed)
    ts = fila['ts_ms'] / 1000.0
    n_pre = round(fila['pre_s'] / ts)
    n_esc = round(fila['esc_s'] / ts) if fila['tipo'] == 'vuelta' else 0
    n = round(fila['total_s'] / ts)
    f0, f1 = fila['f0'], fila['f1']
    v_ini = max(0.0, p['G'] * f0 - p['v0']) if f0 >= p['fa'] else 0.0
    pl = Planta(p, dt, v_ini, f0)
    vfd = Variador(fila['acel_s'], fila['decel_s'], f0)
    pos = 0.0
    cuentas_prev = 0
    cons = f0
    pend = []                     # (instante, frecuencia): consigna en camino por Modbus
    prox_tel = 0.0
    tel_f, tel_i = f0, 0.0
    fases = tuple(rng.uniform(0, 6.28, 2))
    t_ped_prev = f0
    filas = []
    pasos_ts = round(ts / dt)
    total_pasos = (n + 1) * pasos_ts
    for j in range(total_pasos):
        t = j * dt
        k = j // pasos_ts
        fp = f1 if (k >= n_pre and (n_esc == 0 or k < n_pre + n_esc)) else f0
        if fp != t_ped_prev:
            pend.append((t + rng.uniform(p['lat_min'], p['lat_max']), fp))
            t_ped_prev = fp
        if pend and t >= pend[0][0]:
            cons = pend.pop(0)[1]
        f = vfd.avanzar(cons, dt)
        d = perturbacion(pert, t, fases)
        v = pl.avanzar(f, d)
        vmed = v * (1.0 + p['excentricidad'] * math.sin(2 * math.pi * pos / p['circunf_mm']))
        pos += vmed * dt
        if t >= prox_tel:
            tel_f = f
            tel_i = pl.corriente(f) + float(rng.normal(0, p['ruido_I']))
            prox_tel = t + rng.uniform(p['tel_min'], p['tel_max'])
        if j > 0 and j % pasos_ts == 0:
            ks = j // pasos_ts - 1
            cu = int(math.floor(pos * p['cuentas_mm']))
            dc = cu - cuentas_prev
            cuentas_prev = cu
            fped = f1 if (ks >= n_pre and (n_esc == 0 or ks < n_pre + n_esc)) else f0
            filas.append((ks, ks * ts, fped, cons, tel_f, max(0.0, tel_i), dc, dc / ts / p['cuentas_mm'], d))
    return filas


def escribir_csv(ruta, fila, filas, p=None, extra='planta sintética, parámetros conocidos'):
    p = dict(VERDAD if p is None else p)
    ts = fila['ts_ms'] / 1000.0
    n_pre = round(fila['pre_s'] / ts)
    n_esc = round(fila['esc_s'] / ts) if fila['tipo'] == 'vuelta' else 0
    with open(ruta, 'w', newline='', encoding='utf-8') as f:
        f.write('# SINTETICO: %s. No es una medida.\n' % extra)
        f.write('# Ts_ms=%d; f0_Hz=%.2f; f1_Hz=%.2f; n_pre=%d; n_esc=%d; n_total=%d; espera_s=%.1f; rampa_acel_s=%.1f; rampa_decel_s=%.1f\n'
                % (fila['ts_ms'], fila['f0'], fila['f1'], n_pre, n_esc, len(filas), fila['espera_s'], fila['acel_s'], fila['decel_s']))
        f.write('# cuentas_por_mm=%.2f; reductor=10\n' % p['cuentas_mm'])
        f.write('k,t_s,f_pedida_Hz,f_consigna_Hz,f_salida_Hz,corriente_A,cuentas,velocidad_mm_s\n')
        for x in filas:
            f.write('%d,%.4f,%.2f,%.2f,%.2f,%.2f,%d,%.2f\n' % x[:8])


def leer_plan(ruta=None):
    ruta = ruta or Path(__file__).resolve().parents[1] / 'plan_ensayos.csv'
    plan = []
    for f in csv.DictReader(open(ruta)):
        plan.append({k: (v if k in ('id', 'grupo', 'tipo') else float(v)) for k, v in f.items()})
    return plan


def leer_csv(ruta):
    """Columnas de un CSV del SCADA y su cabecera. Velocidad con el signo normalizado a positivo."""
    cab, filas, sintetico = {}, [], False
    with open(ruta, encoding='utf-8-sig') as f:
        for lin in f:
            if lin.startswith('#'):
                sintetico |= 'SINTETICO' in lin or 'simulada' in lin
                for k, v in re.findall(r'(\w+)=([-\d.]+)', lin):
                    cab[k] = float(v)
            elif lin.strip() and not lin.startswith('k,'):
                filas.append([float(x) for x in lin.strip().split(',')[:8]])
    a = np.array(filas)
    sig = -1.0 if a[:, 6].sum() < 0 else 1.0
    return dict(cab=cab, sintetico=sintetico, t=a[:, 1], fp=a[:, 2], fc=a[:, 3], fo=a[:, 4], I=a[:, 5], c=a[:, 6] * sig,
                v=a[:, 7] * sig, ts=cab.get('Ts_ms', round((a[1, 1] - a[0, 1]) * 1000)) / 1000.0)


def generar(carpeta):
    carpeta = Path(carpeta)
    carpeta.mkdir(parents=True, exist_ok=True)
    for i, fila in enumerate(leer_plan()):
        filas = simular_ensayo(fila, seed=100 + i, pert=PERT.get(fila['id']))
        escribir_csv(carpeta / (fila['id'] + '.csv'), fila, filas)
    (carpeta / 'verdad.json').write_text(json.dumps(VERDAD, indent=1), encoding='utf-8')


if __name__ == '__main__':
    generar(sys.argv[1] if len(sys.argv) > 1 else 'datos_sinteticos')
