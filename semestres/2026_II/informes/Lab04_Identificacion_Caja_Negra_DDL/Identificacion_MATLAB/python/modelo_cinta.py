# Modelo de la cinta para el predictor: parámetros de identificar_cinta.m (modelo_cinta.json) y matrices.
# Estados: x = [v, d, r]
#   v  velocidad de la banda (mm/s)
#   d  carga expresada como caída de velocidad (mm/s)
#   r  tendencia de la carga (mm/s por s); decae con tau_r para que la proyección no crezca sin fin
import json
import math
from pathlib import Path

import numpy as np

from nucleo_predictor import PredictorKalman


def cargar_modelo(ruta):
    m = json.loads(Path(ruta).read_text(encoding='utf-8'))
    return {k: m[k] for k in ('G', 'v0', 'tau', 'theta', 's_max', 'fa', 'fp', 'I0', 'kI')} | {'sintetico': m.get('sintetico', False), 'lat_consigna': m.get('lat_consigna', 0.05)}


class EntradaRampa:
    """Frecuencia que ve el motor a partir de la consigna: rampa del variador más tiempo muerto theta."""

    def __init__(self, acel, decel, theta, f=0.0):
        self.acel, self.decel, self.theta, self.f = acel, decel, theta, f
        self.cola = []

    def paso(self, consigna, dt):
        tr = self.acel if abs(consigna) > abs(self.f) else self.decel
        p = 50.0 * dt / tr
        self.f += max(-p, min(p, consigna - self.f))
        self.cola.append(self.f)
        n = int(round(self.theta / dt))
        if len(self.cola) > n + 1:
            self.cola = self.cola[-(n + 1):]
        return self.cola[0]


def crear_predictor(m, v_ini=0.0, ruido_v=3.0, sigma_d=40.0, sigma_r=6.0, tau_r=1.5, sigma_d_proy=None, sigma_r_proy=None, usar_corriente=False):
    """sigma_d (mm/s por raíz de s) y sigma_r fijan cuánto se le cree a la medida frente al modelo.
    sigma_*_proy fijan el ancho de la banda: lo que se espera que cambie la carga de aquí en adelante."""
    t = m['tau']
    Ac = [[-1 / t, -1 / t, 0], [0, 0, 1], [0, 0, -1 / tau_r]]
    Bc = [[1 / t], [0], [0]]
    Qc = np.diag([4.0, sigma_d ** 2, sigma_r ** 2])

    def u_fn(x, f):
        """Entrada G f - v0 con límite de par y zona muerta. Usa la v estimada."""
        v = max(x[0], 0.0)
        parada = v < 2.0
        if (parada and abs(f) < m['fa']) or (not parada and abs(f) < m['fp']):
            s = 0.0
        else:
            s = max(-m['s_max'], min(m['s_max'], m['G'] * f - v))
        return np.array([v + s - m['v0']])

    def limitar(x):
        x = np.array(x)
        x[0] = max(x[0], 0.0)
        return x

    C = [[1.0, 0.0, 0.0]]
    p = PredictorKalman(Ac, Bc, C, Qc, [[ruido_v ** 2]], [v_ini, 0.0, 0.0], np.diag([25.0, 100.0, 25.0]), u_fn, limitar)
    p.usar_corriente = usar_corriente
    if sigma_d_proy is not None:
        p.Qc_proy = np.diag([4.0, sigma_d_proy ** 2, (sigma_r if sigma_r_proy is None else sigma_r_proy) ** 2])
    return p


def corregir_con_corriente(p, m, I, f, sigma_I=0.01):
    """s = G f - v se deduce de la corriente. Aporta si la carga es grande; cerca de I0 la deducción es ciega."""
    a = I * I - m['I0'] ** 2
    if a <= 0 or abs(f) < m['fa']:
        return
    s = math.sqrt(a) / m['kI']
    if s < 10:
        return
    ds = sigma_I * I / (m['kI'] ** 2 * s)
    p.corregir(np.array([m['G'] * f - s]), C=np.array([[1.0, 0.0, 0.0]]), R=np.array([[ds ** 2]]))


def ruido_medida(ts, cuentas_mm, extra=2.0):
    """Desviación de la velocidad medida: cuantización de las cuentas más una parte fija (excentricidad)."""
    q = 1.0 / ts / cuentas_mm
    return math.hypot(q / math.sqrt(6.0), extra)


def velocidad_estatica(m, f):
    return max(0.0, m['G'] * f - m['v0'])
