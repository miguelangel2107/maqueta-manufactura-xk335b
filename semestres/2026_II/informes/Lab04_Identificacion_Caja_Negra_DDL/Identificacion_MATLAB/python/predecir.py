# Reproduce un CSV del laboratorio (o simula una perturbación) con el predictor y grafica:
#   lo medido, la predicción sin corregir, la predicción corrigiendo con su banda, y la perturbación estimada.
#
#   python python/predecir.py datos_sinteticos/P5.csv --modelo datos_sinteticos/resultados/modelo_cinta.json
#   python python/predecir.py --simular --nivel 30 --subida 4 --modelo ...
#   python python/predecir.py --evaluar datos_sinteticos --modelo ...      (tabla de avisos y errores)
#
# Mide cuánto antes avisa de verdad: un aviso cuenta si la velocidad filtrada cruza el umbral después.
import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from modelo_cinta import EntradaRampa, cargar_modelo, corregir_con_corriente, crear_predictor, ruido_medida, velocidad_estatica  # noqa: E402
from planta_cinta import PERT, escribir_csv, leer_csv, leer_plan, simular_ensayo  # noqa: E402
from ajuste_real import escala_f  # noqa: E402

COL = dict(medido='#6b6b6b', abierto='#b0700a', corrigiendo='#1f5fbf', carga='#a33a8c', limite='#c0392b', f='#2a7f6f', i='#6b4fc4')


AJUSTE = dict(sigma_d=20.0, sigma_r=20.0, tau_r=1.5, sigma_d_proy=6.0, sigma_r_proy=4.0)   # malla con datos sintéticos
AJUSTE_REAL = dict(AJUSTE, sigma_r=2.0)   # frenos reales P1 y P2 (2026-11-07): con más tendencia avisa en falso


def reproducir(e, m, horizontes=(1.0, 2.0, 3.0), usar_corriente=False, consigna_conocida=True, **aj):
    """Filtra muestra a muestra. Para cada instante guarda la proyección a cada horizonte.
    consigna_conocida: el controlador sabe qué va a pedir; si no, se supone que la consigna actual sigue."""
    aj = {**(AJUSTE if e['sintetico'] else AJUSTE_REAL), **aj}
    ts, n = e['ts'], len(e['t'])
    cab = e['cab']
    acel, decel = cab.get('rampa_acel_s', 0.1), cab.get('rampa_decel_s', 0.1)
    f_ini = e['fc'][0]
    ent = EntradaRampa(acel, decel, m['theta'], f_ini)
    ent_a = EntradaRampa(acel, decel, m['theta'], f_ini)
    v_ini = float(np.mean(e['v'][:3]))
    pr = crear_predictor(m, v_ini, ruido_v(e), **aj)
    ab = v_ini                                                     # modelo sin corregir: solo la entrada, d = 0
    x = dict(t=e['t'], v=e['v'], abierto=np.zeros(n), vhat=np.zeros(n), d=np.zeros(n), d_std=np.zeros(n), r=np.zeros(n))
    np_h = {H: int(round(H / ts)) for H in horizontes}
    x['proy'] = {H: np.full(n, np.nan) for H in horizontes}        # guardada en el instante t + H
    x['proy_std'] = {H: np.full(n, np.nan) for H in horizontes}
    x['hecha_en'] = {H: np.full(n, np.nan) for H in horizontes}    # proyección a t + H guardada en t
    x['persist'] = {H: np.full(n, np.nan) for H in horizontes}
    nmax = max(np_h.values())
    sub = max(1, int(round(ts / 0.005)))
    for k in range(n):
        dts = ts / sub
        for _ in range(sub):
            fm = ent.paso(e['fc'][k], dts)
            pr.predecir(fm, dts)
            fa = ent_a.paso(e['fc'][k], dts)
            a = np.exp(-dts / m['tau'])
            parada = ab < 2.0
            if (parada and abs(fa) < m['fa']) or (not parada and abs(fa) < m['fp']):
                s = 0.0
            else:
                s = max(-m['s_max'], min(m['s_max'], m['G'] * fa - ab))
            ab = max(0.0, ab + dts / m['tau'] * (s - m['v0'])) if not (parada and s - m['v0'] <= 0) else 0.0
        pr.corregir(e['v'][k])
        if usar_corriente:
            corregir_con_corriente(pr, m, e['I'][k], e['fo'][k])
        x['abierto'][k] = ab
        x['vhat'][k] = pr.x[0]
        x['d'][k] = pr.x[1]
        x['d_std'][k] = np.sqrt(pr.P[1, 1])
        x['r'][k] = pr.x[2]
        if k % 2 == 0 or ts >= 0.02:               # proyecta con la consigna actual sostenida
            fut = _futuro(ent, e['fc'][k:k + nmax] if consigna_conocida else [e['fc'][k]] * nmax, ts)
            med, dev, _ = pr.proyectar(fut, ts)
            for H, nh in np_h.items():
                j = k + nh
                if j < n:
                    x['proy'][H][j] = med[nh - 1]
                    x['proy_std'][H][j] = dev[nh - 1]
                    x['persist'][H][j] = pr.x[0]
                    x['hecha_en'][H][k] = med[nh - 1]
    return x


