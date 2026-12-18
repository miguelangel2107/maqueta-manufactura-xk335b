# Filtro de Kalman con la perturbación como estado aumentado y proyección hacia adelante con banda de
# incertidumbre. No sabe nada de la cinta: recibe matrices continuas y funciones. El carro de Transporte, cuando
# toque, solo tiene que aportar su propio módulo como modelo_cinta.py.
#
#   dx/dt = Ac x + Bc u(x, entrada) + w     Cov(w) = Qc
#   y_k   = C x_k + e_k                     Cov(e) = R
import numpy as np


def expm(M):
    """Exponencial de matriz: escalado y cuadrado con Taylor de orden 12 (solo numpy)."""
    n = max(0, int(np.ceil(np.log2(max(np.linalg.norm(M, 1), 1e-12)))) + 1)
    A = M / 2 ** n
    E = np.eye(M.shape[0])
    T = np.eye(M.shape[0])
    for k in range(1, 13):
        T = T @ A / k
        E = E + T
    for _ in range(n):
        E = E @ E
    return E


def discretizar(Ac, Bc, Qc, dt):
    """Ad, Bd por retenedor de orden cero y Qd por el método de Van Loan."""
    n, m = Ac.shape[0], Bc.shape[1]
    M = np.zeros((n + m, n + m))
    M[:n, :n] = Ac
    M[:n, n:] = Bc
    E = expm(M * dt)
    V = np.zeros((2 * n, 2 * n))
    V[:n, :n] = -Ac
    V[:n, n:] = Qc
    V[n:, n:] = Ac.T
    F = expm(V * dt)
    Ad = E[:n, :n]
    Qd = Ad @ F[:n, n:]
    return Ad, E[:n, n:], 0.5 * (Qd + Qd.T)


class PredictorKalman:
    """Filtro y proyección. u_fn(x, entrada) da la entrada efectiva del modelo (permite límites y zona muerta)."""

    def __init__(self, Ac, Bc, C, Qc, R, x0, P0, u_fn=None, limitar=None):
        self.Ac, self.Bc, self.C, self.Qc = np.array(Ac, float), np.array(Bc, float), np.array(C, float), np.array(Qc, float)
        self.R = np.array(R, float)
        self.x = np.array(x0, float)
        self.P = np.array(P0, float)
        self.u_fn = u_fn or (lambda x, e: np.array([e], float))
        self.limitar = limitar or (lambda x: x)
        self._cache = {}
        self.innov = None
        self.Qc_proy = self.Qc                # ruido para la banda de la proyección (se calibra aparte)

    def _d(self, dt, Qc=None):
        Qc = self.Qc if Qc is None else Qc
        k = (round(dt * 1e5), id(Qc))
        if k not in self._cache:
            self._cache[k] = discretizar(self.Ac, self.Bc, Qc, dt)
        return self._cache[k]

    def predecir(self, entrada, dt):
        Ad, Bd, Qd = self._d(dt)
        self.x = self.limitar(Ad @ self.x + Bd @ self.u_fn(self.x, entrada))
        self.P = Ad @ self.P @ Ad.T + Qd

    def corregir(self, y, C=None, R=None):
        C = self.C if C is None else C
        R = self.R if R is None else R
        y = np.atleast_1d(y)
        e = y - C @ self.x
        S = C @ self.P @ C.T + R
        K = self.P @ C.T @ np.linalg.inv(S)
        self.x = self.limitar(self.x + K @ e)
        I = np.eye(self.P.shape[0])
        self.P = (I - K @ C) @ self.P @ (I - K @ C).T + K @ R @ K.T   # forma de Joseph
        self.innov = e
        return e

    def proyectar(self, entradas, dt, salida=0):
        """Media y desviación de la salida en cada paso futuro, con `entradas` conocidas o supuestas."""
        Ad, Bd, Qd = self._d(dt, self.Qc_proy)
        x, P = self.x.copy(), self.P.copy()
        C = self.C[salida:salida + 1]
        R = self.R[salida, salida]
        med, dev, est = [], [], []
        for e in entradas:
            x = self.limitar(Ad @ x + Bd @ self.u_fn(x, e))
            P = Ad @ P @ Ad.T + Qd
            med.append(float((C @ x)[0]))
            dev.append(float(np.sqrt((C @ P @ C.T)[0, 0] + R)))
            est.append(x.copy())
        return np.array(med), np.array(dev), np.array(est)
