# Compara en simulación PI, LQG con acción integral, MPC con límites y MPC sin límites (ganancia fija) para
# mantener la velocidad de la cinta contra un freno. Dos lugares donde correrlo:
#   PLC 5:  interrupción cada 50 ms, HC0 directo, consigna por Modbus con 40 a 60 ms de latencia
#   PC:     lectura de VD1288 cada 200 ms con 100 ms de edad; consigna por PLC 1 -> PPI -> PLC 5 -> Modbus, 180 a 380 ms
#           (latencias del motor Python; se reemplazan con M1 y M2)
# La planta es la sintética de planta_cinta.py y el modelo del controlador es el identificado de ella: nada medido.
#   python python/comparar_control.py --modelo datos_sinteticos/resultados/modelo_cinta.json
import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from modelo_cinta import cargar_modelo                 # noqa: E402
from nucleo_predictor import discretizar               # noqa: E402
from planta_cinta import VERDAD, Planta, Variador      # noqa: E402

LUGARES = {
    'PLC 5': dict(Ts=0.05, lat_act=(0.04, 0.06), edad=0.0, refresco=0.0, rampa=0.5),
    'PC': dict(Ts=0.25, lat_act=(0.18, 0.38), edad=0.10, refresco=0.20, rampa=0.5),
}
F_MAX = 50.0


def dare(A, B, Q, R, n=2000):
    P = Q.copy()
    for _ in range(n):
        S = R + B.T @ P @ B
        K = np.linalg.solve(S, B.T @ P @ A)
        Pn = A.T @ P @ (A - B @ K) + Q
        if np.abs(Pn - P).max() < 1e-9 * max(1.0, np.abs(P).max()):
            P = Pn
            break
        P = Pn
    return np.linalg.solve(R + B.T @ P @ B, B.T @ P @ A), P


class Modelo:
    """Modelo discreto al periodo del controlador: x = [v, d, u_-1 .. u_-nd]; entrada en Hz, salida en mm/s."""

    def __init__(self, m, Ts, retardo):
        self.m, self.Ts = m, Ts
        self.nd = max(0, int(round(retardo / Ts)))
        Ac = np.array([[-1 / m['tau'], -1 / m['tau']], [0.0, 0.0]])
        Bc = np.array([[m['G'] / m['tau']], [0.0]])
        Ad, Bd, _ = discretizar(Ac, Bc, np.eye(2), Ts)
        n = 2 + self.nd
        A = np.zeros((n, n))
        B = np.zeros((n, 1))
        A[:2, :2] = Ad
        if self.nd:
            A[:2, 2 + self.nd - 1:2 + self.nd] = Bd
            B[2, 0] = 1.0
            for i in range(1, self.nd):
                A[2 + i, 2 + i - 1] = 1.0
        else:
            B[:2] = Bd
        self.A, self.B = A, B
        self.C = np.zeros((1, n))
        self.C[0, 0] = 1.0
        self.n = n
        # v0 está incluido en d: al estimar d se corrige solo


class Observador:
    def __init__(self, mod, sigma_d=30.0, sigma_y=4.0):
        self.mod = mod
        Q = np.zeros((mod.n, mod.n))
        Q[0, 0] = 4.0 * mod.Ts
        Q[1, 1] = sigma_d ** 2 * mod.Ts
        L, _ = dare(mod.A.T, mod.C.T, Q + 1e-6 * np.eye(mod.n), np.array([[sigma_y ** 2]]))
        self.Lk = L.T                      # ganancia en régimen, forma de predicción
        self.x = None

    def iniciar(self, v, f):
        self.x = np.zeros(self.mod.n)
        self.x[0] = v
        self.x[1] = self.mod.m['G'] * f - v   # incluye v0
        self.x[2:] = f

    def paso(self, y, u_prev):
        A, B, C = self.mod.A, self.mod.B, self.mod.C
        self.x = A @ self.x + (B * u_prev).ravel()
        self.x = self.x + (self.Lk * (y - C @ self.x)).ravel()
        return self.x


