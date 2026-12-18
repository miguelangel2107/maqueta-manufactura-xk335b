"""Capa lógica: consultas SQL y gestión de usuarios RBAC sobre xk335b_telemetria."""
from __future__ import annotations

import hashlib
from datetime import datetime
import pandas as pd
from db import consultar, ejecutar

PLANTA_ID = 1
ROLES_ADMIN_USUARIOS = {"Ingeniero", "Supervisor"}


def _hash_pwd(password: str) -> str:
    return hashlib.sha256(f"xk335b_erp:{password}".encode("utf-8")).hexdigest()


# ---------------------------------------------- tabla de usuarios ERP + RBAC
def asegurar_tabla_usuarios() -> None:
    """Crea erp_usuario en xk335b_telemetria si no existe y carga usuarios base."""
    ejecutar(
        """
        CREATE TABLE IF NOT EXISTS erp_usuario (
            id_erp_usuario          SERIAL PRIMARY KEY,
            correo                  VARCHAR(120) NOT NULL UNIQUE,
            nombre_completo         VARCHAR(120) NOT NULL,
            password_hash           VARCHAR(128) NOT NULL,
            rol_nombre              VARCHAR(40)  NOT NULL,
            puede_escribir          BOOLEAN      NOT NULL DEFAULT FALSE,
            puede_rearmar           BOOLEAN      NOT NULL DEFAULT FALSE,
            puede_gestionar_usuarios BOOLEAN     NOT NULL DEFAULT FALSE,
            activo                  BOOLEAN      NOT NULL DEFAULT TRUE,
            creado_en               TIMESTAMPTZ  NOT NULL DEFAULT now(),
            actualizado_en          TIMESTAMPTZ  NOT NULL DEFAULT now()
        )
        """
    )
    cnt = consultar("SELECT COUNT(*) AS n FROM erp_usuario").iloc[0]["n"]
    if int(cnt) == 0:
        semilla = [
            ("ingeniero@umsa.bo",    "Valeria G. (Ingeniera)",   _hash_pwd("1234"), "Ingeniero",       True,  True,  True),
            ("supervisor@umsa.bo",   "Paul Quisbert (Supervisor)", _hash_pwd("1234"), "Supervisor",      True,  True,  True),
            ("investigador@umsa.bo", "Investigador ETN-1000",    _hash_pwd("1234"), "Investigador",    False, False, False),
            ("publico@umsa.bo",      "Público General",          _hash_pwd("1234"), "Público General", False, False, False),
        ]
        for correo, nombre, phash, rol, esc, rear, gest in semilla:
            ejecutar(
                """
                INSERT INTO erp_usuario
                    (correo, nombre_completo, password_hash, rol_nombre,
                     puede_escribir, puede_rearmar, puede_gestionar_usuarios)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (correo) DO NOTHING
                """,
                (correo, nombre, phash, rol, esc, rear, gest),
            )


def listar_roles_disponibles() -> list[str]:
    df = consultar("SELECT nombre FROM rol ORDER BY id_rol")
    roles_bd = df["nombre"].tolist() if not df.empty else []
    for r in ("Ingeniero", "Supervisor", "Operador", "Investigador", "Público General"):
        if r not in roles_bd:
            roles_bd.append(r)
    return roles_bd


def autenticar_erp(correo: str, password: str) -> dict | None:
    asegurar_tabla_usuarios()
    df = consultar(
        """
        SELECT id_erp_usuario, correo, nombre_completo, rol_nombre,
               puede_escribir, puede_rearmar, puede_gestionar_usuarios, activo
        FROM erp_usuario
        WHERE LOWER(correo) = LOWER(%s)
          AND password_hash = %s
          AND activo = TRUE
        LIMIT 1
        """,
        (correo.strip(), _hash_pwd(password)),
    )
    if df.empty:
        return None

    u = df.iloc[0].to_dict()
    rol_nombre = u["rol_nombre"]

    # Enlaza una sesión en la tabla `sesion` para auditoría y sp_rearmar_planta
    df_op = consultar(
        """
        SELECT o.id_operador
        FROM operador o
        JOIN rol r ON r.id_rol = o.id_rol
        WHERE o.activo
        ORDER BY (r.nombre = %s) DESC, o.id_operador ASC
        LIMIT 1
        """,
        (rol_nombre,),
    )
    id_sesion = None
    id_operador = None
    if not df_op.empty:
        id_operador = int(df_op.iloc[0]["id_operador"])
        try:
            filas = ejecutar(
                "INSERT INTO sesion (id_operador, ip_origen, resultado) VALUES (%s, %s, 'OK') RETURNING id_sesion",
                (id_operador, "127.0.0.1"),
                devolver=True,
            )
            if filas:
                id_sesion = int(filas[0]["id_sesion"])
                registrar_accion(id_sesion, "LOGIN_ERP", f"Acceso de '{u['correo']}' con rol {rol_nombre}")
        except Exception:
            id_sesion = None

    puede_gestionar = bool(u["puede_gestionar_usuarios"]) and (rol_nombre in ROLES_ADMIN_USUARIOS)
    return {
        "id_erp_usuario": int(u["id_erp_usuario"]),
        "usuario": u["correo"],
        "nombre_completo": u["nombre_completo"],
        "rol": rol_nombre,
        "id_operador": id_operador,
        "id_sesion": id_sesion,
        "puede_escribir": bool(u["puede_escribir"]),
        "puede_rearmar": bool(u["puede_rearmar"]),
        "puede_gestionar_usuarios": puede_gestionar,
    }


