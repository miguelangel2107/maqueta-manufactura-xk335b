"""XK-335B · ETN-1000 · Dashboard ERP SmartFactory (ERP-01..ERP-09 + RBAC + Gestión de Usuarios).

Ejecutar desde dashboard_lab7:
    streamlit run app.py
"""
from __future__ import annotations

from datetime import datetime, timedelta
import altair as alt
import pandas as pd
import psycopg2
import streamlit as st

import repositorio as repo

st.set_page_config(
    page_title="SmartFactory · XK-335B Dashboard ERP",
    page_icon="🏭",
    layout="wide",
    initial_sidebar_state="expanded",
)

# =============================================================== ESTILOS FIGMA
st.markdown(
    """
    <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');

    html, body, [class*="css"] { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; }
    .stApp { background-color: #F8FAFC; color: #0F172A; }
    #MainMenu, footer { visibility: hidden; }
    header[data-testid="stHeader"] { background: #F8FAFC; }
    .block-container { padding-top: 1.4rem; padding-bottom: 2rem; max-width: 1400px; }

    /* Botón de abrir/cerrar menú lateral siempre visible */
    button[data-testid="stExpandSidebarButton"],
    button[data-testid="baseButton-headerNoPadding"] {
        background-color: #0D1321 !important;
        color: #FFFFFF !important;
        border-radius: 8px !important;
    }
    button[data-testid="stExpandSidebarButton"] svg { fill: #FFFFFF !important; color: #FFFFFF !important; }

    /* BOTONES EN CONTENIDO PRINCIPAL: fondo blanco + texto oscuro (arregla negro sobre negro) */
    section[data-testid="stMain"] button[kind="secondary"],
    section[data-testid="stMain"] .stDownloadButton > button {
        background-color: #FFFFFF !important;
        color: #0F172A !important;
        border: 1px solid #CBD5E1 !important;
        border-radius: 9px !important;
        font-weight: 500 !important;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04) !important;
    }
    section[data-testid="stMain"] button[kind="secondary"]:hover,
    section[data-testid="stMain"] .stDownloadButton > button:hover {
        background-color: #EFF6FF !important;
        border-color: #2563EB !important;
        color: #1D4ED8 !important;
    }
    section[data-testid="stMain"] button[kind="primary"] {
        background-color: #2563EB !important;
        color: #FFFFFF !important;
        border: 1px solid #2563EB !important;
        border-radius: 9px !important;
        font-weight: 600 !important;
    }
    section[data-testid="stMain"] button[kind="primary"]:hover {
        background-color: #1D4ED8 !important;
        color: #FFFFFF !important;
    }
    section[data-testid="stMain"] button:disabled {
        background-color: #E2E8F0 !important;
        color: #94A3B8 !important;
        border-color: #CBD5E1 !important;
        opacity: 0.85 !important;
    }

    /* Sidebar oscuro SmartFactory */
    section[data-testid="stSidebar"] {
        background-color: #0D1321 !important;
        border-right: 1px solid #1E293B;
        min-width: 255px !important;
    }
    section[data-testid="stSidebar"] * { color: #CBD5E1; }
    section[data-testid="stSidebar"] button {
        text-align: left !important;
        justify-content: flex-start !important;
        border-radius: 8px !important;
        border: 1px solid transparent !important;
        padding: 0.45rem 0.75rem !important;
        font-size: 13.5px !important;
    }
    section[data-testid="stSidebar"] button[kind="secondary"] {
        background: transparent !important;
        color: #CBD5E1 !important;
    }
    section[data-testid="stSidebar"] button[kind="secondary"]:hover {
        background: #1E293B !important;
        color: #FFFFFF !important;
    }
    section[data-testid="stSidebar"] button[kind="primary"] {
        background: #2563EB !important;
        color: #FFFFFF !important;
        font-weight: 600 !important;
    }

    .sf-brand {
        display: flex; align-items: center; gap: 10px;
        padding: 4px 4px 16px 4px; border-bottom: 1px solid #1E293B; margin-bottom: 12px;
    }
    .sf-logo {
        width: 34px; height: 34px; border-radius: 8px; background: #2563EB;
        color: #FFFFFF !important; font-weight: 700; font-size: 18px;
        display: flex; align-items: center; justify-content: center;
    }
    .sf-title { font-size: 17px; font-weight: 700; color: #FFFFFF !important; line-height: 1.1; }
    .sf-sub { font-size: 11px; color: #64748B !important; }
    .sf-nav-group {
        font-size: 10px; font-weight: 700; letter-spacing: 0.08em;
        color: #64748B !important; text-transform: uppercase;
        margin: 12px 0 6px 6px;
    }
    .sf-user-card {
        background: #151E32; border: 1px solid #1E293B; border-radius: 10px;
        padding: 10px 12px; margin-top: 14px; margin-bottom: 8px;
    }
    .sf-user-name { font-size: 13px; font-weight: 600; color: #FFFFFF !important; }
    .sf-user-role { font-size: 11px; color: #94A3B8 !important; }

    /* Topbar blanca */
    .sf-topbar {
        background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px;
        padding: 12px 20px; margin-bottom: 14px;
        display: flex; justify-content: space-between; align-items: center;
    }
    .sf-crumb { font-size: 14px; color: #64748B; }
    .sf-crumb b { color: #0F172A; }
    .sf-pill-ok { color: #0F172A; font-size: 13px; font-weight: 500; display: flex; align-items: center; gap: 8px; }
    .sf-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }

    /* Cards y KPIs */
    .sf-card {
        background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px;
        padding: 16px 18px; margin-bottom: 14px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }
    .sf-kpi-label { font-size: 12px; color: #64748B; font-weight: 500; margin-bottom: 6px; }
    .sf-kpi-val { font-size: 28px; font-weight: 700; color: #0F172A; line-height: 1.1; }
    .sf-kpi-sub { font-size: 12px; margin-top: 6px; font-weight: 500; }

    /* Semáforo */
    .st-box {
        background: #FFFFFF; border-radius: 14px; padding: 16px 10px; text-align: center;
        border: 2px solid #10B981; margin-bottom: 10px;
    }
    .st-box.warn { border-color: #F59E0B; }
    .st-box.err  { border-color: #EF4444; }
    .st-circle { width: 54px; height: 54px; border-radius: 50%; margin: 10px auto 8px auto; }
    .st-name { font-size: 14px; font-weight: 700; color: #0F172A; }
    .st-status { font-size: 13px; font-weight: 600; }
    .st-meta { font-size: 12px; color: #64748B; margin-top: 2px; }

    /* Tabla OEE */
    .oee-table { width: 100%; border-collapse: collapse; background: #FFFFFF; font-size: 14px; }
    .oee-table th {
        text-align: left; padding: 12px 14px; font-size: 11px; letter-spacing: 0.04em;
        color: #94A3B8; text-transform: uppercase; border-bottom: 1px solid #E2E8F0;
    }
    .oee-table td { padding: 13px 14px; border-bottom: 1px solid #F1F5F9; color: #334155; }
    .oee-table tr:last-child td { border-bottom: none; font-weight: 700; color: #0F172A; background: #F8FAFC; }
    .oee-bar-bg { width: 110px; height: 10px; background: #E2E8F0; border-radius: 6px; display: inline-block; vertical-align: middle; margin-right: 8px; overflow: hidden; }
    .oee-bar-fill { height: 100%; border-radius: 6px; }

    /* Kanban */
    .kb-col { border-radius: 12px; padding: 12px; margin-bottom: 8px; }
    .kb-todo { background: #FEF2F2; }
    .kb-prog { background: #FEFCE8; }
    .kb-done { background: #F0FDF4; }
    .kb-head { text-align: center; font-size: 12px; font-weight: 700; letter-spacing: 0.05em; margin-bottom: 10px; }
    .kb-card {
        background: #FFFFFF; border-radius: 10px; padding: 11px 13px; margin-bottom: 8px;
        border: 1.5px solid #E2E8F0; border-top-width: 3px;
    }
    .kb-badge { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; margin-left: 6px; }

    /* RBAC */
    .rbac-lock {
        background: #FFFBEB; border: 1px solid #FCD34D; border-left: 5px solid #F59E0B;
        color: #78350F; padding: 12px 16px; border-radius: 10px; font-size: 13px; margin-bottom: 14px;
    }
    .rbac-ok {
        background: #ECFDF5; border: 1px solid #6EE7B7; border-left: 5px solid #10B981;
        color: #065F46; padding: 12px 16px; border-radius: 10px; font-size: 13px; margin-bottom: 14px;
    }
    .tl-item { display: flex; align-items: flex-start; gap: 12px; padding-bottom: 14px; }
    .tl-dot { width: 12px; height: 12px; border-radius: 50%; margin-top: 4px; flex-shrink: 0; }
    </style>
    """,
    unsafe_allow_html=True,
)