class PI:
    nombre = 'PI'

    def __init__(self, mod, lugar, retardo):
        m = mod.m
        lam = max(retardo, 0.08)
        self.Kc = m['tau'] / (m['G'] * (lam + retardo))
        self.Ti = m['tau']
        self.Ts = mod.Ts
        self.ei = None

    def iniciar(self, r, y, f):
        self.i = f
        self.ei = 0.0

    def paso(self, r, y, f_prev, lim):
        e = r - y
        p = self.Kc * e
        u = self.i + p + self.Kc * self.Ts / self.Ti * e
        ur = np.clip(u, lim[0], lim[1])
        self.i += self.Kc * self.Ts / self.Ti * e + (ur - u)   # antiwindup por retroceso
        return float(ur)


class LQG:
    """LQR sobre [v - r, integral, cadena de retardo] y Kalman en régimen."""
    nombre = 'LQG + I'

    def __init__(self, mod, lugar, retardo):
        self.mod = mod
        self.obs = Observador(mod)
        n = mod.n
        idx = [0] + list(range(2, n))
        Ar = mod.A[np.ix_(idx, idx)]
        Br = mod.B[idx]
        na = len(idx) + 1
        A = np.zeros((na, na))
        A[:-1, :-1] = Ar
        A[-1, 0] = -mod.Ts
        A[-1, -1] = 1.0
        B = np.zeros((na, 1))
        B[:-1] = Br
        q = np.diag([1.0] + [0.0] * (len(idx) - 1) + [25.0 / max(mod.Ts * 4, 0.2)])
        self.K, _ = dare(A, B, q, np.array([[3.0]]))
        self.idx = idx

    def iniciar(self, r, y, f):
        self.obs.iniciar(y, f)
        self.z = 0.0
        self.f0 = f
        self.r0 = r
        self.u_prev = f

    def paso(self, r, y, f_prev, lim):
        x = self.obs.paso(y, f_prev)
        e = x[0] - r
        self.z += self.mod.Ts * (r - y)
        xa = np.r_[e, x[2:] - self.f0, self.z]
        u = self.f0 + (r - self.r0) / self.mod.m['G'] - float((self.K @ xa)[0])
        ur = np.clip(u, lim[0], lim[1])
        if ur != u:
            self.z -= self.mod.Ts * (r - y)     # antiwindup: no integra saturado
        return float(ur)


class MPC:
    """Coste sum q (v - r)^2 + R (du)^2 con horizonte N. Con d estimada, sin error en régimen."""

    def __init__(self, mod, lugar, retardo, con_limites=True, N=None):
        self.mod, self.obs = mod, Observador(mod)
        self.con = con_limites
        self.nombre = 'MPC con límites' if con_limites else 'MPC sin límites'
        self.N = N or max(12, int(round(1.0 / mod.Ts)))
        n, N = mod.n, self.N
        # v_k = F x0 + H U
        F = np.zeros((N, n))
        H = np.zeros((N, N))
        Ap = np.eye(n)
        fila = []
        for k in range(N):
            fila.append((mod.C @ np.linalg.matrix_power(mod.A, k) @ mod.B)[0, 0])
            Ap = Ap @ mod.A
            F[k] = (mod.C @ Ap)[0]
        for k in range(N):
            for j in range(k + 1):
                H[k, j] = fila[k - j]
        self.F, self.H = F, H
        D = np.eye(N) - np.eye(N, k=-1)
        self.R = 3.0
        self.Hess = H.T @ H + self.R * D.T @ D
        self.Lip = np.linalg.eigvalsh(self.Hess).max()
        self.D = D
        self.inv = np.linalg.solve(self.Hess, np.eye(N))

    def iniciar(self, r, y, f):
        self.obs.iniciar(y, f)
        self.U = np.full(self.N, f)

    def paso(self, r, y, f_prev, lim):
        x = self.obs.paso(y, f_prev)
        libre = self.F @ x
        g = self.H.T @ (libre - r)
        g[0] -= self.R * f_prev
        if not self.con:
            U = -self.inv @ g
            return float(np.clip(U[0], lim[0], lim[1]))
        U = self.U.copy()
        z = U.copy()
        tk = 1.0
        for _ in range(60):
            Un = z - (self.Hess @ z + g) / self.Lip
            Un = self._proyectar(Un, f_prev, lim)
            tn = 0.5 * (1 + np.sqrt(1 + 4 * tk * tk))
            z = Un + (tk - 1) / tn * (Un - U)
            U, tk = Un, tn
        self.U = np.r_[U[1:], U[-1]]
        return float(U[0])

    @staticmethod
    def _proyectar(U, f_prev, lim):
        fmin, fmax, dmax = lim
        V = U.copy()
        a = f_prev
        for k in range(len(V)):
            V[k] = np.clip(V[k], max(fmin, a - dmax), min(fmax, a + dmax))
            a = V[k]
        return V


