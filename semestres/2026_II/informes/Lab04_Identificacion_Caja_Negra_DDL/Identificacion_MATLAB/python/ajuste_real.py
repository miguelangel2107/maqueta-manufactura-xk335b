# Ajuste rápido con CSV REALES del laboratorio, sin MATLAB: rampa real del variador, tiempo muerto, primer orden.
#   python python/ajuste_real.py datos_lab/2026-11-07/I1.csv [--validar datos_lab/2026-11-07/V1.csv ...]
#
#   f(t)   = rampa limitada de la consigna confirmada, con pendientes de subida y bajada ajustadas (no las de la
#            cabecera: el variador real no las sigue) y retardo th_v
#   tau dv/dt = G f(t - th_m) - v0 - v          v: velocidad de la banda (mm/s) medida por cuentas
#
# f_salida se compara con su instante real de refresco (cuando cambia el valor). Si f_salida viene 10 veces más
# chica que la consigna, se corrige la escala (0x1001 en 0,1 Hz) y se avisa.
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from planta_cinta import leer_csv   # noqa: E402

DT = 0.001


def escala_f(e):
    """Factor de f_salida respecto de la consigna en régimen (1 o 10)."""
    # Confirmado en el panel el 2026-11-07: 0x1001 viene en 0,1 Hz (30 Hz se lee 3,00). Se compara el máximo de
    # cada columna para que sirva también en una rampa que no llega a la consigna (Z1).
    if e['fc'].max() < 5:
        return 1.0
    r = e['fo'].max() / e['fc'].max()
    return 10.0 if 0.06 < r < 0.14 else 1.0


def instantes_refresco(t, x):
    """Para cada muestra, el instante en que el valor leído cambió por última vez."""
    tu = np.empty_like(t)
    ult = t[0]
    for k in range(len(t)):
        if k and x[k] != x[k - 1]:
            ult = t[k]
        tu[k] = ult
    return tu


def simular(p, e):
    """p = [th_v, sube, baja, G, v0, tau, th_m]. Devuelve f fina (Hz), t fino y v media por intervalo."""
    th_v, sube, baja, G, v0, tau, th_m = p
    ts = e['ts']
    m = int(round(ts / DT))
    n = len(e['t'])
    tf = np.arange(n * m) * DT
    fc = np.repeat(e['fc'], m)
    k = np.clip(np.round((tf - th_v) / DT).astype(int), 0, len(fc) - 1)
    fc = fc[k]
    f = np.empty_like(fc)
    a = e['fo_hz'][0]
    for j in range(len(fc)):
        d = fc[j] - a
        lim = (sube if abs(fc[j]) > abs(a) else baja) * DT
        a += min(max(d, -lim), lim)
        f[j] = a
    km = np.clip(np.round((tf - th_m) / DT).astype(int), 0, len(f) - 1)
    fd = f[km]
    v = e['v'][:3].mean()
    al = 1 - np.exp(-DT / max(tau, 1e-3))
    vs = np.empty(len(fd))
    for j in range(len(fd)):
        v += (max(0.0, G * fd[j] - v0) - v) * al
        vs[j] = v
    # el intervalo que termina en la muestra k: CSV t = k Ts
    vint = np.r_[vs[:m].mean(), vs[m - 1:-1].reshape(n - 1, m).mean(1)] if n > 1 else vs[:1]
    return tf, f, vint


def costo(p, e, peso_f=2.0):
    if p[1] <= 1 or p[2] <= 1 or p[5] <= 0.003 or not (-0.05 < p[0] < 0.3) or not (-0.05 < p[6] < 0.3):
        return 1e12
    tf, f, vint = simular(p, e)
    rv = (vint - e['v'])[3:]
    idx = np.clip(np.round(e['tu'] / DT).astype(int), 0, len(f) - 1)
    rf = (f[idx] - e['fo_hz'])
    return float(np.mean(rv ** 2) + peso_f * np.mean(rf ** 2) * (np.var(e['v']) / max(np.var(e['fo_hz']), 1e-6)))