# =============================================================== UTILIDADES
def fix_txt(s) -> str:
    if not isinstance(s, str):
        return "" if s is None else str(s)
    try:
        return s.encode("latin1").decode("utf-8")
    except Exception:
        return s


def estilo_altair(chart):
    return (
        chart.configure(background="#FFFFFF")
        .configure_view(stroke=None, fill="#FFFFFF")
        .configure_axis(labelColor="#475569", titleColor="#334155", gridColor="#F1F5F9")
        .configure_title(color="#0F172A", fontSize=14, anchor="start")
        .configure_legend(labelColor="#334155", titleColor="#0F172A")
    )


def ir_a(pagina: str) -> None:
    st.session_state.pagina = pagina
    st.rerun()


def init_estado() -> None:
    if "pagina" not in st.session_state:
        st.session_state.pagina = "ERP-01 Overview"
    if "ordenes_ot" not in st.session_state:
        st.session_state.ordenes_ot = [
            {"id": "OT-0125", "prio": "URGENTE", "titulo": "Sensor mordaza ZS-401", "estacion": "Procesamiento",
             "detalle": "Verificación de altura y prensa", "estado": "POR HACER"},
            {"id": "OT-0124", "prio": "ALTA", "titulo": "Variador cinta ST-501", "estacion": "Selección",
             "detalle": "Revisión Powtran PI9100A", "estado": "POR HACER"},
            {"id": "OT-0122", "prio": "ALTA", "titulo": "Ajuste pinza ZS-301", "estacion": "Ensamblaje",
             "detalle": "En revisión técnica", "estado": "EN PROGRESO"},
            {"id": "OT-0120", "prio": "BAJA", "titulo": "Cambio de cabezal", "estacion": "Alimentación",
             "detalle": "Completada en turno actual", "estado": "HECHAS HOY"},
        ]
    if "piezas_cola" not in st.session_state:
        st.session_state.piezas_cola = [
            {"codigo": "P-0023", "estacion": "Procesamiento", "sensor": "ZS-401 / ZS-402",
             "hora": "15:14:29", "estado": "RECHAZADA",
             "motivo": "El sensor de prensa/mordaza no confirmó la pieza dentro del tiempo esperado."},
            {"codigo": "P-0019", "estacion": "Selección", "sensor": "ZS-502",
             "hora": "14:52:10", "estado": "EN REVISIÓN",
             "motivo": "Desvío en entrada de cinta transportadora durante ciclo de clasificación."},
            {"codigo": "P-0014", "estacion": "Ensamblaje", "sensor": "ZS-301",
             "hora": "14:18:05", "estado": "RECHAZADA",
             "motivo": "Cierre incompleto de pinza neumática en estación de Ensamblaje."},
        ]
    if "pieza_sel" not in st.session_state:
        st.session_state.pieza_sel = "P-0023"


init_estado()


# ============================================================= LOGIN ERP
def pantalla_login() -> None:
    try:
        repo.asegurar_tabla_usuarios()
    except psycopg2.OperationalError as e:
        st.error(f"No se pudo conectar a PostgreSQL (`xk335b_telemetria:5433`). Revise `configuracion.env`.\n\n{e}")
        return

    izq, der = st.columns([1.05, 1.45], gap="large")
    with izq:
        st.markdown(
            """
            <div style="background:#0D1321; color:#FFFFFF; min-height:85vh; padding:48px 40px;
                        border-radius:14px; display:flex; flex-direction:column; justify-content:space-between;">
              <div>
                <div style="font-size:12px; letter-spacing:0.12em; color:#94A3B8; font-weight:600; margin-bottom:24px;">
                    UMSA · INGENIERÍA ELECTRÓNICA
                </div>
                <div style="font-size:42px; font-weight:800; line-height:1.1; color:#FFFFFF;">XK-335B</div>
                <div style="font-size:22px; color:#CBD5E1; margin-top:6px;">Dashboard ERP</div>
                <div style="width:42px; height:4px; background:#3B82F6; border-radius:2px; margin:22px 0;"></div>
                <div style="font-size:15px; color:#94A3B8; line-height:1.8;">
                    Plataforma de gestión de producción<br>
                    Planta de manufactura flexible<br>
                    <span style="color:#64748B;">Nivel 4 — ISA-95 · ETN-1000</span>
                </div>
              </div>
              <div style="font-size:12px; color:#64748B;">Base de datos: xk335b_telemetria (PostgreSQL)</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    with der:
        st.markdown("<div style='height:50px;'></div>", unsafe_allow_html=True)
        _, centro, _ = st.columns([0.1, 0.8, 0.1])
        with centro:
            st.markdown("<h1 style='margin-bottom:4px; font-size:30px;'>Iniciar sesión</h1>", unsafe_allow_html=True)
            st.markdown("<p style='color:#64748B; margin-bottom:20px;'>Ingresá con tus credenciales registradas en PostgreSQL</p>",
                        unsafe_allow_html=True)
            with st.form("login_figma"):
                correo = st.text_input("Correo institucional", value="ingeniero@umsa.bo")
                pwd = st.text_input("Contraseña", type="password", value="1234")
                entrar = st.form_submit_button("Ingresar al Dashboard", type="primary", use_container_width=True)

            if entrar:
                datos = repo.autenticar_erp(correo, pwd)
                if datos:
                    st.session_state.usuario = datos
                    st.session_state.pagina = "ERP-01 Overview"
                    st.rerun()
                else:
                    st.error("Credenciales incorrectas o usuario inactivo.")

            with st.expander("Cuentas iniciales de prueba (clave: 1234)"):
                st.markdown(
                    "- **Ingeniero** (acceso total + usuarios): `ingeniero@umsa.bo`\n"
                    "- **Supervisor** (acceso total + usuarios): `supervisor@umsa.bo`\n"
                    "- **Investigador** (solo lectura RBAC): `investigador@umsa.bo`\n"
                    "- **Público General** (solo lectura RBAC): `publico@umsa.bo`"
                )


if "usuario" not in st.session_state:
    pantalla_login()
    st.stop()

U = st.session_state.usuario
BLOQUEADO = not U["puede_escribir"]
PUEDE_USUARIOS = U["rol"] in ("Supervisor", "Ingeniero") and U.get("puede_gestionar_usuarios", False)

# ============================================================== BARRA LATERAL
MENU_OPERACION = [
    ("ERP-01 Overview",     "🏠  Overview"),
    ("ERP-02 KPIs turno",   "📈  KPIs del turno"),
    ("ERP-03 Tendencias",   "📊  Tendencias"),
    ("ERP-04 Pareto",       "⚠️  Alarmas (Pareto)"),
    ("ERP-05 Trazabilidad", "🔍  Trazabilidad"),
    ("ERP-06 Cola piezas",  "📦  Piezas con problema"),
    ("ERP-07 Ficha pieza",  "🧾  Ficha de pieza"),
    ("ERP-08 Kanban OT",    "🛠️  Mantenimiento (OT)"),
    ("ERP-09 Semáforo",     "🚦  Semáforo planta"),
]

MENU_CONTROL = [
    ("Control LQR (RBAC)",  "🎛️  Control LQR (RBAC)"),
]
if PUEDE_USUARIOS:
    MENU_CONTROL.append(("Gestión de Usuarios", "👥  Gestión de Usuarios"))

with st.sidebar:
    st.markdown(
        """
        <div class="sf-brand">
            <div class="sf-logo">E</div>
            <div>
                <div class="sf-title">SmartFactory</div>
                <div class="sf-sub">XK-335B · ERP</div>
            </div>
        </div>
        """,
        unsafe_allow_html=True,
    )
    st.markdown("<div class='sf-nav-group'>Operación Planta</div>", unsafe_allow_html=True)
    for clave, etiqueta in MENU_OPERACION:
        activo = st.session_state.pagina == clave
        if st.button(etiqueta, key=f"nav_{clave}", type="primary" if activo else "secondary", use_container_width=True):
            ir_a(clave)

    st.markdown("<div class='sf-nav-group'>Control y Seguridad</div>", unsafe_allow_html=True)
    for clave, etiqueta in MENU_CONTROL:
        activo = st.session_state.pagina == clave
        if st.button(etiqueta, key=f"nav_{clave}", type="primary" if activo else "secondary", use_container_width=True):
            ir_a(clave)

    st.markdown(
        f"""
        <div class="sf-user-card">
            <div class="sf-user-name">{U['nombre_completo']}</div>
            <div class="sf-user-role">{U['usuario']}</div>
            <div class="sf-user-role">Rol: <b>{U['rol']}</b> · {"Escritura" if U['puede_escribir'] else "Solo Lectura"}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )
    if st.button("🚪  Cerrar sesión", key="btn_logout", use_container_width=True):
        repo.cerrar_sesion_rbac(U)
        st.session_state.clear()
        st.rerun()