class SinControl:
    nombre = 'Sin control'

    def __init__(self, *a):
        pass

    def iniciar(self, r, y, f):
        self.f = f

    def paso(self, r, y, f_prev, lim):
        return self.f


def simular(ctrl_cls, m_ctrl, lugar, f0, perfil_d, perfil_r=None, T=10.0, seed=3, verdad=None):
    """Lazo a 1 ms. perfil_d(t): carga (mm/s). perfil_r(t): cambio de la referencia (mm/s)."""
    L = LUGARES[lugar]
    p = dict(VERDAD if verdad is None else verdad)
    rng = np.random.default_rng(seed)
    Ts, dt = L['Ts'], 0.001
    ret = np.mean(L['lat_act']) + L['edad'] + L['refresco'] / 2 + m_ctrl['theta'] + Ts / 2 + 0.5 * 30.0 / (50.0 / L['rampa']) * 0
    mod = Modelo(m_ctrl, Ts, ret)
    c = ctrl_cls(mod, lugar, ret)
    v = max(0.0, p['G'] * f0 - p['v0'])
    pl = Planta(p, dt, v, f0)
    pl.ret = [f0] * pl.n_ret
    vfd = Variador(L['rampa'], L['rampa'], f0)
    n = int(T / dt)
    pasos_c = int(round(Ts / dt))
    pasos_r = max(1, int(round(L['refresco'] / dt))) if L['refresco'] else None
    r0 = v
    c.iniciar(r0, v, f0)
    cons, cmd = f0, f0
    pend = []
    pos = 0.0
    hist = []                                # (t, posición) del lado de la medida
    vis_pos, vis_t, y = 0.0, 0.0, v
    filas = np.zeros((n, 5))
    dmax = 50.0 * Ts / L['rampa']
    lim_mpc = (0.0, F_MAX, dmax)
    lim_pi = (0.0, F_MAX)
    for j in range(n):
        t = j * dt
        d = perfil_d(t)
        r = r0 + (perfil_r(t) if perfil_r else 0.0)
        if pend and t >= pend[0][0]:
            cons = pend.pop(0)[1]
        f = vfd.avanzar(cons, dt)
        v = pl.avanzar(f, d)
        pos += v * dt
        hist.append((t, pos))
        if j % pasos_c == 0 and j > 0:
            if L['refresco']:
                # Posición de hace `edad`, actualizada solo cada `refresco`
                t_m = t - L['edad']
                t_m = np.floor(t_m / L['refresco']) * L['refresco']
                i = max(0, int(round(t_m / dt)))
                if i < len(hist) and hist[i][0] > vis_t + 1e-6:
                    ventana = hist[i][0] - vis_t
                    q = np.floor(hist[i][1] * p['cuentas_mm']) / p['cuentas_mm']
                    y = (q - vis_pos) / ventana
                    vis_pos, vis_t = q, hist[i][0]
            else:
                q = np.floor(pos * p['cuentas_mm']) / p['cuentas_mm']
                y = (q - vis_pos) / Ts
                vis_pos = q
            lim = lim_mpc if isinstance(c, MPC) else lim_pi
            u = c.paso(r, y, cmd, lim)
            cmd = float(np.clip(u, cmd - dmax, cmd + dmax))
            pend.append((t + rng.uniform(*L['lat_act']), cmd))
            pend.sort()
        filas[j] = (t, v, f, d, r)
    return filas