def listar_usuarios_erp() -> pd.DataFrame:
    asegurar_tabla_usuarios()
    return consultar(
        """
        SELECT id_erp_usuario, correo, nombre_completo, rol_nombre AS rol,
               puede_escribir, puede_rearmar, puede_gestionar_usuarios,
               activo, actualizado_en
        FROM erp_usuario
        ORDER BY id_erp_usuario
        """
    )


def crear_usuario_erp(
    correo: str,
    nombre_completo: str,
    password: str,
    rol_nombre: str,
    puede_escribir: bool,
    puede_rearmar: bool,
    puede_gestionar_usuarios: bool,
    admin_u: dict,
) -> None:
    asegurar_tabla_usuarios()
    # Garantiza la regla de negocio: solo Supervisor e Ingeniero gestionan usuarios
    if rol_nombre not in ROLES_ADMIN_USUARIOS:
        puede_gestionar_usuarios = False
    if rol_nombre in ("Investigador", "Público General"):
        puede_escribir = False
        puede_rearmar = False

    ejecutar(
        """
        INSERT INTO erp_usuario
            (correo, nombre_completo, password_hash, rol_nombre,
             puede_escribir, puede_rearmar, puede_gestionar_usuarios)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        """,
        (
            correo.strip().lower(),
            nombre_completo.strip(),
            _hash_pwd(password),
            rol_nombre,
            bool(puede_escribir),
            bool(puede_rearmar),
            bool(puede_gestionar_usuarios),
        ),
    )
    registrar_accion(
        admin_u.get("id_sesion"),
        "CREAR_USUARIO",
        f"{admin_u['usuario']} creó a {correo.strip().lower()} ({rol_nombre})",
    )


def actualizar_usuario_erp(
    id_erp_usuario: int,
    correo: str,
    nombre_completo: str,
    nueva_password: str,
    rol_nombre: str,
    puede_escribir: bool,
    puede_rearmar: bool,
    puede_gestionar_usuarios: bool,
    activo: bool,
    admin_u: dict,
) -> None:
    if rol_nombre not in ROLES_ADMIN_USUARIOS:
        puede_gestionar_usuarios = False
    if rol_nombre in ("Investigador", "Público General"):
        puede_escribir = False
        puede_rearmar = False

    if nueva_password.strip():
        ejecutar(
            """
            UPDATE erp_usuario
            SET correo = %s,
                nombre_completo = %s,
                password_hash = %s,
                rol_nombre = %s,
                puede_escribir = %s,
                puede_rearmar = %s,
                puede_gestionar_usuarios = %s,
                activo = %s,
                actualizado_en = now()
            WHERE id_erp_usuario = %s
            """,
            (
                correo.strip().lower(),
                nombre_completo.strip(),
                _hash_pwd(nueva_password.strip()),
                rol_nombre,
                bool(puede_escribir),
                bool(puede_rearmar),
                bool(puede_gestionar_usuarios),
                bool(activo),
                int(id_erp_usuario),
            ),
        )
        cambio_pwd = " + nueva contraseña"
    else:
        ejecutar(
            """
            UPDATE erp_usuario
            SET correo = %s,
                nombre_completo = %s,
                rol_nombre = %s,
                puede_escribir = %s,
                puede_rearmar = %s,
                puede_gestionar_usuarios = %s,
                activo = %s,
                actualizado_en = now()
            WHERE id_erp_usuario = %s
            """,
            (
                correo.strip().lower(),
                nombre_completo.strip(),
                rol_nombre,
                bool(puede_escribir),
                bool(puede_rearmar),
                bool(puede_gestionar_usuarios),
                bool(activo),
                int(id_erp_usuario),
            ),
        )
        cambio_pwd = ""

    registrar_accion(
        admin_u.get("id_sesion"),
        "EDITAR_USUARIO",
        f"{admin_u['usuario']} actualizó id={id_erp_usuario} ({correo.strip().lower()}, {rol_nombre}, activo={activo}{cambio_pwd})",
    )


