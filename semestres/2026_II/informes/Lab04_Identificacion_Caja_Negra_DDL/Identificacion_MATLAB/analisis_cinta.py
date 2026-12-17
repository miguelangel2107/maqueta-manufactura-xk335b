# Laboratorio 4 - Identificacion de la cinta de Seleccion (XK-335B)
# UMSA - Ingenieria Electronica - ETN-902 / ETN-1034 - II/2026
# Graficas del ensayo I1, metodo de Smith, curva estatica (Z1) y polos discretos.
import json
import pathlib

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

AQUI = pathlib.Path(__file__).resolve().parent
LAB4 = AQUI.parent
RAIZ = LAB4.parent
DATOS = LAB4 / "Ensayos_Escalon" / "datos_lab_2026-11-07"
IMG4 = LAB4 / "Informe_Lab04" / "img"
IMG5 = RAIZ / "Lab05_Simulacion_Gemelo_Triggers" / "Informe_Lab05" / "img"
for d in (IMG4, IMG5):
    d.mkdir(parents=True, exist_ok=True)

plt.rcParams.update({"figure.dpi": 150, "font.size": 9, "axes.grid": True, "grid.alpha": 0.3})


def leer(nombre):
    lineas = [l for l in (DATOS / nombre).read_text(encoding="utf-8").splitlines() if not l.startswith("#")]
    cab = lineas[0].split(",")
    datos = np.array([[float(x) for x in l.split(",")] for l in lineas[1:] if l.strip()])
    return {c: datos[:, i] for i, c in enumerate(cab)}


