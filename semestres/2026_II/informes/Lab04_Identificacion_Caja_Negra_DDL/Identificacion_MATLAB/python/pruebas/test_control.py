# Pruebas de comparar_control.py con la planta sintética. Nada de esto es medido.
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from comparar_control import LQG, MPC, PI, SinControl, metricas, perfil, simular  # noqa: E402
from planta_cinta import VERDAD                                                    # noqa: E402

M = {k: VERDAD[k] for k in ('G', 'v0', 'tau', 'theta', 's_max', 'fa', 'fp', 'I0', 'kI')}
FRENO = (2.0, 8.0, 25.0, 0.15)


def corre(cls, lugar='PLC 5', f0=30.0, spec=FRENO):
    return metricas(simular(cls, M, lugar, f0, perfil(spec)), 2.0, 8.0)


def test_sin_control_cae_lo_que_manda_la_carga():
    assert corre(SinControl)['err_reg'] == pytest.approx(25.0, abs=1.0)


@pytest.mark.parametrize('cls', [PI, LQG, lambda *a: MPC(*a, con_limites=True), lambda *a: MPC(*a, con_limites=False)])
def test_en_el_plc_recuperan_la_velocidad(cls):
    r = corre(cls)
    assert abs(r['err_reg']) < 2.0
    assert r['caida'] < 20.0
    assert r['recupera'] < 1.0


def test_el_techo_de_50_hz_no_se_vence():
    r = corre(PI, f0=47.0, spec=(2.0, 8.0, 60.0, 0.15))
    assert r['fmax'] == pytest.approx(50.0, abs=0.01)
    assert r['err_reg'] == pytest.approx(60.0 - 3 * VERDAD['G'], abs=2.0)


def test_sobre_el_limite_de_par_se_detiene():
    assert corre(PI, spec=(2.0, 8.0, 90.0, 0.15))['err_reg'] > 200.0


def test_el_pc_no_evita_la_caida_inicial():
    plc, pc = corre(PI), corre(PI, 'PC')
    assert pc['caida'] > 1.3 * plc['caida']
    assert abs(pc['err_reg']) < 3.0


def test_mpc_con_y_sin_limites_iguales_si_no_satura():
    a = corre(lambda *x: MPC(*x, con_limites=True))
    b = corre(lambda *x: MPC(*x, con_limites=False))
    assert a['caida'] == pytest.approx(b['caida'], abs=1.0)