def ruido_v(e):
    """Con datos reales, la desviación de la velocidad en el primer tramo a frecuencia fija (ondulación mecánica)."""
    q = ruido_medida(e['ts'], e['cab'].get('cuentas_por_mm', 16.67))
    if e['sintetico']:
        return q
    n = max(10, min(int(1.5 / e['ts']), int(e['cab'].get('n_pre', 100))))
    return max(q, float(np.std(e['v'][3:n])))


def _futuro(ent, consignas, ts):
    copia = EntradaRampa(ent.acel, ent.decel, ent.theta, ent.f)
    copia.cola = list(ent.cola)
    fut = [copia.paso(c, ts) for c in consignas]
    return fut if len(fut) else [ent.f]


def filtrada(v, ts, ventana=0.1):
    w = max(1, int(round(ventana / ts)))
    return np.convolve(v, np.ones(w) / w, mode='full')[:len(v)]


def evaluar_aviso(e, m, x, H, umbral=0.05, t_ini_pert=None):
    """Aviso: la velocidad proyectada a H segundos cae más de `umbral` bajo la estática de la consigna.
    Cruce real: la velocidad filtrada cae más de `umbral`, sostenido 0,1 s."""
    ts = e['ts']
    ref = np.array([velocidad_estatica(m, f) for f in e['fc']])
    t = e['t']
    vf = filtrada(e['v'], ts)
    arr = int(round(0.3 / ts))
    sost = max(1, int(round(0.1 / ts)))
    valida = np.ones(len(t), bool)                 # fuera de transitorio de consigna
    cambio = np.where(np.diff(e['fc']) != 0)[0]
    for c in cambio:
        valida[c: c + int(round(1.0 / ts))] = False
    if not e['sintetico']:
        # Con datos reales el umbral no puede quedar dentro de la variación propia de la banda (3 desviaciones)
        n0 = max(10, int(1.5 / ts))
        umbral = max(umbral, 3 * float(np.std(vf[arr:n0])) / max(float(np.mean(vf[arr:n0])), 1.0))
        ref = ref * float(np.mean(vf[arr:n0])) / max(float(np.mean(ref[arr:n0])), 1.0)
    bajo_real = (vf < ref * (1 - umbral)) & valida & (t > 0.3)
    k_real = None
    for k in range(arr, len(t) - sost):
        if bajo_real[k:k + sost].all():
            k_real = k
            break
    bajo_av = (x['hecha_en'][H] < ref * (1 - umbral)) & valida & (t > 0.3)
    k_av = None
    for k in range(arr, len(t) - 3):
        if bajo_av[k:k + 3].all():
            k_av = k
            break
    r = dict(t_real=None if k_real is None else float(t[k_real]), t_aviso=None if k_av is None else float(t[k_av]), umbral=umbral)
    if k_real is not None and k_av is not None:
        r['adelanto'] = float(t[k_real] - t[k_av])
    if t_ini_pert is not None and k_av is not None:
        r['retardo_desde_inicio'] = float(t[k_av] - t_ini_pert)
    return r


