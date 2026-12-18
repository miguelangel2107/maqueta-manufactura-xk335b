"""Capa de datos: conexión a PostgreSQL (xk335b_telemetria)."""
from __future__ import annotations

import os
import threading
from contextlib import contextmanager
from pathlib import Path

import pandas as pd
import psycopg2
import psycopg2.extras
import psycopg2.pool

RAIZ = Path(__file__).resolve().parent


def cargar_env() -> None:
    ruta = next((r for r in (RAIZ / "configuracion.env", RAIZ / ".env") if r.exists()), None)
    if ruta is None:
        return
    for linea in ruta.read_text(encoding="utf-8-sig").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        clave, valor = linea.split("=", 1)
        os.environ.setdefault(clave.strip(), valor.strip().strip('"').strip("'"))


cargar_env()


def parametros(base: str | None = None) -> dict:
    return {
        "host": os.getenv("PGHOST", "localhost"),
        "port": int(os.getenv("PGPORT", "5433")),
        "dbname": base or os.getenv("PGDATABASE", "xk335b_telemetria"),
        "user": os.getenv("PGUSER", "postgres"),
        "password": os.getenv("PGPASSWORD", "7285"),
        "connect_timeout": 5,
        "client_encoding": "UTF8",
        "application_name": "xk335b_dashboard_lab7",
    }


STATEMENT_TIMEOUT_MS: int | None = 15000
_pools: dict = {}
_candado = threading.Lock()


def _pool(base: str | None):
    clave = (base or os.getenv("PGDATABASE", "xk335b_telemetria"), STATEMENT_TIMEOUT_MS)
    with _candado:
        if clave not in _pools:
            params = parametros(base)
            if STATEMENT_TIMEOUT_MS:
                params["options"] = f"-c statement_timeout={int(STATEMENT_TIMEOUT_MS)}"
            _pools[clave] = psycopg2.pool.ThreadedConnectionPool(1, 8, **params)
        return _pools[clave]


@contextmanager
def conexion(base: str | None = None):
    pool = _pool(base)
    con = pool.getconn()
    if con.closed:
        pool.putconn(con, close=True)
        con = pool.getconn()
    rota = False
    try:
        con.autocommit = True
        yield con
    except (psycopg2.OperationalError, psycopg2.InterfaceError):
        rota = True
        raise
    finally:
        pool.putconn(con, close=rota or bool(con.closed))


def consultar(sql: str, params: tuple | dict | None = None) -> pd.DataFrame:
    for intento in (1, 2):
        try:
            with conexion() as con, con.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute(sql, params)
                filas = cur.fetchall()
                columnas = [d.name for d in cur.description] if cur.description else []
            return pd.DataFrame(filas, columns=columnas)
        except (psycopg2.OperationalError, psycopg2.InterfaceError):
            if intento == 2:
                raise


def ejecutar(sql: str, params: tuple | dict | None = None, devolver: bool = False):
    with conexion() as con, con.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute(sql, params)
        if devolver:
            return cur.fetchall() if cur.description else []
        return cur.rowcount