def cerrar_sesion_rbac(u: dict) -> None:
    if u.get("id_sesion"):
        try:
            registrar_accion(u["id_sesion"], "LOGOUT_ERP", f"Cierre de sesión de '{u['usuario']}'")
            ejecutar("UPDATE sesion SET ts_logout = now() WHERE id_sesion = %s", (u["id_sesion"],))
        except Exception:
            pass


def registrar_accion(id_sesion: int | None, tipo_accion: str, descripcion: str) -> None:
    if id_sesion is None:
        return
    try:
        ejecutar(
            "INSERT INTO accion_log (id_sesion, tipo_accion, descripcion) VALUES (%s, %s, %s)",
            (id_sesion, tipo_accion, descripcion),
        )
    except Exception:
        pass


# ------------------------------------------------------------ estado y KPIs
def estado_planta() -> dict:
    df = consultar("SELECT * FROM planta WHERE id_planta = %s", (PLANTA_ID,))
    return df.iloc[0].to_dict() if not df.empty else {"en_operacion": True}


def resumen_global() -> dict:
    df = consultar(
        """
        SELECT
          (SELECT count(*) FROM registro_alertas r
             JOIN alarma_config c USING (id_alarma)
            WHERE r.ts_normalizacion IS NULL AND c.es_critica) AS criticas,
          (SELECT count(*) FROM registro_alertas r
             JOIN alarma_config c USING (id_alarma)
            WHERE r.ts_normalizacion IS NULL AND NOT c.es_critica) AS advertencias,
          (SELECT count(*) FROM accion_log) AS info_logs,
          (SELECT count(*) FROM plc) AS total_plcs,
          (SELECT COALESCE(MAX(h.valor), 0)
             FROM historico_telemetria h
             JOIN variable v USING (id_variable)
            WHERE v.tag_isa = 'QT-101') AS piezas_totales,
          (SELECT count(*) FROM historico_telemetria
            WHERE ts_utc > now() - interval '1 hour') AS muestras_1h,
          (SELECT COALESCE(round(100.0 * count(*) FILTER (WHERE calidad = 'GOOD')
                                 / NULLIF(count(*), 0), 1), 100.0)
             FROM historico_telemetria
            WHERE ts_utc > now() - interval '24 hours') AS calidad_pct
        """
    )
    return df.iloc[0].to_dict()


def estado_por_estacion() -> pd.DataFrame:
    return consultar(
        """
        SELECT
            e.id_estacion,
            e.codigo,
            e.nombre AS estacion,
            COUNT(DISTINCT h.ts_utc) AS muestras,
            COUNT(DISTINCT h.ts_utc) FILTER (WHERE h.calidad = 'GOOD') AS muestras_ok,
            COALESCE((
                SELECT COUNT(*)
                FROM registro_alertas r
                JOIN alarma_config c ON c.id_alarma = r.id_alarma
                JOIN variable vx ON vx.id_variable = c.id_variable
                JOIN instrumento ix ON ix.id_instrumento = vx.id_instrumento
                WHERE ix.id_estacion = e.id_estacion
                  AND r.ts_normalizacion IS NULL
                  AND c.es_critica
            ), 0) AS criticas_activas,
            COALESCE((
                SELECT COUNT(*)
                FROM registro_alertas r
                JOIN alarma_config c ON c.id_alarma = r.id_alarma
                JOIN variable vx ON vx.id_variable = c.id_variable
                JOIN instrumento ix ON ix.id_instrumento = vx.id_instrumento
                WHERE ix.id_estacion = e.id_estacion
                  AND r.ts_normalizacion IS NULL
                  AND NOT c.es_critica
            ), 0) AS warnings_activos,
            COALESCE(EXTRACT(EPOCH FROM (MAX(h.ts_utc) - MIN(h.ts_utc))) / 60.0, 0) AS minutos_activos
        FROM estacion e
        LEFT JOIN instrumento i ON i.id_estacion = e.id_estacion
        LEFT JOIN variable v ON v.id_instrumento = i.id_instrumento
        LEFT JOIN historico_telemetria h
               ON h.id_variable = v.id_variable
              AND h.ts_utc > now() - interval '24 hours'
        GROUP BY e.id_estacion, e.codigo, e.nombre, e.orden_secuencia
        ORDER BY e.orden_secuencia
        """
    )