def error_proyeccion(e, x, H, t_desde=0.5):
    p = x['proy'][H]
    ok = ~np.isnan(p) & (e['t'] > t_desde)
    err = p[ok] - e['v'][ok]
    per = x['persist'][H][ok] - e['v'][ok]
    dev = x['proy_std'][H][ok]
    cob = float(np.mean(np.abs(err) < 1.96 * dev)) if ok.any() else float('nan')
    return float(np.sqrt(np.mean(err ** 2))), float(np.sqrt(np.mean(per ** 2))), cob


def graficar(e, m, x, salida, titulo, H=1.0):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    aviso = ' · DATOS SINTÉTICOS' if e['sintetico'] else ' · DATOS MEDIDOS'
    t = e['t']
    fig, ax = plt.subplots(3, 1, figsize=(11, 8), sharex=True, gridspec_kw=dict(height_ratios=[3, 1.6, 1.2], hspace=0.12))
    a = ax[0]
    p, s = x['proy'][H], x['proy_std'][H]
    a.fill_between(t, p - 1.96 * s, p + 1.96 * s, color=COL['corrigiendo'], alpha=0.14, lw=0, label='banda 95 %')
    a.plot(t, e['v'], color=COL['medido'], lw=0.7, alpha=0.65, label='medido')
    a.plot(t, x['abierto'], color=COL['abierto'], lw=1.6, ls='--', label='predicción sin corregir')
    a.plot(t, p, color=COL['corrigiendo'], lw=2, label='predicción corrigiendo, hecha %g s antes' % H)
    a.set_ylabel('v banda (mm/s)')
    a.set_title(titulo + aviso, loc='left', fontsize=12)
    a.legend(loc='best', frameon=False, ncol=2, fontsize=9)
    a = ax[1]
    a.fill_between(t, x['d'] - 1.96 * x['d_std'], x['d'] + 1.96 * x['d_std'], color=COL['carga'], alpha=0.14, lw=0)
    a.plot(t, x['d'], color=COL['carga'], lw=2, label='carga estimada')
    a.axhline(m['s_max'] - m['v0'], color=COL['limite'], lw=1, ls=':', label='límite de par del modelo')
    a.set_ylabel('carga (mm/s)')
    a.legend(loc='best', frameon=False, fontsize=9)
    a = ax[2]
    a.plot(t, e['fo'] * escala_f(e), color=COL['f'], lw=1.4)
    a.set_ylabel('f salida (Hz)')
    a.set_xlabel('t (s)')
    for a in ax:
        a.spines[['top', 'right']].set_visible(False)
        a.grid(color='#dddddd', lw=0.5)
    Path(salida).parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(salida, dpi=110, bbox_inches='tight')
    plt.close(fig)


