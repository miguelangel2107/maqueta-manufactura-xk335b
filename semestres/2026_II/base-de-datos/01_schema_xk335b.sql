-- ===============================================================
-- Esquema : xk335b_scada
-- Motor   : InnoDB | Charset: utf8mb4
-- Autor   : Escuadra ETN-1000 - UMSA
-- ===============================================================
CREATE DATABASE IF NOT EXISTS xk335b_scada
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE xk335b_scada;

-- ------------------------- PLANTA / ESTACION / PLC --------------------------
CREATE TABLE PLANTA (
  id_planta           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre              VARCHAR(80)  NOT NULL,
  ubicacion           VARCHAR(120) NOT NULL,
  fecha_puesta_marcha DATE NULL
) ENGINE=InnoDB;

CREATE TABLE ESTACION (
  id_estacion     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_planta       INT UNSIGNED NOT NULL,
  codigo          VARCHAR(20)  NOT NULL UNIQUE,
  nombre          VARCHAR(60)  NOT NULL,
  orden_secuencia TINYINT UNSIGNED NOT NULL,
  CONSTRAINT fk_est_planta FOREIGN KEY (id_planta)
    REFERENCES PLANTA (id_planta) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE PLC (
  id_plc            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_estacion       INT UNSIGNED NOT NULL,
  marca             VARCHAR(40) NOT NULL,
  modelo            VARCHAR(40) NOT NULL,
  direccion_esclavo TINYINT UNSIGNED NOT NULL,
  es_maestro        TINYINT(1) NOT NULL DEFAULT 0,
  CONSTRAINT fk_plc_est FOREIGN KEY (id_estacion)
    REFERENCES ESTACION (id_estacion) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- ----------------------- INSTRUMENTO / UNIDAD / VARIABLE --------------------
CREATE TABLE UNIDAD (
  id_unidad   SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  simbolo     VARCHAR(10) NOT NULL UNIQUE,
  descripcion VARCHAR(60) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE INSTRUMENTO (
  id_instrumento INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_estacion    INT UNSIGNED NOT NULL,
  tag_isa        VARCHAR(20) NOT NULL UNIQUE,
  tipo           VARCHAR(40) NOT NULL,
  marca          VARCHAR(40),
  modelo         VARCHAR(40),
  ns             VARCHAR(40),
  CONSTRAINT fk_inst_est FOREIGN KEY (id_estacion)
    REFERENCES ESTACION (id_estacion) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE VARIABLE (
  id_variable    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_instrumento INT UNSIGNED NOT NULL,
  id_unidad      SMALLINT UNSIGNED NOT NULL,
  tag_isa        VARCHAR(20) NOT NULL UNIQUE,
  tipo_funcional ENUM('PV','MV','DV') NOT NULL,
  rango_min      DECIMAL(12,4) NOT NULL,
  rango_max      DECIMAL(12,4) NOT NULL,
  CONSTRAINT fk_var_inst FOREIGN KEY (id_instrumento)
    REFERENCES INSTRUMENTO (id_instrumento) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_var_uni FOREIGN KEY (id_unidad)
    REFERENCES UNIDAD (id_unidad) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- ------------------------------ TAG_CONFIG / MEDICION -----------------------
CREATE TABLE TAG_CONFIG (
  id_tag              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_variable         INT UNSIGNED NOT NULL UNIQUE,
  id_plc              INT UNSIGNED NOT NULL,
  direccion_modbus    SMALLINT UNSIGNED NOT NULL,
  funcion_modbus      TINYINT UNSIGNED NOT NULL DEFAULT 3,
  tipo_dato           ENUM('INT16','UINT16','INT32','FLOAT32') NOT NULL,
  escala              DECIMAL(10,6) NOT NULL DEFAULT 1.0,
  offset_val          DECIMAL(10,4) NOT NULL DEFAULT 0.0,
  periodo_muestreo_ms SMALLINT UNSIGNED NOT NULL,
  CONSTRAINT fk_tag_var FOREIGN KEY (id_variable)
    REFERENCES VARIABLE (id_variable) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_tag_plc FOREIGN KEY (id_plc)
    REFERENCES PLC (id_plc) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE MEDICION (
  id_medicion BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_variable INT UNSIGNED NOT NULL,
  ts          DATETIME(3) NOT NULL,
  valor       DECIMAL(14,4) NOT NULL,
  calidad     ENUM('GOOD','UNCERTAIN','BAD') NOT NULL DEFAULT 'GOOD',
  INDEX idx_var_ts (id_variable, ts),
  CONSTRAINT fk_med_var FOREIGN KEY (id_variable)
    REFERENCES VARIABLE (id_variable) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- ---------------------------------- ALARMAS ---------------------------------
CREATE TABLE ALARMA_CONFIG (
  id_alarma   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_variable INT UNSIGNED NOT NULL,
  tipo        ENUM('HI','HIHI','LO','LOLO','DISCRETA') NOT NULL,
  limite_bajo DECIMAL(12,4) NULL,
  limite_alto DECIMAL(12,4) NULL,
  prioridad   TINYINT UNSIGNED NOT NULL,
  mensaje     VARCHAR(160) NOT NULL,
  CONSTRAINT fk_alcfg_var FOREIGN KEY (id_variable)
    REFERENCES VARIABLE (id_variable) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE ALARMA_EVENTO (
  id_evento         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_alarma         INT UNSIGNED NOT NULL,
  ts_activacion     DATETIME(3) NOT NULL,
  ts_reconocimiento DATETIME(3) NULL,
  ts_normalizacion  DATETIME(3) NULL,
  id_operador_ack   INT UNSIGNED NULL,
  INDEX idx_alarma_ts (id_alarma, ts_activacion),
  CONSTRAINT fk_alev_alcfg FOREIGN KEY (id_alarma)
    REFERENCES ALARMA_CONFIG (id_alarma) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- ---------------------------- SEGURIDAD / SESIONES --------------------------
CREATE TABLE ROL (
  id_rol      TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre      VARCHAR(40) NOT NULL UNIQUE,
  descripcion VARCHAR(120)
) ENGINE=InnoDB;

CREATE TABLE OPERADOR (
  id_operador     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_rol          TINYINT UNSIGNED NOT NULL,
  usuario         VARCHAR(40) NOT NULL UNIQUE,
  hash_password   CHAR(60) NOT NULL,
  nombre_completo VARCHAR(120) NOT NULL,
  activo          TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_op_rol FOREIGN KEY (id_rol)
    REFERENCES ROL (id_rol) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

ALTER TABLE ALARMA_EVENTO
  ADD CONSTRAINT fk_alev_op FOREIGN KEY (id_operador_ack)
    REFERENCES OPERADOR (id_operador) ON UPDATE CASCADE ON DELETE SET NULL;

CREATE TABLE SESION (
  id_sesion   BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_operador INT UNSIGNED NOT NULL,
  ts_login    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ts_logout   DATETIME(3) NULL,
  ip_origen   VARCHAR(45) NOT NULL,
  resultado   ENUM('OK','FALLIDO','BLOQUEADO') NOT NULL,
  CONSTRAINT fk_ses_op FOREIGN KEY (id_operador)
    REFERENCES OPERADOR (id_operador) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE ACCION_LOG (
  id_accion   BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_sesion   BIGINT UNSIGNED NOT NULL,
  ts          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  tipo_accion VARCHAR(40)  NOT NULL,
  descripcion VARCHAR(255) NOT NULL,
  CONSTRAINT fk_acc_ses FOREIGN KEY (id_sesion)
    REFERENCES SESION (id_sesion) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB;

-- Fin de 01_schema_xk335b.sql  (14 tablas)
