# Pruebas del predictor con la planta sintética (parámetros conocidos). Nada de esto es medido.
#   python -m pytest python/pruebas -q
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import predecir as P                                                    # noqa: E402
from modelo_cinta import crear_predictor                                # noqa: E402
from nucleo_predictor import discretizar, expm                          # noqa: E402
from planta_cinta import PERT, VERDAD, escribir_csv, leer_csv, leer_plan, simular_ensayo  # noqa: E402

M = {k: VERDAD[k] for k in ('G', 'v0', 'tau', 'theta', 's_max', 'fa', 'fp', 'I0', 'kI')}
PLAN = {f['id']: f for f in leer_plan()}


def ensayo(tmp_path, id_):
    filas = simular_ensayo(PLAN[id_], seed=11, pert=PERT.get(id_))
    ruta = tmp_path / (id_ + '.csv')
    escribir_csv(ruta, PLAN[id_], filas)
    return leer_csv(ruta)


def test_expm_y_discretizar():
    assert expm(np.array([[-2.0]]))[0, 0] == pytest.approx(np.exp(-2.0), rel=1e-10)
    Ad, Bd, Qd = discretizar(np.array([[-1 / 0.1]]), np.array([[1 / 0.1]]), np.array([[3.0]]), 0.02)
    a = np.exp(-0.2)
    assert Ad[0, 0] == pytest.approx(a, rel=1e-9)
    assert Bd[0, 0] == pytest.approx(1 - a, rel=1e-9)
    assert Qd[0, 0] == pytest.approx(3.0 * 0.1 / 2 * (1 - a * a), rel=1e-6)


def test_el_nucleo_no_depende_de_la_cinta():
    """Integrador doble cualquiera: el núcleo sirve para otro eje (el carro) sin tocarlo."""
    from nucleo_predictor import PredictorKalman
    p = PredictorKalman([[0, 1], [0, 0]], [[0], [1]], [[1, 0]], np.diag([0.01, 0.01]), [[0.01]], [0, 0], np.eye(2))
    for k in range(200):
        p.predecir(0.0, 0.01)
        p.corregir(0.5 * k * 0.01)
    assert p.x[1] == pytest.approx(0.5, abs=0.05)
    med, dev, _ = p.proyectar([0.0] * 100, 0.01)
    assert med[-1] == pytest.approx(p.x[0] + 0.5, abs=0.06)
    assert np.all(np.diff(dev) > 0)


def test_estima_la_carga_constante(tmp_path):
    e = ensayo(tmp_path, 'P2')
    x = P.reproducir(e, M)
    t = e['t']
    meseta = (t > 4.5) & (t < 7.8)
    libre = (t > 9.5)
    assert x['d'][meseta].mean() == pytest.approx(25.0, abs=4.0)
    assert abs(x['d'][libre].mean()) < 4.0


def test_consigna_conocida_gana_a_persistencia(tmp_path):
    e = ensayo(tmp_path, 'I1')
    x = P.reproducir(e, M)
    rmse, pers, _ = P.error_proyeccion(e, x, 1.0)
    assert rmse < 0.25 * pers


def test_sin_consigna_conocida_el_escalon_no_se_adivina(tmp_path):
    e = ensayo(tmp_path, 'I1')
    x = P.reproducir(e, M, consigna_conocida=False)
    rmse, pers, _ = P.error_proyeccion(e, x, 1.0)
    assert rmse > 0.7 * pers


def test_aviso_carga_gradual_se_adelanta(tmp_path):
    e = ensayo(tmp_path, 'P5')
    x = P.reproducir(e, M)
    a = P.evaluar_aviso(e, M, x, 1.0)
    assert a['adelanto'] > 0.3


def test_aviso_freno_brusco_casi_no_se_adelanta(tmp_path):
    """Un escalón de carga no se anuncia: el aviso llega después de que empieza."""
    e = ensayo(tmp_path, 'P2')
    x = P.reproducir(e, M)
    a = P.evaluar_aviso(e, M, x, 1.0)
    assert a['t_aviso'] > PERT['P2'][0]
    assert a['adelanto'] < 0.3


def test_banda_cubre_lo_previsto(tmp_path):
    e = ensayo(tmp_path, 'P4')
    x = P.reproducir(e, M)
    _, _, cob = P.error_proyeccion(e, x, 1.0)
    assert cob > 0.88