def evaluar(carpeta, m, salida):
    filas = []
    plan = leer_plan()
    for f in plan:
        ruta = Path(carpeta) / (f['id'] + '.csv')
        if not ruta.exists():
            continue
        e = leer_csv(ruta)
        x = reproducir(e, m)
        pert = PERT.get(f['id']) if e['sintetico'] else None
        fila = dict(id=f['id'], grupo=f['grupo'])
        for H in (1.0, 2.0, 3.0):
            rm, rp, cob = error_proyeccion(e, x, H)
            fila['rmse_%g' % H], fila['pers_%g' % H], fila['cob_%g' % H] = rm, rp, cob
            fila['aviso_%g' % H] = evaluar_aviso(e, m, x, H, t_ini_pert=pert[0] if pert else None)
        filas.append(fila)
    sint = all(leer_csv(Path(carpeta) / (r['id'] + '.csv'))['sintetico'] for r in filas)
    lin = ['# Predicción: ' + ('datos SINTÉTICOS, no medidos' if sint else 'datos MEDIDOS, modelo identificado con ellos'), '',
           'Error de proyección a H segundos (RMSE mm/s) frente a suponer que la velocidad no cambia (persistencia) y cobertura de la banda del 95 %.', '',
           '| Ensayo | H = 1 s | persist. | cobertura | H = 2 s | persist. | cobertura | H = 3 s | persist. | cobertura |',
           '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in filas:
        lin.append('| %s | %.1f | %.1f | %.0f %% | %.1f | %.1f | %.0f %% | %.1f | %.1f | %.0f %% |' % (
            r['id'], r['rmse_1'], r['pers_1'], 100 * r['cob_1'], r['rmse_2'], r['pers_2'], 100 * r['cob_2'], r['rmse_3'], r['pers_3'], 100 * r['cob_3']))
    lin += ['', 'Aviso: la velocidad proyectada cae más de 5 % bajo la estática. Adelanto: tiempo hasta que la velocidad filtrada cruza ese 5 %. Retardo: desde el inicio del freno, conocido solo porque el dato es sintético.', '',
            '| Ensayo | H | t cruce real (s) | t aviso (s) | adelanto (s) | retardo desde el inicio (s) |', '|---|---:|---:|---:|---:|---:|']
    falsos = 0
    for r in filas:
        for H in (1.0, 2.0, 3.0):
            a = r['aviso_%g' % H]
            if r['grupo'] == 'perturbacion':
                lin.append('| %s | %g | %s | %s | %s | %s |' % (r['id'], H, _n(a['t_real']), _n(a['t_aviso']), _n(a.get('adelanto')), _n(a.get('retardo_desde_inicio'))))
            elif r['grupo'] in ('identificacion', 'validacion', 'repetibilidad') and a['t_aviso'] is not None:
                falsos += 1
    n_sin = sum(1 for r in filas if r['grupo'] in ('identificacion', 'validacion', 'repetibilidad')) * 3
    lin += ['', 'Avisos falsos en ensayos sin freno: %d de %d combinaciones ensayo-horizonte.' % (falsos, n_sin)]
    salida = Path(salida) / ('prediccion_sintetica.md' if sint else 'prediccion_real.md')
    Path(salida).parent.mkdir(parents=True, exist_ok=True)
    Path(salida).write_text('\n'.join(lin) + '\n', encoding='utf-8')
    print('\n'.join(lin))
    return filas


def _n(v):
    return '—' if v is None else '%.2f' % v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv', nargs='?')
    ap.add_argument('--modelo', required=True)
    ap.add_argument('--salida', default='resultados')
    ap.add_argument('--simular', action='store_true')
    ap.add_argument('--nivel', type=float, default=25.0)
    ap.add_argument('--subida', type=float, default=0.15)
    ap.add_argument('--f', type=float, default=30.0)
    ap.add_argument('--evaluar')
    ap.add_argument('--horizonte', type=float, default=1.0)
    a = ap.parse_args()
    m = cargar_modelo(a.modelo)
    if a.evaluar:
        evaluar(a.evaluar, m, Path(a.salida))
        return 0
    if a.simular:
        fila = dict(id='SIM', ts_ms=20.0, f0=a.f, f1=a.f, tipo='escalon', espera_s=2, pre_s=6, esc_s=0, total_s=12, acel_s=0.1, decel_s=0.1)
        filas = simular_ensayo(fila, seed=7, pert=(3.0, 8.0, a.nivel, a.subida))
        ruta = Path(a.salida) / 'simulado.csv'
        ruta.parent.mkdir(parents=True, exist_ok=True)
        escribir_csv(ruta, fila, filas)
    else:
        ruta = Path(a.csv)
    e = leer_csv(ruta)
    x = reproducir(e, m, horizontes=sorted({1.0, 2.0, 3.0, a.horizonte}))
    salida = Path(a.salida) / (ruta.stem + '_prediccion.png')
    graficar(e, m, x, salida, 'Cinta: ' + ruta.stem, a.horizonte)
    for H in (1.0, 2.0, 3.0):
        rm, rp, cob = error_proyeccion(e, x, H)
        print('H = %g s: RMSE %.1f mm/s, persistencia %.1f, cobertura de la banda %.0f %%, aviso %s' % (H, rm, rp, 100 * cob, evaluar_aviso(e, m, x, H)))
    print('gráfica:', salida)
    return 0


if __name__ == '__main__':
    sys.exit(main())