def media_movil(x, n):
    k = np.ones(n) / n
    return np.convolve(np.pad(x, (n // 2, n - 1 - n // 2), mode="edge"), k, mode="valid")


def simular_fopdt(t, u, K, tau, theta, v0, y0):
    # y' = (K*u(t-theta) - v0 - y)/tau, metodo de Euler
    dt = t[1] - t[0]
    d = int(round(theta / dt))
    y = np.empty_like(t)
    y[0] = y0
    for i in range(1, len(t)):
        ui = u[max(i - 1 - d, 0)]
        y[i] = y[i - 1] + dt * (K * ui - v0 - y[i - 1]) / tau
    return y


def ajuste_nrmse(y, ym):
    return 100.0 * (1 - np.linalg.norm(y - ym) / np.linalg.norm(y - y.mean()))


def expm(M):
    # exponencial de matriz (escalado y cuadrado + Taylor)
    n = max(0, int(np.ceil(np.log2(max(np.linalg.norm(M, 1), 1e-16)))) + 1)
    A = M / 2 ** n
    E = np.eye(len(M))
    T = np.eye(len(M))
    for k in range(1, 20):
        T = T @ A / k
        E = E + T
    for _ in range(n):
        E = E @ E
    return E


# --- ensayo I1
I1 = leer("I1.csv")
t, u, y = I1["t_s"], I1["f_pedida_Hz"], I1["velocidad_mm_s"]
ys = media_movil(y, 9)  # media movil de 90 ms
k0 = int(np.argmax(np.diff(u) > 0)) + 1  # escalon de subida
k1 = int(np.argmax(np.diff(u) < 0)) + 1  # escalon de bajada
t_esc = t[k0]
du = u[k0] - u[k0 - 1]
y_ini = ys[k0 - 60:k0].mean()
y_fin = ys[k1 - 80:k1].mean()
dy = y_fin - y_ini
K = dy / du
tramo = slice(k0, k1)
yn = (ys[tramo] - y_ini) / dy
tt = t[tramo] - t_esc


def t_frac(p):
    i = int(np.argmax(yn >= p))
    return tt[i - 1] + (p - yn[i - 1]) * (tt[i] - tt[i - 1]) / (yn[i] - yn[i - 1])


t28, t353, t632, t853 = t_frac(0.283), t_frac(0.353), t_frac(0.632), t_frac(0.853)
tau_smith = 1.5 * (t632 - t28)
theta_smith = t632 - tau_smith
tau_sk = 0.67 * (t853 - t353)
theta_sk = 1.3 * t353 - 0.29 * t853
v0 = K * u[k0 - 1] - y_ini  # v = K f - v0

modelos = {}
for nombre, tau, theta in (("Smith", tau_smith, theta_smith), ("Sundaresan", tau_sk, theta_sk)):
    ym = simular_fopdt(t, u, K, tau, theta, v0, ys[0])
    modelos[nombre] = {"tau": tau, "theta": theta, "fit_I1": ajuste_nrmse(ys, ym), "y": ym}

# ensayo crudo
fig, ax = plt.subplots(2, 1, figsize=(7, 4.6), sharex=True)
ax[0].plot(t, u, label="f pedida (PLC)")
ax[0].plot(t, I1["f_consigna_Hz"], "--", label="f confirmada (Modbus)")
ax[0].plot(t, I1["f_salida_Hz"] * 10, ":", label="f de salida del variador")
ax[0].set_ylabel("Frecuencia [Hz]")
ax[0].legend(loc="upper right", fontsize=7)
ax[1].plot(t, y, color="0.7", lw=0.8, label="velocidad (encoder, cruda)")
ax[1].plot(t, ys, color="C3", label="velocidad filtrada (90 ms)")
ax[1].set_ylabel("Velocidad [mm/s]")
ax[1].set_xlabel("Tiempo [s]")
ax[1].legend(loc="upper right", fontsize=7)
fig.suptitle("Ensayo I1: escalón 25 → 35 Hz y vuelta (Ts = 10 ms, 2026-11-07)")
fig.tight_layout()
fig.savefig(IMG4 / "i1_ensayo_crudo.png")
plt.close(fig)

# metodo de Smith / Sundaresan
fig, ax = plt.subplots(figsize=(7, 3.8))
ax.plot(tt, yn, color="C3", label="respuesta normalizada")
for p, tp, lab in ((0.283, t28, "28,3 %"), (0.632, t632, "63,2 %"), (0.353, t353, "35,3 %"), (0.853, t853, "85,3 %")):
    ax.axhline(p, color="0.6", lw=0.6, ls="--")
    ax.plot([tp, tp], [0, p], color="C0", lw=0.8)
    ax.annotate(f"{lab}\nt={tp*1000:.0f} ms", (tp, p), textcoords="offset points", xytext=(5, -18), fontsize=7)
ax.set_xlim(0, 1.0)
ax.set_ylim(-0.05, 1.15)
ax.set_xlabel("Tiempo desde el escalón [s]")
ax.set_ylabel("y normalizada [-]")
ax.set_title("Puntos característicos de la curva de reacción (I1, subida)")
fig.tight_layout()
fig.savefig(IMG4 / "i1_metodo_smith.png")
plt.close(fig)

# modelos contra medicion
fig, ax = plt.subplots(figsize=(7, 3.8))
ax.plot(t, y, color="0.8", lw=0.7, label="medida (cruda)")
ax.plot(t, ys, color="k", lw=1, label="medida (filtrada)")
for nombre, c in (("Smith", "C0"), ("Sundaresan", "C2")):
    m = modelos[nombre]
    ax.plot(t, m["y"], color=c, label=f"{nombre}: ajuste {m['fit_I1']:.1f} %")
ax.set_xlabel("Tiempo [s]")
ax.set_ylabel("Velocidad [mm/s]")
ax.set_title("Modelo de primer orden con tiempo muerto contra el ensayo I1")
ax.legend(fontsize=7)
fig.tight_layout()
fig.savefig(IMG4 / "i1_modelos.png")
plt.close(fig)

# --- validacion con V1
V1 = leer("V1.csv")
tv, uv, yv = V1["t_s"], V1["f_pedida_Hz"], V1["velocidad_mm_s"]
yvs = media_movil(yv, 9)
for nombre in modelos:
    m = modelos[nombre]
    ym = simular_fopdt(tv, uv, K, m["tau"], m["theta"], v0, yvs[0])
    m["fit_V1"] = ajuste_nrmse(yvs, ym)
    m["yv"] = ym
fig, ax = plt.subplots(figsize=(7, 3.6))
ax.plot(tv, yv, color="0.8", lw=0.7, label="V1 medida (cruda)")
ax.plot(tv, yvs, color="k", lw=1, label="V1 medida (filtrada)")
ax.plot(tv, modelos["Smith"]["yv"], color="C0", label=f"modelo Smith: ajuste {modelos['Smith']['fit_V1']:.1f} %")
ax.set_xlabel("Tiempo [s]")
ax.set_ylabel("Velocidad [mm/s]")
ax.set_title("Validación cruzada: modelo de I1 contra el ensayo V1 (22 → 42 Hz)")
ax.legend(fontsize=7)
fig.tight_layout()
fig.savefig(IMG4 / "v1_validacion.png")
plt.close(fig)

# --- curva estatica (Z1)
Z1 = leer("Z1.csv")
fz, vz = Z1["f_salida_Hz"] * 10, media_movil(Z1["velocidad_mm_s"], 5)
fig, ax = plt.subplots(figsize=(6.5, 3.4))
ax.plot(fz, vz, ".", ms=3, color="C3", label="Z1 (rampa lenta de subida)")
ff = np.linspace(19, 30, 10)
ax.plot(ff, K * ff - v0, "k--", label=f"recta v = {K:.2f} f − {v0:.0f}")
ax.axvline(13.9, color="0.5", ls=":")
ax.text(14.1, 5, "arranque\n13,9 Hz", fontsize=7)
ax.set_xlabel("Frecuencia de salida del variador [Hz]")
ax.set_ylabel("Velocidad [mm/s]")
ax.set_title("Curva estática y zona muerta de la cinta")
ax.legend(fontsize=7)
fig.tight_layout()
fig.savefig(IMG4 / "z1_curva_estatica.png")
plt.close(fig)

# --- espacio de estados
tau_f = 0.055  # constante mecanica motor + banda (V1)
tau_v = 0.10   # rampa del variador como primer orden
A = np.array([[0, 1, 0], [0, -1 / tau_f, K / tau_f], [0, 0, -1 / tau_v]])
B = np.array([[0], [0], [1 / tau_v]])
E = np.array([[0], [-1 / tau_f], [0]])
tau_m = modelos["Smith"]["tau"]
C_pos = np.array([[1, 0, 0]])
C_vel = np.array([[0, 1, 0]])
ctrb = np.hstack([B, A @ B, A @ A @ B])
obs_pos = np.vstack([C_pos, C_pos @ A, C_pos @ A @ A])
obs_vel = np.vstack([C_vel, C_vel @ A, C_vel @ A @ A])

# --- discretizacion
T = 0.05  # periodo del PI en el PLC 5
theta = modelos["Smith"]["theta"]
a = np.exp(-T / tau_m)
d = int(np.floor(theta / T))
frac = theta / T - d
# G(z) con ZOH y retardo fraccionario (z modificada)
m_ = 1 - frac
b1 = K * (1 - np.exp(-m_ * T / tau_m))
b2 = K * (np.exp(-m_ * T / tau_m) - a)
Mbig = np.zeros((4, 4))
Mbig[:3, :3] = A * T
Mbig[:3, 3:] = B * T
Ed = expm(Mbig)
Ad, Bd = Ed[:3, :3], Ed[:3, 3:]

# respuesta continua y discreta
tc = np.linspace(0, 1.5, 1501)
yc = np.where(tc >= theta, K * (1 - np.exp(-(tc - theta) / tau_m)), 0.0)
nk = int(1.5 / T) + 1
yk = np.zeros(nk)
uk = np.ones(nk)
for k in range(nk):
    ykm1 = yk[k - 1] if k >= 1 else 0
    u1 = uk[k - d - 1] if k - d - 1 >= 0 else 0
    u2 = uk[k - d - 2] if k - d - 2 >= 0 else 0
    yk[k] = a * ykm1 + b1 * u1 + b2 * u2
fig, ax = plt.subplots(figsize=(6.8, 3.4))
ax.plot(tc, yc, label="G(s) continua")
ax.step(np.arange(nk) * T, yk, where="post", label=f"G(z) con ZOH, T = {T*1000:.0f} ms")
ax.set_xlabel("Tiempo [s]")
ax.set_ylabel("Δv [mm/s] por 1 Hz")
ax.set_title("Respuesta al escalón unitario: modelo continuo y discreto")
ax.legend(fontsize=7)
fig.tight_layout()
fig.savefig(IMG5 / "discretizacion_zoh.png")
plt.close(fig)

# polos en el plano z para varios T
fig, ax = plt.subplots(figsize=(4.2, 4.2))
th = np.linspace(0, 2 * np.pi, 300)
ax.plot(np.cos(th), np.sin(th), "k", lw=0.6)
for Ti, c in ((0.01, "C0"), (0.02, "C1"), (0.05, "C3"), (0.1, "C2")):
    p = np.exp(np.linalg.eigvals(A) * Ti)
    ax.plot(p.real, p.imag, "x", color=c, ms=8, label=f"T = {Ti*1000:.0f} ms")
ax.set_aspect("equal")
ax.set_xlim(-1.1, 1.1)
ax.set_ylim(-1.1, 1.1)
ax.set_title("Polos de Ad = e^{AT}")
ax.legend(fontsize=7, loc="lower left")
fig.tight_layout()
fig.savefig(IMG5 / "polos_plano_z.png")
plt.close(fig)

res = {
    "K_mm_s_por_Hz": K, "v0_mm_s": v0, "du_Hz": du, "y_ini": y_ini, "y_fin": y_fin,
    "t28": t28, "t353": t353, "t632": t632, "t853": t853,
    "Smith": {k: v for k, v in modelos["Smith"].items() if k not in ("y", "yv")},
    "Sundaresan": {k: v for k, v in modelos["Sundaresan"].items() if k not in ("y", "yv")},
    "tau_v": tau_v, "tau_f": tau_f, "A": A.tolist(), "B": B.tolist(), "E": E.tolist(),
    "rank_ctrb": int(np.linalg.matrix_rank(ctrb)), "rank_obs_pos": int(np.linalg.matrix_rank(obs_pos)),
    "rank_obs_vel": int(np.linalg.matrix_rank(obs_vel)),
    "T": T, "a": a, "d": d, "frac": frac, "b1": b1, "b2": b2,
    "Ad": Ad.tolist(), "Bd": Bd.tolist(), "polos_A": np.linalg.eigvals(A).real.tolist(),
}
(AQUI / "resultados_cinta.json").write_text(json.dumps(res, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps(res, indent=1, ensure_ascii=False))