# ============================================================ HELPERS DE DATOS
def render_topbar() -> None:
    est = repo.estado_planta()
    activa = est.get("en_operacion", True)
    color = "#10B981" if activa else "#EF4444"
    texto = "Planta Activa" if activa else "Planta Detenida"
    st.markdown(
        f"""
        <div class="sf-topbar">
            <div class="sf-crumb"><b>XK-335B</b> &nbsp;/&nbsp; Dashboard ERP &nbsp;/&nbsp; {st.session_state.pagina}</div>
            <div class="sf-pill-ok">{texto} <span class="sf-dot" style="background:{color};"></span></div>
        </div>
        """,
        unsafe_allow_html=True,
    )
    # Botón visible en TODAS las pantallas secundarias para regresar al Menú Principal
    if st.session_state.pagina != "ERP-01 Overview":
        col_back, _ = st.columns([1.4, 5])
        if col_back.button("← Volver al Menú Principal", key=f"back_home_{st.session_state.pagina}"):
            ir_a("ERP-01 Overview")


def calcular_kpis_estacion() -> pd.DataFrame:
    df = repo.estado_por_estacion()
    if df.empty:
        return df
    df["estacion"] = df["estacion"].apply(fix_txt)
    df["ciclos"] = (df["muestras"] // 10).clip(lower=0).astype(int)
    df["correctos"] = (df["muestras_ok"] // 10).clip(lower=0).astype(int)
    df["rechazo_pct"] = [
        round(100.0 * (c - ok) / c, 1) if c > 0 else 0.0
        for c, ok in zip(df["ciclos"], df["correctos"])
    ]
    df["oee"] = [
        max(0, min(100, int(round((100.0 - r.rechazo_pct) - r.criticas_activas * 18 - r.warnings_activos * 8))))
        if r.muestras > 0 else 0
        for r in df.itertuples()
    ]
    return df


# ========================================================== ERP-01 OVERVIEW
def vista_overview() -> None:
    c_tit, c_auto = st.columns([4, 1])
    with c_tit:
        st.markdown("<h2 style='margin:0;'>Vista general — Planta XK-335B</h2>", unsafe_allow_html=True)
        st.caption(f"Base de datos: `xk335b_telemetria` · {datetime.now():%d %b %Y %H:%M}")
    vivo = c_auto.toggle("Auto-actualizar (5 s)", value=True)

    @st.fragment(run_every=5 if vivo else None)
    def panel_overview():
        g = repo.resumen_global()
        df_est = calcular_kpis_estacion()
        oee_global = int(df_est["oee"].mean()) if not df_est.empty and df_est["muestras"].sum() > 0 else int(g["calidad_pct"])
        piezas = int(g["piezas_totales"] or 0)
        muestras_1h = int(g["muestras_1h"] or 0)
        rechazo = round(100.0 - float(g["calidad_pct"] or 100.0), 1)

        k1, k2, k3, k4 = st.columns(4)
        k1.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>OEE / Calidad global</div><div class='sf-kpi-val'>{oee_global}%</div><div class='sf-kpi-sub' style='color:#059669;'>▲ En línea con PostgreSQL</div></div>", unsafe_allow_html=True)
        k2.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>Muestras última hora</div><div class='sf-kpi-val'>{muestras_1h:,}</div><div class='sf-kpi-sub' style='color:#2563EB;'>Captura cíclica cada 0.5 s</div></div>", unsafe_allow_html=True)
        k3.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>Tasa de rechazo / desvío</div><div class='sf-kpi-val'>{rechazo}%</div><div class='sf-kpi-sub' style='color:{'#DC2626' if rechazo > 2 else '#059669'};'>Validado por trigger PG</div></div>", unsafe_allow_html=True)
        k4.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>Piezas totales (QT-101)</div><div class='sf-kpi-val'>{piezas:04d}</div><div class='sf-kpi-sub' style='color:#64748B;'>Meta turno: 320 piezas</div></div>", unsafe_allow_html=True)

        # Accesos rápidos según el organigrama
        b1, b2, b3, b4, b5 = st.columns(5)
        if b1.button("📈 Ver KPIs turno", use_container_width=True): ir_a("ERP-02 KPIs turno")
        if b2.button("📊 Ver Tendencias", use_container_width=True): ir_a("ERP-03 Tendencias")
        if b3.button("⚠️ Ver Pareto", use_container_width=True): ir_a("ERP-04 Pareto")
        if b4.button("🔍 Trazabilidad", use_container_width=True): ir_a("ERP-05 Trazabilidad")
        if b5.button("🚦 Semáforo", use_container_width=True): ir_a("ERP-09 Semáforo")

        izq, der = st.columns([2.2, 1])
        with izq:
            st.markdown("<div class='sf-card'><div style='font-weight:700; font-size:15px;'>Actividad de telemetría — últimas 12 h</div><div style='font-size:12px; color:#64748B; margin-bottom:8px;'>Fuente: historico_telemetria</div>", unsafe_allow_html=True)
            df_h = repo.muestras_por_hora(12)
            if df_h.empty:
                st.info("Sin muestras en las últimas 12 horas. Ejecuta `lector_mqtt_xk335b.py`.")
            else:
                chart = estilo_altair(
                    alt.Chart(df_h)
                    .mark_area(line={"color": "#2563EB", "strokeWidth": 2.5}, color="#DBEAFE")
                    .encode(
                        x=alt.X("hora:T", title="Hora", axis=alt.Axis(format="%H:%M")),
                        y=alt.Y("muestras:Q", title="Muestras / hora"),
                        tooltip=[alt.Tooltip("hora:T", title="Hora", format="%H:%M"),
                                 alt.Tooltip("muestras:Q", title="Muestras"),
                                 alt.Tooltip("piezas:Q", title="Piezas QT-101")],
                    )
                    .properties(height=250)
                )
                st.altair_chart(chart, use_container_width=True)
            st.markdown("</div>", unsafe_allow_html=True)

        with der:
            crit = int(g["criticas"] or 0)
            warn = int(g["advertencias"] or 0)
            logs = int(g["info_logs"] or 0)
            total_plcs = max(int(g["total_plcs"] or 5), 1)
            st.markdown(
                f"""
                <div class="sf-card">
                    <div style="font-size:12px; font-weight:700; letter-spacing:0.05em; margin-bottom:12px;">ALARMAS ACTIVAS</div>
                    <div style="display:flex; justify-content:space-between; margin-bottom:8px; font-size:14px;">
                        <span><span class="sf-dot" style="background:#EF4444; margin-right:8px;"></span>Critical Faults</span><b style="color:#DC2626;">{crit}</b></div>
                    <div style="display:flex; justify-content:space-between; margin-bottom:8px; font-size:14px;">
                        <span><span class="sf-dot" style="background:#F59E0B; margin-right:8px;"></span>Warnings</span><b style="color:#D97706;">{warn}</b></div>
                    <div style="display:flex; justify-content:space-between; margin-bottom:16px; font-size:14px;">
                        <span><span class="sf-dot" style="background:#3B82F6; margin-right:8px;"></span>Info Logs</span><b style="color:#2563EB;">{logs}</b></div>
                    <hr style="border:none; border-top:1px solid #E2E8F0; margin:12px 0;">
                    <div style="font-size:12px; font-weight:700; letter-spacing:0.05em; margin-bottom:10px;">ESTADO PLCS</div>
                    <div style="margin-bottom:8px; font-size:13px;"><span class="sf-dot" style="background:#10B981; margin-right:8px;"></span><b>{max(total_plcs - crit, 0)} en RUN</b></div>
                    <div style="margin-bottom:8px; font-size:13px;"><span class="sf-dot" style="background:#F59E0B; margin-right:8px;"></span><b>{warn} con warning</b></div>
                    <div style="font-size:13px;"><span class="sf-dot" style="background:#10B981; margin-right:8px;"></span><b>Enlace MQTT → PG OK</b></div>
                </div>
                """,
                unsafe_allow_html=True,
            )

    panel_overview()


# ======================================================== ERP-02 KPIS TURNO
def vista_kpis() -> None:
    df_est = calcular_kpis_estacion()
    c1, c2 = st.columns([4, 1])
    with c1:
        st.markdown("<h2 style='margin:0;'>KPIs del turno actual</h2>", unsafe_allow_html=True)
        st.caption(f"Supervisor: {U['nombre_completo']} · Rol: {U['rol']} · Datos reales desde `xk335b_telemetria`")
    with c2:
        st.download_button("⬇ Exportar CSV", df_est.to_csv(index=False).encode("utf-8"),
                           "kpis_turno_xk335b.csv", "text/csv", use_container_width=True)

    filas = []
    for r in df_est.itertuples():
        dot = "#EF4444" if r.criticas_activas > 0 else ("#F59E0B" if r.warnings_activos > 0 else "#10B981")
        oee_c = "#10B981" if r.oee >= 80 else ("#F59E0B" if r.oee >= 70 else "#EF4444")
        mins = int(round(r.minutos_activos))
        filas.append(
            f"<tr><td><span class='sf-dot' style='background:{dot}; margin-right:8px;'></span>{r.estacion}</td>"
            f"<td>{r.ciclos:04d}</td><td>{r.correctos:04d}</td><td>{r.rechazo_pct:.1f}%</td>"
            f"<td><span class='oee-bar-bg'><span class='oee-bar-fill' style='width:{r.oee}%; background:{oee_c};'></span></span>{r.oee}%</td>"
            f"<td>{mins // 60} h {mins % 60:02d} min</td></tr>"
        )

    tot_c = int(df_est["ciclos"].sum()) if not df_est.empty else 0
    tot_ok = int(df_est["correctos"].sum()) if not df_est.empty else 0
    tot_r = round(100.0 * (tot_c - tot_ok) / tot_c, 1) if tot_c > 0 else 0.0
    tot_oee = int(df_est["oee"].mean()) if not df_est.empty else 0
    tot_col = "#10B981" if tot_oee >= 80 else ("#F59E0B" if tot_oee >= 70 else "#EF4444")
    filas.append(
        f"<tr><td>Total planta</td><td>{tot_c:04d}</td><td>{tot_ok:04d}</td><td>{tot_r:.1f}%</td>"
        f"<td><span class='oee-bar-bg'><span class='oee-bar-fill' style='width:{tot_oee}%; background:{tot_col};'></span></span>{tot_oee}%</td>"
        f"<td>Últimas 24 h</td></tr>"
    )
    st.markdown(
        "<div class='sf-card' style='padding:0; overflow:hidden;'><table class='oee-table'><thead><tr>"
        "<th>Estación</th><th>Ciclos</th><th>Correct.</th><th>Rechazo</th><th>OEE</th><th>Tiempo Activo</th>"
        "</tr></thead><tbody>" + "".join(filas) + "</tbody></table></div>",
        unsafe_allow_html=True,
    )

    st.subheader("Últimas lecturas registradas por variable")
    ult = repo.ultimas_lecturas()
    if not ult.empty:
        ult["estacion"] = ult["estacion"].apply(fix_txt)
    st.dataframe(ult, hide_index=True, use_container_width=True)


# ======================================================== ERP-03 TENDENCIAS
def vista_tendencias() -> None:
    st.markdown("<h2 style='margin:0;'>Tendencias históricas y telemetría</h2>", unsafe_allow_html=True)
    vars_df = repo.variables()
    vars_df["estacion"] = vars_df["estacion"].apply(fix_txt)
    opciones = {f"{r.tag_isa} · {r.estacion} ({r.unidad})": int(r.id_variable) for r in vars_df.itertuples()}

    f1, f2 = st.columns([3, 1])
    elegidas = f1.multiselect("Variables a graficar", list(opciones), default=list(opciones)[:3])
    ventana = f2.selectbox("Ventana", ["Últimos 15 min", "Última hora", "Últimas 6 h", "Últimas 24 h"], index=1)
    deltas = {"Últimos 15 min": 15, "Última hora": 60, "Últimas 6 h": 360, "Últimas 24 h": 1440}

    ahora = datetime.now().astimezone()
    df = repo.serie_telemetria([opciones[e] for e in elegidas], ahora - timedelta(minutes=deltas[ventana]), ahora)

    izq, der = st.columns([2.2, 1])
    with izq:
        st.markdown("<div class='sf-card'>", unsafe_allow_html=True)
        if df.empty:
            st.info("No hay lecturas en la ventana seleccionada.")
        else:
            df["ts_utc"] = pd.to_datetime(df["ts_utc"], utc=True)
            for tag, g in df.groupby("tag_isa", sort=False):
                chart = estilo_altair(
                    alt.Chart(g)
                    .mark_line(color="#2563EB", strokeWidth=2)
                    .encode(
                        x=alt.X("ts_utc:T", title="Tiempo (UTC)"),
                        y=alt.Y("valor:Q", title=tag, scale=alt.Scale(zero=False)),
                        tooltip=[alt.Tooltip("ts_utc:T", title="Hora", format="%H:%M:%S"),
                                 alt.Tooltip("valor:Q", title=tag), alt.Tooltip("calidad:N", title="Calidad")],
                    )
                    .properties(height=185, title=f"Tendencia — {tag}")
                    .interactive()
                )
                st.altair_chart(chart, use_container_width=True)
            st.download_button("⬇ Descargar serie CSV", df.to_csv(index=False).encode("utf-8"),
                               "tendencias_xk335b.csv", "text/csv")
        st.markdown("</div>", unsafe_allow_html=True)

    with der:
        g = repo.resumen_global()
        st.markdown(
            f"<div class='sf-card'><div style='font-size:15px; font-weight:700; margin-bottom:14px;'>Resumen de Desempeño</div>"
            f"<div class='sf-kpi-label'>CALIDAD DE DATOS (24 H)</div><div style='font-size:28px; font-weight:700; margin-bottom:14px;'>{float(g['calidad_pct'] or 100):.1f}%</div>"
            f"<div class='sf-kpi-label'>PIEZAS TOTALES (QT-101)</div><div style='font-size:28px; font-weight:700; margin-bottom:14px;'>{int(g['piezas_totales'] or 0):,}</div>"
            f"<div class='sf-kpi-label'>VARIABLES REGISTRADAS</div><div style='font-size:22px; font-weight:700; color:#2563EB;'>{len(vars_df)} tags ISA</div></div>",
            unsafe_allow_html=True,
        )


# ============================================================ ERP-04 PARETO
def vista_pareto() -> None:
    st.markdown("<h2 style='margin:0;'>Análisis Pareto — Últimos 30 días</h2>", unsafe_allow_html=True)
    al_hist = repo.alertas(solo_activas=False)
    if not al_hist.empty:
        al_hist["estacion"] = al_hist["estacion"].apply(fix_txt)
    st.caption(f"Total: {len(al_hist)} eventos registrados en `registro_alertas`")

    df_p = repo.pareto_alarmas(30)
    izq, der = st.columns([2.1, 1])

    with izq:
        st.markdown("<div class='sf-card'><div style='font-weight:700; font-size:15px; margin-bottom:10px;'>Frecuencia por tipo de alarma</div>", unsafe_allow_html=True)
        if df_p.empty:
            st.success("Sin fallas registradas en los últimos 30 días (planta estable).")
        else:
            df_p["acum_pct"] = (df_p["frecuencia"].cumsum() / df_p["frecuencia"].sum() * 100).round(1)
            bars = alt.Chart(df_p).mark_bar(color="#2563EB", cornerRadiusTopLeft=4, cornerRadiusTopRight=4).encode(
                x=alt.X("categoria:N", sort="-y", title=None),
                y=alt.Y("frecuencia:Q", title="Eventos"),
                tooltip=["categoria", "frecuencia", "acum_pct"],
            )
            line = alt.Chart(df_p).mark_line(color="#DC2626", point=True, strokeWidth=2.5).encode(
                x=alt.X("categoria:N", sort="-y"),
                y=alt.Y("acum_pct:Q", title="% Acumulado", scale=alt.Scale(domain=[0, 100])),
            )
            st.altair_chart(estilo_altair(alt.layer(bars, line).resolve_scale(y="independent").properties(height=270)),
                            use_container_width=True)
        st.markdown("</div>", unsafe_allow_html=True)

    with der:
        top_html = "".join(f"<li>{r.categoria} — <b>{r.frecuencia}</b></li>" for r in df_p.head(5).itertuples())
        st.markdown(
            f"<div class='sf-card'><div style='font-size:15px; font-weight:700; margin-bottom:10px;'>Top 5 fallas</div>"
            f"<ol style='padding-left:18px; color:#334155; font-size:13px; line-height:1.7;'>{top_html or '<li>Sin alarmas registradas.</li>'}</ol></div>",
            unsafe_allow_html=True,
        )
        if st.button("🔄 Rearmar planta (`sp_rearmar_planta`)", type="primary", disabled=not U["puede_rearmar"], use_container_width=True):
            res = repo.rearmar_planta(U)
            #st.success(f"PostgreSQL: {res}") if res == "REARMADA" else st.error(f"PostgreSQL: {res}")
            if res == "REARMADA":
                st.success(f"PostgreSQL: {res}")
            else:
                st.error(f"PostgreSQL: {res}")
        if st.button("📦 Ir a Cola de piezas (ERP-06)", use_container_width=True): ir_a("ERP-06 Cola piezas")
        if st.button("🛠️ Ir a Kanban OT (ERP-08)", use_container_width=True): ir_a("ERP-08 Kanban OT")
        if not U["puede_rearmar"]:
            st.caption(f"🔒 Rearme bloqueado por RBAC para **{U['rol']}**.")

    st.subheader("Detalle de alertas")
    solo_act = st.radio("Filtro", ["Solo activas", "Historial completo"], horizontal=True) == "Solo activas"
    al_show = repo.alertas(solo_activas=solo_act)
    if not al_show.empty:
        al_show["estacion"] = al_show["estacion"].apply(fix_txt)
    st.dataframe(al_show, hide_index=True, use_container_width=True)


# ======================================================= ERP-05 TRAZABILIDAD
def vista_trazabilidad() -> None:
    st.markdown("<h2 style='margin:0;'>Trazabilidad de proceso por estación</h2>", unsafe_allow_html=True)
    st.caption("Consulta en vivo de eventos y activaciones de sensores en `historico_telemetria`")

    vars_df = repo.variables()
    vars_df["estacion"] = vars_df["estacion"].apply(fix_txt)
    estaciones = ["(Todas)"] + vars_df["estacion"].drop_duplicates().tolist()

    c1, c2, c3 = st.columns([2, 1, 1])
    est_sel = c1.selectbox("Filtrar por estación", estaciones)
    mins = c2.selectbox("Ventana", [15, 60, 360, 1440], index=1, format_func=lambda m: f"Últimos {m} min")
    solo_activos = c3.checkbox("Solo valores > 0", value=False)

    ids = vars_df["id_variable"].tolist() if est_sel == "(Todas)" else vars_df[vars_df["estacion"] == est_sel]["id_variable"].tolist()
    ahora = datetime.now().astimezone()
    df = repo.serie_telemetria(ids, ahora - timedelta(minutes=mins), ahora, limite=2000)

    if not df.empty:
        mapa_est = dict(zip(vars_df["tag_isa"], vars_df["estacion"]))
        df["estacion"] = df["tag_isa"].map(mapa_est)
        if solo_activos:
            df = df[df["valor"] > 0]
        df = df.sort_values("ts_utc", ascending=False)

    st.dataframe(df[["ts_utc", "estacion", "tag_isa", "valor", "calidad"]] if not df.empty else df,
                 hide_index=True, use_container_width=True, height=380)

    b1, b2 = st.columns(2)
    if b1.button("📦 Ver Cola de piezas con problema (ERP-06)", use_container_width=True): ir_a("ERP-06 Cola piezas")
    if b2.button("🛠️ Ver Órdenes de Mantenimiento (ERP-08)", use_container_width=True): ir_a("ERP-08 Kanban OT")


# ======================================================= ERP-06 COLA PIEZAS
def vista_cola_piezas() -> None:
    st.markdown("<h2 style='margin:0;'>Cola de piezas con problema</h2>", unsafe_allow_html=True)
    st.caption("Haz clic en cualquier pieza para abrir su ficha detallada (`ERP-07 Ficha pieza`)")

    for p in st.session_state.piezas_cola:
        color = "#DC2626" if p["estado"] == "RECHAZADA" else ("#2563EB" if "REPROCESO" in p["estado"] else "#64748B")
        c1, c2, c3, c4 = st.columns([1.2, 2.2, 1.5, 1.1])
        c1.markdown(f"**{p['codigo']}**  \n<span style='color:{color}; font-size:12px; font-weight:700;'>{p['estado']}</span>", unsafe_allow_html=True)
        c2.markdown(f"**{p['estacion']}** · `{p['sensor']}`  \n<span style='font-size:12px; color:#64748B;'>{p['motivo']}</span>", unsafe_allow_html=True)
        c3.markdown(f"Hora: `{p['hora']}`")
        if c4.button("Ver ficha →", key=f"open_{p['codigo']}", type="primary", use_container_width=True):
            st.session_state.pieza_sel = p["codigo"]
            ir_a("ERP-07 Ficha pieza")
        st.divider()


# ======================================================= ERP-07 FICHA PIEZA
def vista_ficha_pieza() -> None:
    if st.button("← Volver a la lista de piezas (ERP-06)"):
        ir_a("ERP-06 Cola piezas")

    cod = st.session_state.pieza_sel
    pieza = next((p for p in st.session_state.piezas_cola if p["codigo"] == cod), st.session_state.piezas_cola[0])
    badge_bg = "#FEE2E2" if pieza["estado"] == "RECHAZADA" else "#DBEAFE"
    badge_fg = "#DC2626" if pieza["estado"] == "RECHAZADA" else "#1D4ED8"

    st.markdown(
        f"<div style='display:flex; align-items:center; gap:12px; margin:8px 0 14px 0;'>"
        f"<h2 style='margin:0;'>Pieza {pieza['codigo']}</h2>"
        f"<span style='background:{badge_bg}; color:{badge_fg}; border:1px solid {badge_fg}; "
        f"padding:3px 10px; border-radius:8px; font-size:12px; font-weight:700;'>{pieza['estado']}</span></div>",
        unsafe_allow_html=True,
    )

    izq, der = st.columns([2, 1])
    with izq:
        st.markdown(
            f"<div class='sf-card'><div style='font-size:16px; font-weight:700; margin-bottom:8px;'>¿Qué pasó?</div>"
            f"<p style='color:#334155; font-size:14px; line-height:1.6;'>"
            f"A las <b>{pieza['hora']}</b> en la estación <b>{pieza['estacion']}</b> ({pieza['sensor']}): {pieza['motivo']}</p>"
            f"<div class='rbac-lock' style='margin-bottom:0;'>⚠ Incidencia registrada para trazabilidad y mantenimiento preventivo.</div></div>",
            unsafe_allow_html=True,
        )
    with der:
        st.markdown(
            f"<div class='sf-card'><div style='font-size:16px; font-weight:700; margin-bottom:12px;'>Recorrido</div>"
            f"<div class='tl-item'><div class='tl-dot' style='background:#10B981;'></div><div><b>Alimentación</b><br><span style='font-size:12px; color:#64748B;'>OK · ZS-201</span></div></div>"
            f"<div class='tl-item'><div class='tl-dot' style='background:#10B981;'></div><div><b>Transporte</b><br><span style='font-size:12px; color:#64748B;'>OK · ZT-101</span></div></div>"
            f"<div class='tl-item'><div class='tl-dot' style='background:#EF4444;'></div><div><b style='color:#DC2626;'>{pieza['estacion']}</b><br><span style='font-size:12px; color:#DC2626;'>Falla · {pieza['sensor']}</span></div></div>"
            f"<div class='tl-item' style='padding-bottom:0;'><div class='tl-dot' style='background:#94A3B8;'></div><div><span style='color:#94A3B8;'>Fin de línea — Detenida</span></div></div></div>",
            unsafe_allow_html=True,
        )

    st.markdown("<div style='font-size:15px; font-weight:700; margin:10px 0;'>Acciones recomendadas</div>", unsafe_allow_html=True)
    a1, a2, a3 = st.columns(3)
    if a1.button("↻ Reprocesar la pieza", type="primary", disabled=BLOQUEADO, use_container_width=True):
        pieza["estado"] = "EN REPROCESO"
        repo.registrar_accion(U["id_sesion"], "REPROCESAR_PIEZA", f"{pieza['codigo']} enviada a reproceso")
        st.rerun()
    if a2.button("🔧 Enviar orden a Mantenimiento", disabled=BLOQUEADO, use_container_width=True):
        nuevo_id = f"OT-{126 + len(st.session_state.ordenes_ot):04d}"
        st.session_state.ordenes_ot.insert(0, {
            "id": nuevo_id, "prio": "URGENTE", "titulo": f"Revisión {pieza['estacion']} ({pieza['codigo']})",
            "estacion": pieza["estacion"], "detalle": f"Generada por {U['usuario']}", "estado": "POR HACER"
        })
        repo.registrar_accion(U["id_sesion"], "CREAR_OT", f"{nuevo_id} desde ficha {pieza['codigo']}")
        ir_a("ERP-08 Kanban OT")
    if a3.button("🗑 Descartar en scrap", disabled=BLOQUEADO, use_container_width=True):
        pieza["estado"] = "DESCARTADA (SCRAP)"
        repo.registrar_accion(U["id_sesion"], "SCRAP_PIEZA", f"{pieza['codigo']} registrada en scrap")
        st.rerun()
    if BLOQUEADO:
        st.caption(f"🔒 Acciones bloqueadas por RBAC para rol **{U['rol']}**.")


# ======================================================= ERP-08 KANBAN OT
def vista_kanban() -> None:
    ots = st.session_state.ordenes_ot
    todo = [o for o in ots if o["estado"] == "POR HACER"]
    prog = [o for o in ots if o["estado"] == "EN PROGRESO"]
    done = [o for o in ots if o["estado"] == "HECHAS HOY"]

    st.markdown("<h2 style='margin:0;'>Órdenes de trabajo (Kanban OT)</h2>", unsafe_allow_html=True)
    st.caption(f"{len(todo)} pendientes · {len(prog)} en progreso · {len(done)} completadas hoy")

    colores = {
        "URGENTE": ("#EF4444", "#FEE2E2", "#B91C1C"),
        "ALTA": ("#F59E0B", "#FEF3C7", "#B45309"),
        "MEDIA": ("#3B82F6", "#DBEAFE", "#1D4ED8"),
        "BAJA": ("#10B981", "#DCFCE7", "#15803D"),
    }

    c1, c2, c3 = st.columns(3)
    columnas = [
        (c1, "POR HACER", "kb-todo", "#DC2626", todo, "EN PROGRESO", "▶ Iniciar"),
        (c2, "EN PROGRESO", "kb-prog", "#B45309", prog, "HECHAS HOY", "✔ Completar"),
        (c3, "HECHAS HOY", "kb-done", "#15803D", done, None, None),
    ]
    for col, titulo, css_c, head_c, lista, siguiente, btn_txt in columnas:
        with col:
            st.markdown(f"<div class='kb-col {css_c}'><div class='kb-head' style='color:{head_c};'>{titulo} · {len(lista)}</div>", unsafe_allow_html=True)
            for o in lista:
                borde, bg, fg = colores.get(o["prio"], ("#64748B", "#F1F5F9", "#334155"))
                st.markdown(
                    f"<div class='kb-card' style='border-top-color:{borde};'>"
                    f"<div style='font-size:11px; color:#94A3B8;'>{o['id']}<span class='kb-badge' style='background:{bg}; color:{fg};'>{o['prio']}</span></div>"
                    f"<div style='font-size:14px; font-weight:700; color:#0F172A; margin-top:4px;'>{o['titulo']}</div>"
                    f"<div style='font-size:12px; color:#475569;'>{o['estacion']}</div>"
                    f"<div style='font-size:11px; color:#94A3B8; margin-top:4px;'>{o['detalle']}</div></div>",
                    unsafe_allow_html=True,
                )
                if siguiente and st.button(btn_txt, key=f"mv_{o['id']}", disabled=BLOQUEADO, use_container_width=True):
                    o["estado"] = siguiente
                    repo.registrar_accion(U["id_sesion"], "MOVER_OT", f"{o['id']} -> {siguiente}")
                    st.rerun()
            st.markdown("</div>", unsafe_allow_html=True)

    st.divider()
    with st.expander("➕ Crear nueva orden de trabajo (audita en `accion_log`)"):
        with st.form("nueva_ot"):
            n1, n2, n3 = st.columns(3)
            tit = n1.text_input("Título", placeholder="Calibración sensor ZS-502", disabled=BLOQUEADO)
            est_n = n2.selectbox("Estación", ["Alimentación", "Procesamiento", "Selección", "Ensamblaje", "Transporte"], disabled=BLOQUEADO)
            prio = n3.selectbox("Prioridad", ["URGENTE", "ALTA", "MEDIA", "BAJA"], disabled=BLOQUEADO)
            det = st.text_input("Detalle", disabled=BLOQUEADO)
            if st.form_submit_button("Crear orden", type="primary", disabled=BLOQUEADO) and tit.strip():
                nuevo_id = f"OT-{126 + len(ots):04d}"
                ots.insert(0, {"id": nuevo_id, "prio": prio, "titulo": tit.strip(), "estacion": est_n,
                               "detalle": det.strip() or f"Creada por {U['usuario']}", "estado": "POR HACER"})
                repo.registrar_accion(U["id_sesion"], "CREAR_OT", f"{nuevo_id}: {tit.strip()} ({est_n})")
                st.rerun()

    with st.expander("📋 Bitácora de auditoría RBAC (`accion_log`)"):
        st.dataframe(repo.log_acciones(), hide_index=True, use_container_width=True)


# ======================================================== ERP-09 SEMÁFORO
def vista_semaforo() -> None:
    c1, c2 = st.columns([4, 1])
    with c1:
        st.markdown("<h2 style='margin:0;'>Estado de la planta XK-335B (Semáforo)</h2>", unsafe_allow_html=True)
        st.caption(f"{datetime.now():%d %b %Y · %H:%M:%S} · Monitoreo en vivo de las 5 estaciones")
    vivo = c2.toggle("Auto-actualizar (3 s)", value=True)

    @st.fragment(run_every=3 if vivo else None)
    def panel_semaforo():
        df_est = calcular_kpis_estacion()
        g = repo.resumen_global()
        cols = st.columns(max(len(df_est), 1))
        for col, r in zip(cols, df_est.itertuples()):
            if r.criticas_activas > 0:
                cls, color, txt, sub = "err", "#EF4444", "Necesita revisión", f"{r.criticas_activas} crítica(s)"
            elif r.warnings_activos > 0:
                cls, color, txt, sub = "warn", "#F59E0B", "Atención", f"{r.warnings_activos} warning(s)"
            else:
                cls, color, txt, sub = "", "#10B981", "Todo OK", f"{int(r.muestras)} lecturas"
            col.markdown(
                f"<div class='st-box {cls}'><div class='st-name'>{r.estacion}</div>"
                f"<div class='st-circle' style='background:{color};'></div>"
                f"<div class='st-status' style='color:{color};'>{txt}</div>"
                f"<div class='st-meta'>{sub}</div></div>",
                unsafe_allow_html=True,
            )

        st.markdown("<h4 style='margin-top:12px;'>Resumen del turno</h4>", unsafe_allow_html=True)
        piezas = int(g["piezas_totales"] or 0)
        rech = sum(1 for p in st.session_state.piezas_cola if p["estado"] == "RECHAZADA")
        ots_ab = sum(1 for o in st.session_state.ordenes_ot if o["estado"] != "HECHAS HOY")
        r1, r2, r3, r4 = st.columns(4)
        r1.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>PRODUCIDAS HOY</div><div class='sf-kpi-val'>{piezas} <span style='font-size:16px; color:#94A3B8;'>/ 320</span></div></div>", unsafe_allow_html=True)
        r2.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>RECHAZADAS</div><div class='sf-kpi-val' style='color:#DC2626;'>{rech}</div></div>", unsafe_allow_html=True)
        r3.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>CALIDAD DATOS</div><div class='sf-kpi-val' style='color:#059669;'>{float(g['calidad_pct'] or 100):.1f}%</div></div>", unsafe_allow_html=True)
        r4.markdown(f"<div class='sf-card'><div class='sf-kpi-label'>ÓRDENES ABIERTAS</div><div class='sf-kpi-val' style='color:#D97706;'>{ots_ab}</div></div>", unsafe_allow_html=True)

    panel_semaforo()


# ===================================================== CONTROL LQR (LAB 7 RBAC)
def vista_control_lqr() -> None:
    st.markdown("<h2 style='margin:0;'>Control LQR y Ajuste de Setpoint (RBAC)</h2>", unsafe_allow_html=True)
    st.caption("Tarea 50 · Bloqueo físico de controles de escritura para Público General e Investigador")

    if BLOQUEADO:
        st.markdown(
            f"<div class='rbac-lock'>🔒 <b>ACCESO RESTRINGIDO (RBAC):</b> Autenticado como <b>{U['rol']}</b>. "
            "Los botones de ajuste de <i>setpoint</i> y constantes K están físicamente bloqueados.</div>",
            unsafe_allow_html=True,
        )
    else:
        st.markdown(
            f"<div class='rbac-ok'>🔓 <b>ACCESO AUTORIZADO:</b> Rol <b>{U['rol']}</b> habilitado para modificar setpoints y constantes K.</div>",
            unsafe_allow_html=True,
        )

    with st.form("form_lqr_figma"):
        c1, c2 = st.columns(2)
        sp_rpm = c1.number_input("Setpoint velocidad ST-501 (rpm)", 0.0, 3000.0, 1710.0, 10.0, disabled=BLOQUEADO)
        sp_v = c2.number_input("Límite tensión variador SC-501 (V)", 0.0, 10.0, 6.0, 0.1, disabled=BLOQUEADO)
        g1, g2, g3 = st.columns(3)
        k1 = g1.number_input("K1 (Velocidad)", value=1.2500, format="%.4f", disabled=BLOQUEADO)
        k2 = g2.number_input("K2 (Integral error)", value=0.4500, format="%.4f", disabled=BLOQUEADO)
        k3 = g3.number_input("K3 (Carga / corriente)", value=0.1200, format="%.4f", disabled=BLOQUEADO)
        enviar = st.form_submit_button("Aplicar Setpoint y Constantes K al PLC", type="primary", disabled=BLOQUEADO)

    if enviar and not BLOQUEADO:
        detalle = f"SP={sp_rpm} rpm, Vmax={sp_v} V, K=[{k1:.4f}, {k2:.4f}, {k3:.4f}]"
        repo.registrar_accion(U["id_sesion"], "AJUSTE_LQR_SETPOINT", detalle)
        st.success(f"Comando auditado en `accion_log`: {detalle}")

    st.subheader("Curvas de lectura pasiva (últimos 15 min)")
    vars_df = repo.variables()
    ids_sel = vars_df[vars_df["tag_isa"].isin(["ST-501", "SC-501", "ZT-101"])]["id_variable"].tolist()
    ahora = datetime.now().astimezone()
    df = repo.serie_telemetria(ids_sel, ahora - timedelta(minutes=15), ahora)
    if df.empty:
        st.info("Sin lecturas recientes para ST-501, SC-501 o ZT-101.")
    else:
        df["ts_utc"] = pd.to_datetime(df["ts_utc"], utc=True)
        chart = estilo_altair(
            alt.Chart(df)
            .mark_line(strokeWidth=2)
            .encode(x="ts_utc:T", y="valor:Q", color="tag_isa:N", tooltip=["ts_utc:T", "tag_isa:N", "valor:Q"])
            .properties(height=250)
            .interactive()
        )
        st.altair_chart(chart, use_container_width=True)


# ============================================ GESTIÓN DE USUARIOS (SOLO SUP/ING)
def vista_gestion_usuarios() -> None:
    if not PUEDE_USUARIOS:
        st.markdown(
            f"<div class='rbac-lock'>🔒 <b>ACCESO DENEGADO:</b> La Gestión de Usuarios solo está disponible "
            f"para los roles <b>Supervisor</b> e <b>Ingeniero</b>. Tu rol actual es <b>{U['rol']}</b>.</div>",
            unsafe_allow_html=True,
        )
        return

    st.markdown("<h2 style='margin:0;'>Gestión de Usuarios y Roles (RBAC)</h2>", unsafe_allow_html=True)
    st.caption("Administración persistente en `erp_usuario` (PostgreSQL) · Acceso exclusivo Supervisor e Ingeniero")

    df_u = repo.listar_usuarios_erp()
    roles_disp = repo.listar_roles_disponibles()

    st.subheader("Usuarios registrados")
    st.dataframe(df_u, hide_index=True, use_container_width=True)

    tab_nuevo, tab_editar, tab_log = st.tabs([
        "➕ Registrar nuevo usuario",
        "✏️ Editar credenciales y permisos",
        "📋 Bitácora de auditoría (`accion_log`)",
    ])

    with tab_nuevo:
        with st.form("form_nuevo_usuario", clear_on_submit=True):
            c1, c2 = st.columns(2)
            correo_n = c1.text_input("Correo institucional / Usuario", placeholder="nombre@umsa.bo")
            nombre_n = c2.text_input("Nombre completo", placeholder="Ej. Luis Blanco")
            c3, c4 = st.columns(2)
            pwd_n = c3.text_input("Contraseña inicial", type="password", placeholder="Mínimo 4 caracteres")
            rol_n = c4.selectbox("Rol RBAC", roles_disp)

            st.markdown("**Permisos asignados**")
            p1, p2, p3 = st.columns(3)
            perm_esc = p1.checkbox("Puede escribir (Setpoint / K / OT)", value=True)
            perm_rear = p2.checkbox("Puede rearmar planta", value=True)
            perm_gest = p3.checkbox("Puede gestionar usuarios (solo Sup/Ing)", value=False)

            if st.form_submit_button("Registrar usuario", type="primary"):
                if not correo_n.strip() or not nombre_n.strip() or len(pwd_n.strip()) < 4:
                    st.error("Completa correo, nombre y una contraseña de al menos 4 caracteres.")
                else:
                    try:
                        repo.crear_usuario_erp(
                            correo_n, nombre_n, pwd_n, rol_n,
                            perm_esc, perm_rear, perm_gest, U
                        )
                        st.success(f"Usuario `{correo_n.strip().lower()}` registrado correctamente.")
                        st.rerun()
                    except psycopg2.IntegrityError:
                        st.error("Ese correo ya está registrado.")
                    except Exception as e:
                        st.error(f"Error al registrar usuario: {e}")

    with tab_editar:
        if df_u.empty:
            st.info("No hay usuarios para editar.")
        else:
            opciones_u = {
                f"#{r.id_erp_usuario} · {r.correo} ({r.rol})": int(r.id_erp_usuario)
                for r in df_u.itertuples()
            }
            sel_label = st.selectbox("Selecciona el usuario a modificar", list(opciones_u))
            uid = opciones_u[sel_label]
            fila = df_u[df_u["id_erp_usuario"] == uid].iloc[0]

            with st.form("form_editar_usuario"):
                e1, e2 = st.columns(2)
                correo_e = e1.text_input("Correo institucional", value=str(fila["correo"]))
                nombre_e = e2.text_input("Nombre completo", value=str(fila["nombre_completo"]))
                e3, e4 = st.columns(2)
                pwd_e = e3.text_input("Nueva contraseña (dejar vacío para no cambiar)", type="password")
                idx_rol = roles_disp.index(fila["rol"]) if fila["rol"] in roles_disp else 0
                rol_e = e4.selectbox("Rol RBAC", roles_disp, index=idx_rol)

                st.markdown("**Permisos y estado**")
                k1, k2, k3, k4 = st.columns(4)
                esc_e = k1.checkbox("Puede escribir", value=bool(fila["puede_escribir"]))
                rear_e = k2.checkbox("Puede rearmar", value=bool(fila["puede_rearmar"]))
                gest_e = k3.checkbox("Gestionar usuarios", value=bool(fila["puede_gestionar_usuarios"]))
                act_e = k4.checkbox("Usuario activo", value=bool(fila["activo"]))

                if st.form_submit_button("Guardar cambios", type="primary"):
                    if uid == U["id_erp_usuario"] and not act_e:
                        st.error("No puedes desactivar tu propia cuenta mientras tienes sesión iniciada.")
                    elif pwd_e.strip() and len(pwd_e.strip()) < 4:
                        st.error("La nueva contraseña debe tener al menos 4 caracteres.")
                    else:
                        try:
                            repo.actualizar_usuario_erp(
                                uid, correo_e, nombre_e, pwd_e, rol_e,
                                esc_e, rear_e, gest_e, act_e, U
                            )
                            # Si editaste tu propia cuenta, sincroniza la sesión actual
                            if uid == U["id_erp_usuario"]:
                                st.session_state.usuario["usuario"] = correo_e.strip().lower()
                                st.session_state.usuario["nombre_completo"] = nombre_e.strip()
                                st.session_state.usuario["rol"] = rol_e
                            st.success("Credenciales y permisos actualizados en PostgreSQL.")
                            st.rerun()
                        except psycopg2.IntegrityError:
                            st.error("Ese correo ya pertenece a otro usuario.")
                        except Exception as e:
                            st.error(f"Error al actualizar: {e}")

    with tab_log:
        st.dataframe(repo.log_acciones(), hide_index=True, use_container_width=True)


# ================================================================= PRINCIPAL
render_topbar()
{
    "ERP-01 Overview":      vista_overview,
    "ERP-02 KPIs turno":    vista_kpis,
    "ERP-03 Tendencias":    vista_tendencias,
    "ERP-04 Pareto":        vista_pareto,
    "ERP-05 Trazabilidad":  vista_trazabilidad,
    "ERP-06 Cola piezas":   vista_cola_piezas,
    "ERP-07 Ficha pieza":   vista_ficha_pieza,
    "ERP-08 Kanban OT":     vista_kanban,
    "ERP-09 Semáforo":      vista_semaforo,
    "Control LQR (RBAC)":   vista_control_lqr,
    "Gestión de Usuarios":  vista_gestion_usuarios,
}[st.session_state.pagina]()