def nelder_mead(fun, x0, paso, it=1500, tol=1e-7):
    n = len(x0)
    S = [np.array(x0, float)] + [np.array(x0, float) + np.eye(n)[i] * paso[i] for i in range(n)]
    F = [fun(s) for s in S]
    for _ in range(it):
        o = np.argsort(F)
        S = [S[i] for i in o]
        F = [F[i] for i in o]
        if abs(F[-1] - F[0]) <= tol * (abs(F[0]) + 1e-12):
            break
        c = np.mean(S[:-1], axis=0)
        xr = c + (c - S[-1])
        fr = fun(xr)
        if fr < F[0]:
            xe = c + 2 * (c - S[-1])
            fe = fun(xe)
            S[-1], F[-1] = (xe, fe) if fe < fr else (xr, fr)
        elif fr < F[-2]:
            S[-1], F[-1] = xr, fr
        else:
            xc = c + 0.5 * (S[-1] - c)
            fcn = fun(xc)
            if fcn < F[-1]:
                S[-1], F[-1] = xc, fcn
            else:
                S = [S[0]] + [S[0] + 0.5 * (s - S[0]) for s in S[1:]]
                F = [F[0]] + [fun(s) for s in S[1:]]
    i = int(np.argmin(F))
    return S[i], F[i]


def preparar(ruta):
    e = leer_csv(ruta)
    e['escala'] = escala_f(e)
    e['fo_hz'] = e['fo'] * e['escala']
    e['tu'] = instantes_refresco(e['t'], e['fo'])
    return e


def metricas(p, e):
    _, _, vint = simular(p, e)
    err = vint[3:] - e['v'][3:]
    ajuste = 100 * (1 - np.linalg.norm(err) / np.linalg.norm(e['v'][3:] - e['v'][3:].mean()))
    cuentas = 100 * (vint[3:].sum() - e['v'][3:].sum()) / e['v'][3:].sum()
    return ajuste, float(np.sqrt(np.mean(err ** 2))), cuentas, vint


def ondulacion(e):
    """Frecuencia dominante de la ondulación de la velocidad en el tramo más largo a frecuencia fija."""
    fijo = np.r_[True, np.diff(e['fc']) == 0]
    tramos, ini = [], 0
    for k in range(1, len(fijo) + 1):
        if k == len(fijo) or not fijo[k]:
            tramos.append((ini, k))
            ini = k
    a, b = max(tramos, key=lambda x: x[1] - x[0])
    a += int(0.6 / e['ts'])
    if b - a < 64:
        return None
    x = e['c'][a:b] - e['c'][a:b].mean()
    F = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    fr = np.fft.rfftfreq(len(x), e['ts'])
    j = 1 + np.argmax(F[1:])
    return float(fr[j]), float(np.std(e['v'][a:b])), float(np.mean(e['v'][a:b]))