def metricas(x, t_ini, t_fin, ref=None):
    t, v, f = x[:, 0], x[:, 1], x[:, 2]
    r = x[:, 4]
    w = (t >= t_ini) & (t <= t_fin)
    caida = float((r[w] - v[w]).max())
    e = np.abs(r[w] - v[w])
    tol = 0.02 * r[w][0]
    fuera = np.where(e > tol)[0]
    trec = None if not len(fuera) else float(t[w][fuera[-1]] - t_ini)
    regimen = (t > t_fin - 1.0) & (t <= t_fin)
    err_reg = float(np.mean(r[regimen] - v[regimen]))
    iae = float(np.sum(np.abs(r[w] - v[w])) * 0.001)
    fw = (t >= t_ini - 1.0) & (t <= t_fin)
    return dict(caida=caida, recupera=trec if trec is None or trec < t_fin - t_ini - 0.05 else None, err_reg=err_reg, iae=iae, fmax=float(f[fw].max()), fmov=float(np.std(np.diff(f[fw][::50]))))


ESCENARIOS = {
    'Freno 25 mm/s a 30 Hz': dict(f0=30.0, d=(2.0, 8.0, 25.0, 0.15), r=None, T=10.0, ini=2.0, fin=8.0),
    'Freno 25 mm/s a 45 Hz': dict(f0=45.0, d=(2.0, 8.0, 25.0, 0.15), r=None, T=10.0, ini=2.0, fin=8.0),
    'Freno 60 mm/s a 30 Hz': dict(f0=30.0, d=(2.0, 8.0, 60.0, 0.15), r=None, T=10.0, ini=2.0, fin=8.0),
    'Freno 60 mm/s a 47 Hz (techo de 50 Hz)': dict(f0=47.0, d=(2.0, 8.0, 60.0, 0.15), r=None, T=10.0, ini=2.0, fin=8.0),
    'Carga gradual a 35 mm/s en 5 s, 30 Hz': dict(f0=30.0, d=(2.0, 8.0, 35.0, 5.0), r=None, T=10.0, ini=2.0, fin=8.0),
    'Freno 90 mm/s a 30 Hz (sobre el límite de par)': dict(f0=30.0, d=(2.0, 8.0, 90.0, 0.15), r=None, T=10.0, ini=2.0, fin=8.0),
    'Referencia +50 mm/s a 30 Hz': dict(f0=30.0, d=None, r=(2.0, 50.0), T=6.0, ini=2.0, fin=6.0),
}