# --------------------------------------------------------------- telemetría
def variables() -> pd.DataFrame:
    return consultar(
        """
        SELECT v.id_variable, v.tag_isa, e.nombre AS estacion,
               v.tipo_funcional, u.simbolo AS unidad, v.rango_min, v.rango_max
        FROM variable v
        JOIN instrumento i ON i.id_instrumento = v.id_instrumento
        JOIN estacion e    ON e.id_estacion    = i.id_estacion
        JOIN unidad u      ON u.id_unidad      = v.id_unidad
        ORDER BY e.orden_secuencia, v.tag_isa
        """
    )


def ultimas_lecturas() -> pd.DataFrame:
    return consultar(
        """
        SELECT DISTINCT ON (v.id_variable)
               e.nombre AS estacion, v.tag_isa, h.valor,
               u.simbolo AS unidad, h.calidad, h.ts_utc
        FROM variable v
        JOIN instrumento i ON i.id_instrumento = v.id_instrumento
        JOIN estacion e    ON e.id_estacion    = i.id_estacion
        JOIN unidad u      ON u.id_unidad      = v.id_unidad
        LEFT JOIN historico_telemetria h ON h.id_variable = v.id_variable
        ORDER BY v.id_variable, h.ts_utc DESC
        """
    )


def serie_telemetria(ids_variable: list[int], desde: datetime, hasta: datetime, limite: int = 8000) -> pd.DataFrame:
    if not ids_variable:
        return pd.DataFrame(columns=["ts_utc", "tag_isa", "valor", "calidad"])
    return consultar(
        """
        SELECT h.ts_utc, v.tag_isa, h.valor, h.calidad
        FROM historico_telemetria h
        JOIN variable v ON v.id_variable = h.id_variable
        WHERE h.id_variable = ANY(%s)
          AND h.ts_utc BETWEEN %s AND %s
        ORDER BY h.ts_utc ASC
        LIMIT %s
        """,
        ([int(i) for i in ids_variable], desde, hasta, limite),
    )


def muestras_por_hora(horas: int = 12) -> pd.DataFrame:
    return consultar(
        """
        SELECT date_trunc('hour', ts_utc) AS hora,
               COUNT(*) AS muestras,
               COALESCE(MAX(valor) FILTER (WHERE v.tag_isa = 'QT-101'), 0) AS piezas
        FROM historico_telemetria h
        JOIN variable v USING (id_variable)
        WHERE h.ts_utc > now() - (%s || ' hours')::interval
        GROUP BY 1
        ORDER BY 1
        """,
        (horas,),
    )


# ------------------------------------------------------------------ alarmas
def alertas(solo_activas: bool = True, limite: int = 200) -> pd.DataFrame:
    filtro = "WHERE r.ts_normalizacion IS NULL" if solo_activas else ""
    return consultar(
        f"""
        SELECT r.ts_activacion, e.nombre AS estacion, v.tag_isa, c.tipo,
               CASE WHEN c.es_critica THEN 'CRITICA' ELSE 'ADVERTENCIA' END AS severidad,
               r.valor_detectado, r.detalle, r.ts_normalizacion
        FROM registro_alertas r
        JOIN alarma_config c ON c.id_alarma = r.id_alarma
        JOIN variable v      ON v.id_variable = c.id_variable
        JOIN instrumento i   ON i.id_instrumento = v.id_instrumento
        JOIN estacion e      ON e.id_estacion = i.id_estacion
        {filtro}
        ORDER BY r.ts_activacion DESC
        LIMIT %s
        """,
        (limite,),
    )


def pareto_alarmas(dias: int = 30) -> pd.DataFrame:
    return consultar(
        """
        SELECT c.tipo || ' (' || v.tag_isa || ')' AS categoria,
               COUNT(*) AS frecuencia
        FROM registro_alertas r
        JOIN alarma_config c ON c.id_alarma = r.id_alarma
        JOIN variable v      ON v.id_variable = c.id_variable
        WHERE r.ts_activacion > now() - (%s || ' days')::interval
        GROUP BY 1
        ORDER BY frecuencia DESC
        LIMIT 7
        """,
        (dias,),
    )


def rearmar_planta(u: dict) -> str:
    if not u.get("id_sesion"):
        return "DENEGADO (sin sesión autenticada en BD)"
    filas = ejecutar(
        "CALL sp_rearmar_planta(%s, %s, NULL)",
        (PLANTA_ID, int(u["id_sesion"])),
        devolver=True,
    )
    return filas[0]["p_resultado"] if filas else "Sin respuesta"


# ---------------------------------------------------------------- auditoría
def log_acciones(limite: int = 100) -> pd.DataFrame:
    return consultar(
        "SELECT id_sesion, tipo_accion, descripcion FROM accion_log ORDER BY 1 DESC LIMIT %s",
        (limite,),
    )