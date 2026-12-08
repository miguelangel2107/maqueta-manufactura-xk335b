-- ===============================================================
-- Esquema : xk335b_telemetria
-- Motor   : PostgreSQL (>= 11)
-- Autor   : Escuadra ETN-1000 - UMSA
-- ===============================================================
-- Crear la base antes de ejecutar este script:
--   createdb -U postgres xk335b_telemetria
--   psql -U postgres -d xk335b_telemetria -v ON_ERROR_STOP=1 -f estructura_telemetria.sql

SET timezone TO 'UTC';
BEGIN;

-- ------------------------- PLANTA / ESTACION / PLC --------------------------
CREATE TABLE planta (
    id_planta           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre              VARCHAR(80)  NOT NULL UNIQUE,
    ubicacion           VARCHAR(120) NOT NULL,
    fecha_puesta_marcha DATE NULL
);

CREATE TABLE estacion (
    id_estacion     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_planta       INTEGER     NOT NULL,
    codigo          VARCHAR(20) NOT NULL UNIQUE,
    nombre          VARCHAR(60) NOT NULL,
    orden_secuencia SMALLINT    NOT NULL CHECK (orden_secuencia > 0),
    CONSTRAINT fk_est_planta FOREIGN KEY (id_planta)
        REFERENCES planta (id_planta) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE plc (
    id_plc            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_estacion       INTEGER     NOT NULL,
    marca             VARCHAR(40) NOT NULL,
    modelo            VARCHAR(40) NOT NULL,
    direccion_esclavo SMALLINT    NOT NULL CHECK (direccion_esclavo BETWEEN 1 AND 247),
    es_maestro        BOOLEAN     NOT NULL DEFAULT FALSE,
    CONSTRAINT fk_plc_est FOREIGN KEY (id_estacion)
        REFERENCES estacion (id_estacion) ON UPDATE CASCADE ON DELETE RESTRICT
);

-- ----------------------- INSTRUMENTO / UNIDAD / VARIABLE --------------------
CREATE TABLE unidad (
    id_unidad   SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    simbolo     VARCHAR(10) NOT NULL UNIQUE,
    descripcion VARCHAR(60) NOT NULL
);

CREATE TABLE instrumento (
    id_instrumento INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_estacion    INTEGER     NOT NULL,
    tag_isa        VARCHAR(20) NOT NULL UNIQUE,
    tipo           VARCHAR(40) NOT NULL,
    marca          VARCHAR(40),
    modelo         VARCHAR(40),
    ns             VARCHAR(40),
    CONSTRAINT fk_inst_est FOREIGN KEY (id_estacion)
        REFERENCES estacion (id_estacion) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE variable (
    id_variable    INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_instrumento INTEGER     NOT NULL,
    id_unidad      SMALLINT    NOT NULL,
    tag_isa        VARCHAR(20) NOT NULL,
    tipo_funcional VARCHAR(2)  NOT NULL CHECK (tipo_funcional IN ('PV','MV','DV')),
    rango_min      DOUBLE PRECISION NOT NULL,
    rango_max      DOUBLE PRECISION NOT NULL,
    CONSTRAINT uq_variable_tag UNIQUE (tag_isa),
    CONSTRAINT ck_var_rango CHECK (rango_max >= rango_min),
    CONSTRAINT fk_var_inst FOREIGN KEY (id_instrumento)
        REFERENCES instrumento (id_instrumento) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_var_uni FOREIGN KEY (id_unidad)
        REFERENCES unidad (id_unidad) ON UPDATE CASCADE ON DELETE RESTRICT
);

-- ----------------------- TAG_CONFIG / HISTORICO_TELEMETRIA ------------------
CREATE TABLE tag_config (
    id_tag              INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_variable         INTEGER     NOT NULL UNIQUE,
    id_plc              INTEGER     NOT NULL,
    direccion_modbus    INTEGER     NOT NULL CHECK (direccion_modbus >= 0),
    funcion_modbus      SMALLINT    NOT NULL DEFAULT 3,
    tipo_dato           VARCHAR(10) NOT NULL CHECK (tipo_dato IN ('INT16','UINT16','INT32','FLOAT32')),
    escala              DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    offset_val          DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    periodo_muestreo_ms INTEGER     NOT NULL CHECK (periodo_muestreo_ms > 0),
    CONSTRAINT fk_tag_var FOREIGN KEY (id_variable)
        REFERENCES variable (id_variable) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_tag_plc FOREIGN KEY (id_plc)
        REFERENCES plc (id_plc) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE historico_telemetria (
    id_medicion BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_variable INTEGER          NOT NULL,
    ts_utc      TIMESTAMPTZ      NOT NULL,
    valor       DOUBLE PRECISION NOT NULL,
    calidad     VARCHAR(10)      NOT NULL DEFAULT 'GOOD'
                CHECK (calidad IN ('GOOD','UNCERTAIN','BAD')),
    CONSTRAINT fk_historico_variable FOREIGN KEY (id_variable)
        REFERENCES variable (id_variable) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX idx_var_ts ON historico_telemetria (id_variable, ts_utc);

-- ---------------------------------- ALARMAS ---------------------------------
CREATE TABLE alarma_config (
    id_alarma   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_variable INTEGER     NOT NULL,
    tipo        VARCHAR(10) NOT NULL,
    limite_bajo DOUBLE PRECISION NULL,
    limite_alto DOUBLE PRECISION NULL,
    prioridad   SMALLINT    NOT NULL CHECK (prioridad BETWEEN 1 AND 5),
    mensaje     VARCHAR(160) NOT NULL,
    CONSTRAINT ck_alarma_tipo CHECK (tipo IN ('HI','HIHI','LO','LOLO','DISCRETA')),
    CONSTRAINT uq_alarma_var_tipo UNIQUE (id_variable, tipo),
    CONSTRAINT fk_alcfg_var FOREIGN KEY (id_variable)
        REFERENCES variable (id_variable) ON UPDATE CASCADE ON DELETE CASCADE
);

-- ---------------------------- SEGURIDAD / SESIONES --------------------------
CREATE TABLE rol (
    id_rol      SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre      VARCHAR(40) NOT NULL UNIQUE,
    descripcion VARCHAR(120)
);

CREATE TABLE operador (
    id_operador     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_rol          SMALLINT     NOT NULL,
    usuario         VARCHAR(40)  NOT NULL UNIQUE,
    hash_password   CHAR(60)     NOT NULL,
    nombre_completo VARCHAR(120) NOT NULL,
    activo          BOOLEAN      NOT NULL DEFAULT TRUE,
    CONSTRAINT fk_op_rol FOREIGN KEY (id_rol)
        REFERENCES rol (id_rol) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE registro_alertas (
    id_evento         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_alarma         INTEGER     NOT NULL,
    ts_activacion     TIMESTAMPTZ NOT NULL,
    ts_reconocimiento TIMESTAMPTZ NULL,
    ts_normalizacion  TIMESTAMPTZ NULL,
    id_operador_ack   INTEGER     NULL,
    CONSTRAINT fk_alev_alcfg FOREIGN KEY (id_alarma)
        REFERENCES alarma_config (id_alarma) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_alev_op FOREIGN KEY (id_operador_ack)
        REFERENCES operador (id_operador) ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE INDEX idx_alarma_ts ON registro_alertas (id_alarma, ts_activacion);

CREATE TABLE sesion (
    id_sesion   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_operador INTEGER     NOT NULL,
    ts_login    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ts_logout   TIMESTAMPTZ NULL,
    ip_origen   VARCHAR(45) NOT NULL,
    resultado   VARCHAR(10) NOT NULL CHECK (resultado IN ('OK','FALLIDO','BLOQUEADO')),
    CONSTRAINT fk_ses_op FOREIGN KEY (id_operador)
        REFERENCES operador (id_operador) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE accion_log (
    id_accion   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_sesion   BIGINT       NOT NULL,
    ts          TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tipo_accion VARCHAR(40)  NOT NULL,
    descripcion VARCHAR(255) NOT NULL,
    CONSTRAINT fk_acc_ses FOREIGN KEY (id_sesion)
        REFERENCES sesion (id_sesion) ON UPDATE CASCADE ON DELETE CASCADE
);

COMMIT;