def perfil(spec):
    if spec is None:
        return lambda t: 0.0
    ini, fin, niv, sube = spec
    return lambda t: 0.0 if t < ini or t > fin else niv * min(1.0, (t - ini) / sube)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--modelo', required=True)
    ap.add_argument('--salida', default='resultados')
    a = ap.parse_args()
    m = cargar_modelo(a.modelo)
    ctrls = [('Sin control', SinControl), ('PI', PI), ('LQG + I', LQG), ('MPC con límites', lambda *x: MPC(*x, con_limites=True)), ('MPC sin límites', lambda *x: MPC(*x, con_limites=False))]
    lin = ['# Comparación de controladores: simulación con planta SINTÉTICA, nada medido', '',
           'Caída: máxima diferencia con la referencia (mm/s). Recupera: tiempo hasta quedar dentro de 2 %. Error final: media del último segundo del freno. Rampa del variador 0,5 s.', '']
    resultados = {}
    trazas = {}
    for nom_e, e in ESCENARIOS.items():
        lin += ['## ' + nom_e, '', '| Controlador | Lugar | Caída | Recupera (s) | Error final | f máx (Hz) | Trabajo de f (Hz) |', '|---|---|---:|---:|---:|---:|---:|']
        for lugar in LUGARES:
            for nom_c, cls in ctrls:
                if nom_c == 'Sin control' and lugar == 'PC':
                    continue
                pr = None
                if e['r']:
                    t_r, niv = e['r']
                    pr = lambda t, t_r=t_r, niv=niv: niv if t >= t_r else 0.0
                x = simular(cls, m, lugar, e['f0'], perfil(e['d']), pr, T=e['T'])
                r = metricas(x, e['ini'], e['fin'])
                resultados[(nom_e, lugar, nom_c)] = r
                trazas[(nom_e, lugar, nom_c)] = x[::10]
                lin.append('| %s | %s | %.1f | %s | %.1f | %.1f | %.2f |' % (nom_c, lugar, r['caida'], '—' if r['recupera'] is None else '%.2f' % r['recupera'], r['err_reg'], r['fmax'], r['fmov']))
        lin.append('')
    # MPC sin límites = ganancia fija
    from itertools import product
    lin += ['## Límites del actuador con el modelo identificado (sintético)', '']
    G, v0, smax = m['G'], m['v0'], m['s_max']
    lin += ['| f de partida (Hz) | Velocidad (mm/s) | Carga máx. por techo de 50 Hz (mm/s) | Carga máx. por par (mm/s) | Limita |', '|---:|---:|---:|---:|---|']
    for f in (20, 30, 40, 45, 47, 50):
        vr = G * f - v0
        por_f = G * F_MAX - v0 - vr
        por_t = smax - v0
        lin.append('| %d | %.0f | %.0f | %.0f | %s |' % (f, vr, por_f, por_t, 'frecuencia' if por_f < por_t else 'par'))
    salida = Path(a.salida)
    salida.mkdir(parents=True, exist_ok=True)
    (salida / 'comparacion_control.md').write_text('\n'.join(lin) + '\n', encoding='utf-8')
    print('\n'.join(lin))
    graficar(trazas, salida)


def graficar(trazas, salida):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    col = {'Sin control': '#8a8a8a', 'PI': '#2a78d6', 'LQG + I': '#eb6834', 'MPC con límites': '#1f8a5a', 'MPC sin límites': '#a33a8c'}
    fig, ax = plt.subplots(2, 3, figsize=(14, 7), sharex=True, gridspec_kw=dict(hspace=0.12, wspace=0.22))
    casos = [('Freno 25 mm/s a 30 Hz', 'PLC 5'), ('Freno 60 mm/s a 47 Hz (techo de 50 Hz)', 'PLC 5'), ('Freno 25 mm/s a 30 Hz', 'PC')]
    for j, (e, l) in enumerate(casos):
        for nom, c in col.items():
            x = trazas.get((e, l, nom))
            if x is None:
                x = trazas.get((e, 'PLC 5', nom)) if nom == 'Sin control' else None
            if x is None:
                continue
            ax[0, j].plot(x[:, 0], x[:, 1], color=c, lw=1.8, label=nom)
            ax[1, j].plot(x[:, 0], x[:, 2], color=c, lw=1.8)
        ax[0, j].set_title(e.split(' (')[0] + ' · ' + l + ' · SINTÉTICO', loc='left', fontsize=10)
        ax[1, j].set_xlabel('t (s)')
        for a in (ax[0, j], ax[1, j]):
            a.spines[['top', 'right']].set_visible(False)
            a.grid(color='#dddddd', lw=0.5)
    ax[0, 0].set_ylabel('v banda (mm/s)')
    ax[1, 0].set_ylabel('f salida (Hz)')
    ax[0, 0].legend(frameon=False, fontsize=9)
    fig.savefig(salida / 'comparacion_control.png', dpi=110, bbox_inches='tight')
    plt.close(fig)


if __name__ == '__main__':
    main()