def graficar(e, p, salida, titulo):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    tf, f, vint = simular(p, e)
    fig, ax = plt.subplots(2, 1, figsize=(10, 6.5), sharex=True, gridspec_kw=dict(hspace=0.1))
    ax[0].plot(e['t'], e['v'], color='#9a9a9a', lw=0.8, label='medida (cuentas)')
    ax[0].plot(e['t'], vint, color='#2a78d6', lw=2, label='modelo')
    ax[0].set_ylabel('v banda (mm/s)')
    ax[0].set_title(titulo + ' · DATOS MEDIDOS', loc='left', fontsize=11)
    ax[0].legend(frameon=False)
    ax[1].step(e['t'], e['fc'], where='post', color='#eb6834', lw=1.2, ls='--', label='consigna confirmada')
    ax[1].plot(e['t'], e['fo_hz'], '.', color='#555555', ms=3, label='f salida leída × %g' % e['escala'])
    ax[1].plot(tf, f, color='#2a78d6', lw=1.5, label='rampa del modelo')
    ax[1].set_ylabel('f (Hz)')
    ax[1].set_xlabel('t (s)')
    ax[1].legend(frameon=False)
    for a in ax:
        a.spines[['top', 'right']].set_visible(False)
        a.grid(color='#dddddd', lw=0.5)
    fig.savefig(salida, dpi=110, bbox_inches='tight')
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv')
    ap.add_argument('--validar', nargs='*', default=[])
    a = ap.parse_args()
    e = preparar(a.csv)
    ruta = Path(a.csv)
    sal = ruta.parent / 'resultados'
    sal.mkdir(exist_ok=True)
    w = e['fc'] > 1
    print('%s: %d muestras, Ts %.0f ms. Escala de f_salida: x%g%s' % (ruta.name, len(e['t']), e['ts'] * 1e3, e['escala'],
          ' (0x1001 parece venir en 0,1 Hz)' if e['escala'] != 1 else ''))
    # Arranque: estática con las mesetas
    niveles = sorted(set(np.round(e['fc'][w], 2)))
    est = []
    for f0 in niveles:
        sel = (np.abs(e['fc'] - f0) < 0.01)
        idx = np.where(sel)[0]
        tramo = idx[int(len(idx) * 0.5):]
        est.append((f0, e['v'][tramo].mean()))
    if len(est) >= 2:
        G0 = (est[-1][1] - est[0][1]) / (est[-1][0] - est[0][0])
        v00 = G0 * est[0][0] - est[0][1]
    else:
        G0, v00 = est[0][1] / est[0][0], 0.0
    print('Mesetas (consigna, v media):', ', '.join('%.1f Hz: %.1f mm/s' % x for x in est))
    x0 = [0.03, 40.0, 40.0, G0, v00, 0.05, 0.01]
    p, J = nelder_mead(lambda q: costo(q, e), x0, [0.02, 20, 20, 0.5, 10, 0.05, 0.02])
    p, J = nelder_mead(lambda q: costo(q, e), p, [0.01, 10, 10, 0.2, 5, 0.02, 0.01])
    th_v, sube, baja, G, v0, tau, th_m = p
    aj, rmse, ctas, _ = metricas(p, e)
    k0 = int(np.argmax(np.diff(e['fp']) != 0)) + 1
    kc = k0 + int(np.argmax(np.abs(e['fc'][k0:] - e['fp'][k0]) < 0.02))
    lat = (kc - k0) * e['ts']
    on = ondulacion(e)
    print('Latencia pedido -> consigna confirmada: %.0f ms' % (lat * 1e3))
    print('Rampa real del variador: subida %.0f Hz/s, bajada %.0f Hz/s (cabecera: %.0f y %.0f Hz/s)'
          % (sube, baja, 50 / e['cab']['rampa_acel_s'], 50 / e['cab']['rampa_decel_s']))
    print('Retardo consigna -> rampa %.0f ms; rampa -> banda %.0f ms' % (th_v * 1e3, th_m * 1e3))
    print('G = %.2f mm/s por Hz (%.3f cuentas por Hz cada 10 ms), v0 = %.1f mm/s, corte en %.1f Hz, tau = %.3f s'
          % (G, G * 0.01 * e['cab'].get('cuentas_por_mm', 16.67), v0, v0 / G, tau))
    print('Ajuste en %s: %.1f %%, RMSE %.1f mm/s, cuentas acumuladas %+.2f %%' % (ruta.stem, aj, rmse, ctas))
    if on:
        print('Ondulación a frecuencia fija: %.2f Hz, desviación %.1f mm/s sobre %.0f mm/s' % on)
    I = e['I'][w]
    print('Corriente leída: %.2f a %.2f A; %d %% de las muestras en 0 (no sirve para el par hasta aclarar la escala)'
          % (I.min(), I.max(), 100 * np.mean(I == 0)))
    graficar(e, p, sal / (ruta.stem + '_ajuste_real.png'), ruta.stem)
    val = []
    for r in a.validar:
        ev = preparar(r)
        pv = np.array(p, float)
        if ev['cab'].get('rampa_acel_s', 0.1) > 0.15:      # rampa de 0,2 s o más: el variador sigue la cabecera
            pv[1] = 50.0 / ev['cab']['rampa_acel_s']
            pv[2] = 50.0 / ev['cab']['rampa_decel_s']
        ajv, rmv, cv, _ = metricas(pv, ev)
        val.append(dict(id=Path(r).stem, ajuste=ajv, rmse=rmv, cuentas_pct=cv))
        print('Validación %s: ajuste %.1f %%, RMSE %.1f mm/s, cuentas %+.2f %%' % (Path(r).stem, ajv, rmv, cv))
        graficar(ev, pv, sal / (Path(r).stem + '_validacion_real.png'), Path(r).stem + ' con el modelo de ' + ruta.stem)
    modelo = dict(medido=True, fuente=ruta.name, G=G, v0=v0, tau=tau, theta=th_v + th_m, rampa_subida_hz_s=sube,
                  rampa_bajada_hz_s=baja, lat_consigna=lat, escala_f_salida=e['escala'], ajuste=aj, cuentas_pct=ctas,
                  validacion=val, s_max=None, fa=None, fp=None, I0=None, kI=None,
                  nota='s_max, fa, fp, I0 y kI sin medir: faltan Z1, Z2, P y la escala de la corriente')
    (sal / ('modelo_real_%s.json' % ruta.stem)).write_text(json.dumps(modelo, indent=1), encoding='utf-8')
    print('Guardado:', sal / ('modelo_real_%s.json' % ruta.stem))


if __name__ == '__main__':
    main()
