-- =====================================================================
--  logica_servidor.sql
--  Laboratorio Nº 5 - ETN-1000 Bases de Datos (cierre de Fase 2)
--  Planta XK-335B - UMSA, Ingeniería Electrónica
--
--  Contenido
--   0. Migración v2 -> v3 del esquema del Lab 4 (ALTER, idempotente)
--   1. fn_id_alarma()                 auxiliar: id de la configuración de alarma
--   2. fn_alarmas_basicas()           + trigger: toda variable nueva nace protegida
--   3. verificar_limites_variables()  + trigger BEFORE INSERT  (tareas 21 y 22)
--   4. fn_historico_inmutable()       + trigger: el histórico es solo-anexar
--   5. sp_rearmar_planta()            procedimiento con control de rol
--   6. v_alertas_activas              vista para HMI / API (Lab 8)
--
--  Ejecución (después de estructura_telemetria.sql y datos_semilla.sql):
--   psql -U postgres -d xk335b_telemetria -v ON_ERROR_STOP=1 -f logica_servidor.sql
--  Requiere PostgreSQL >= 11 (CREATE PROCEDURE).
-- =====================================================================
SET timezone TO 'UTC';
BEGIN;

-- ---------------------------------------------------------------------
-- 0. MIGRACIÓN DEL ESQUEMA (v2 Lab 4 -> v3 Lab 5)
-- ---------------------------------------------------------------------
-- 0.1 Estado lógico de operación de la planta (guía, tarea 22)
ALTER TABLE planta
    ADD COLUMN IF NOT EXISTS en_operacion     BOOLEAN     NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS ts_cambio_estado TIMESTAMPTZ NULL;

-- 0.2 Nuevos tipos de regla y severidad
ALTER TABLE alarma_config ALTER COLUMN tipo TYPE VARCHAR(10);
ALTER TABLE alarma_config DROP CONSTRAINT IF EXISTS ck_alarma_tipo;
ALTER TABLE alarma_config ADD CONSTRAINT ck_alarma_tipo CHECK (tipo IN
    ('HI','HIHI','LO','LOLO','DISCRETA','RANGO','INVALIDO','GRADIENTE'));
ALTER TABLE alarma_config
    ADD COLUMN IF NOT EXISTS es_critica BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE alarma_config SET es_critica = (tipo IN ('HIHI','LOLO','RANGO','INVALIDO'));

-- 0.3 El evento guarda el dato que lo disparó.  Para alertas CRÍTICAS la fila
--     rechazada vive SOLO aquí (valor_detectado, ts_dato): este es el "desvío
--     del flujo" que pide la guía, sin crear una tabla de cuarentena que
--     repetiría id_variable (dependencia transitiva vía id_alarma, viola 3FN).
ALTER TABLE registro_alertas
    ADD COLUMN IF NOT EXISTS valor_detectado FLOAT        NULL,
    ADD COLUMN IF NOT EXISTS ts_dato         TIMESTAMPTZ  NULL,
    ADD COLUMN IF NOT EXISTS detalle         VARCHAR(255) NULL;

-- Índice parcial: alarmas aún abiertas (consulta frecuente de HMI y trigger)
CREATE INDEX IF NOT EXISTS ix_alerta_abierta
    ON registro_alertas (id_alarma) WHERE ts_normalizacion IS NULL;

-- ---------------------------------------------------------------------
-- 1. Auxiliar: id de alarma_config para (variable, tipo).
--    Para RANGO e INVALIDO la crea si falta (protección por defecto).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_id_alarma(p_id_variable INTEGER, p_tipo VARCHAR)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE v_id INTEGER;
BEGIN
    SELECT id_alarma INTO v_id FROM alarma_config
     WHERE id_variable = p_id_variable AND tipo = p_tipo;
    IF v_id IS NULL AND p_tipo IN ('RANGO','INVALIDO') THEN
        INSERT INTO alarma_config (id_variable, tipo, prioridad, mensaje, es_critica)
        VALUES (p_id_variable, p_tipo, 1,
                CASE p_tipo WHEN 'RANGO' THEN 'Valor fuera del rango calibrado del instrumento'
                            ELSE 'Dato inválido (NULL, NaN, infinito, estado lógico o estampa imposible)' END,
                TRUE)
        ON CONFLICT (id_variable, tipo) DO NOTHING;
        SELECT id_alarma INTO v_id FROM alarma_config
         WHERE id_variable = p_id_variable AND tipo = p_tipo;
    END IF;
    RETURN v_id;
END $$;

-- ---------------------------------------------------------------------
-- 2. Toda variable nueva recibe automáticamente sus reglas RANGO e INVALIDO
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_alarmas_basicas() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fn_id_alarma(NEW.id_variable, 'RANGO');
    PERFORM fn_id_alarma(NEW.id_variable, 'INVALIDO');
    RETURN NULL;          -- AFTER trigger: el valor de retorno se ignora
END $$;

DROP TRIGGER IF EXISTS trg_variable_alarmas_basicas ON variable;
CREATE TRIGGER trg_variable_alarmas_basicas
    AFTER INSERT ON variable
    FOR EACH ROW EXECUTE FUNCTION fn_alarmas_basicas();

-- Variables existentes (cargadas en el Lab 4): mismas reglas
SELECT fn_id_alarma(id_variable, 'RANGO'), fn_id_alarma(id_variable, 'INVALIDO')
FROM variable;

-- ---------------------------------------------------------------------
-- 3. FILTRO DE SEGURIDAD FUNCIONAL POR SOFTWARE
--    BEFORE INSERT ON historico_telemetria, FOR EACH ROW.
--
--    Orden de evaluación FIJO (determinismo):
--      1 INVALIDO  2 RANGO  3 HIHI  4 LOLO           -> CRÍTICAS
--      5 HI  6 LO  7 GRADIENTE                        -> ADVERTENCIAS
--    Crítica  : registra el evento con estampa UTC de alta precisión,
--               pone planta.en_operacion = FALSE y RETORNA NULL: la fila no
--               entra al histórico, pero la transacción NO se aborta (por eso
--               no se usa RAISE EXCEPTION, que desharía también la alerta).
--    Advertencia: registra el evento (uno por episodio) y deja pasar la fila;
--               GRADIENTE además la marca con calidad 'UNCERTAIN'.
--    Normalización: si una regla pasa y tenía un episodio abierto, se cierra.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION verificar_limites_variables() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_var        RECORD;
    v_planta     INTEGER;
    v_cfg        RECORD;
    v_regla      VARCHAR(10) := NULL;   -- primera regla crítica violada
    v_limite     FLOAT;
    v_ahora      TIMESTAMPTZ := clock_timestamp();  -- reloj real, no inicio de transacción
    v_ant        RECORD;
    v_pend       FLOAT;
    v_es_valido  BOOLEAN;
BEGIN
    -- Variable y planta a la que pertenece
    SELECT v.id_variable, v.rango_min, v.rango_max, u.simbolo, e.id_planta
      INTO v_var
      FROM variable v
      JOIN unidad u      ON u.id_unidad = v.id_unidad
      JOIN instrumento i ON i.id_instrumento = v.id_instrumento
      JOIN estacion e    ON e.id_estacion = i.id_estacion
     WHERE v.id_variable = NEW.id_variable;
    IF NOT FOUND THEN
        RETURN NEW;       -- la FK fk_historico_variable rechazará la fila
    END IF;
    v_planta := v_var.id_planta;

    -- (1) INVALIDO: NULL, NaN, +/-Infinito, estampa nula o futura, bool != 0/1
    IF NEW.valor IS NULL
       OR NEW.valor = 'NaN'::float8
       OR NEW.valor IN ('Infinity'::float8, '-Infinity'::float8)
       OR NEW.ts_utc IS NULL
       OR NEW.ts_utc > v_ahora + INTERVAL '5 seconds'
       OR (v_var.simbolo = 'bool' AND NEW.valor NOT IN (0, 1)) THEN
        v_regla := 'INVALIDO';
    -- (2) RANGO: imposible para el instrumento (sensor dañado o cableado)
    ELSIF NEW.valor < v_var.rango_min OR NEW.valor > v_var.rango_max THEN
        v_regla := 'RANGO';
        v_limite := CASE WHEN NEW.valor < v_var.rango_min THEN v_var.rango_min
                         ELSE v_var.rango_max END;
    ELSE
        -- (3) HIHI y (4) LOLO
        SELECT * INTO v_cfg FROM alarma_config
         WHERE id_variable = NEW.id_variable AND tipo = 'HIHI';
        IF FOUND AND v_cfg.limite_alto IS NOT NULL AND NEW.valor > v_cfg.limite_alto THEN
            v_regla := 'HIHI';  v_limite := v_cfg.limite_alto;
        ELSE
            SELECT * INTO v_cfg FROM alarma_config
             WHERE id_variable = NEW.id_variable AND tipo = 'LOLO';
            IF FOUND AND v_cfg.limite_bajo IS NOT NULL AND NEW.valor < v_cfg.limite_bajo THEN
                v_regla := 'LOLO';  v_limite := v_cfg.limite_bajo;
            END IF;
        END IF;
    END IF;

    -- ------------------------- RAMA CRÍTICA: aislar y alertar
    IF v_regla IS NOT NULL THEN
        INSERT INTO registro_alertas (id_alarma, ts_activacion, valor_detectado, ts_dato, detalle)
        VALUES (fn_id_alarma(NEW.id_variable, v_regla), v_ahora, NEW.valor, NEW.ts_utc,
                format('Fila rechazada por regla %s (límite %s). Planta detenida lógicamente.',
                       v_regla, coalesce(v_limite::text, 'n/a')));
        UPDATE planta
           SET en_operacion = FALSE, ts_cambio_estado = v_ahora
         WHERE id_planta = v_planta AND en_operacion;
        RAISE NOTICE 'XK335B: % en variable % (valor=%) -> fila desviada a registro_alertas',
                     v_regla, NEW.id_variable, NEW.valor;
        RETURN NULL;      -- desvío: la fila NO entra a historico_telemetria
    END IF;

    -- ------------------------- reglas críticas superadas: cerrar episodios abiertos
    UPDATE registro_alertas r
       SET ts_normalizacion = v_ahora
      FROM alarma_config c
     WHERE r.id_alarma = c.id_alarma
       AND c.id_variable = NEW.id_variable
       AND c.tipo IN ('INVALIDO','RANGO','HIHI','LOLO')
       AND r.ts_normalizacion IS NULL;

    -- ------------------------- ADVERTENCIAS: HI y LO (un evento por episodio)
    FOR v_cfg IN SELECT * FROM alarma_config
                  WHERE id_variable = NEW.id_variable AND tipo IN ('HI','LO')
                  ORDER BY tipo LOOP
        v_es_valido := NOT ((v_cfg.tipo = 'HI' AND v_cfg.limite_alto IS NOT NULL
                             AND NEW.valor > v_cfg.limite_alto)
                         OR (v_cfg.tipo = 'LO' AND v_cfg.limite_bajo IS NOT NULL
                             AND NEW.valor < v_cfg.limite_bajo));
        IF NOT v_es_valido THEN
            IF NOT EXISTS (SELECT 1 FROM registro_alertas
                            WHERE id_alarma = v_cfg.id_alarma AND ts_normalizacion IS NULL) THEN
                INSERT INTO registro_alertas (id_alarma, ts_activacion, valor_detectado, ts_dato, detalle)
                VALUES (v_cfg.id_alarma, v_ahora, NEW.valor, NEW.ts_utc,
                        'Advertencia ' || v_cfg.tipo || ': la fila se conserva en el histórico');
            END IF;
        ELSE
            UPDATE registro_alertas SET ts_normalizacion = v_ahora
             WHERE id_alarma = v_cfg.id_alarma AND ts_normalizacion IS NULL;
        END IF;
    END LOOP;

    -- ------------------------- GRADIENTE: |dv/dt| imposible -> pico/ruido
    SELECT * INTO v_cfg FROM alarma_config
     WHERE id_variable = NEW.id_variable AND tipo = 'GRADIENTE';
    IF FOUND AND v_cfg.limite_alto IS NOT NULL THEN
        SELECT valor, ts_utc INTO v_ant FROM historico_telemetria
         WHERE id_variable = NEW.id_variable AND ts_utc < NEW.ts_utc
         ORDER BY ts_utc DESC LIMIT 1;
        IF FOUND AND NEW.ts_utc > v_ant.ts_utc THEN
            v_pend := abs(NEW.valor - v_ant.valor)
                      / EXTRACT(EPOCH FROM (NEW.ts_utc - v_ant.ts_utc));
            IF v_pend > v_cfg.limite_alto THEN
                NEW.calidad := 'UNCERTAIN';
                INSERT INTO registro_alertas (id_alarma, ts_activacion, valor_detectado, ts_dato, detalle)
                VALUES (v_cfg.id_alarma, v_ahora, NEW.valor, NEW.ts_utc,
                        format('Pendiente %s u/s > %s u/s: dato marcado UNCERTAIN',
                               round(v_pend::numeric, 4), v_cfg.limite_alto));
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_verificar_limites ON historico_telemetria;
CREATE TRIGGER trg_verificar_limites
    BEFORE INSERT ON historico_telemetria
    FOR EACH ROW EXECUTE FUNCTION verificar_limites_variables();

-- ---------------------------------------------------------------------
-- 4. Histórico inmutable (solo-anexar): protege la evidencia experimental.
--    Mantenimiento autorizado: SET xk335b.mantenimiento = 'on'; en la sesión.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_historico_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF coalesce(current_setting('xk335b.mantenimiento', TRUE), 'off') <> 'on' THEN
        RAISE EXCEPTION 'historico_telemetria es de solo-anexar: % no permitido', TG_OP
              USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_historico_inmutable ON historico_telemetria;
CREATE TRIGGER trg_historico_inmutable
    BEFORE UPDATE OR DELETE ON historico_telemetria
    FOR EACH ROW EXECUTE FUNCTION fn_historico_inmutable();

-- ---------------------------------------------------------------------
-- 5. Rearme de la planta: solo Supervisor o Ingeniero con sesión abierta.
--    Reconoce las alertas críticas pendientes y deja traza en accion_log.
-- ---------------------------------------------------------------------
--    p_resultado (INOUT) devuelve 'REARMADA' o 'DENEGADO': una denegación NO
--    lanza excepción, para que su registro en accion_log no se deshaga.
CREATE OR REPLACE PROCEDURE sp_rearmar_planta(p_id_planta INTEGER, p_id_sesion BIGINT,
                                              INOUT p_resultado VARCHAR DEFAULT NULL)
LANGUAGE plpgsql AS $$
DECLARE
    v_op     INTEGER;
    v_rol    VARCHAR(40);
    v_n      INTEGER;
    v_ahora  TIMESTAMPTZ := clock_timestamp();
BEGIN
    SELECT s.id_operador, r.nombre INTO v_op, v_rol
      FROM sesion s JOIN operador o ON o.id_operador = s.id_operador
                    JOIN rol r      ON r.id_rol = o.id_rol
     WHERE s.id_sesion = p_id_sesion AND s.resultado = 'OK'
       AND s.ts_logout IS NULL AND o.activo;
    IF v_op IS NULL THEN
        -- sin sesión válida no hay a quién atribuir la acción: error
        RAISE EXCEPTION 'Sesión % inexistente, cerrada o no autenticada', p_id_sesion;
    END IF;
    IF v_rol NOT IN ('Supervisor', 'Ingeniero') THEN
        INSERT INTO accion_log (id_sesion, tipo_accion, descripcion)
        VALUES (p_id_sesion, 'REARME_DENEGADO', format('Rol %s sin permiso de rearme', v_rol));
        p_resultado := 'DENEGADO';
        RETURN;
    END IF;

    UPDATE registro_alertas r
       SET ts_reconocimiento = v_ahora, id_operador_ack = v_op
      FROM alarma_config c
      JOIN variable v    ON v.id_variable = c.id_variable
      JOIN instrumento i ON i.id_instrumento = v.id_instrumento
      JOIN estacion e    ON e.id_estacion = i.id_estacion
     WHERE r.id_alarma = c.id_alarma AND c.es_critica
       AND e.id_planta = p_id_planta AND r.ts_reconocimiento IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    UPDATE planta SET en_operacion = TRUE, ts_cambio_estado = v_ahora
     WHERE id_planta = p_id_planta;

    INSERT INTO accion_log (id_sesion, tipo_accion, descripcion)
    VALUES (p_id_sesion, 'REARME_PLANTA',
            format('Planta %s rearmada; %s alertas críticas reconocidas', p_id_planta, v_n));
    p_resultado := 'REARMADA';
END $$;

-- ---------------------------------------------------------------------
-- 6. Vista de alertas activas (insumo del endpoint /api/v1/alertas/activas)
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW v_alertas_activas AS
SELECT r.id_evento, r.ts_activacion, c.tipo, c.es_critica, c.prioridad,
       v.tag_isa, r.valor_detectado, r.ts_dato, c.mensaje, r.detalle,
       (r.ts_reconocimiento IS NOT NULL) AS reconocida
  FROM registro_alertas r
  JOIN alarma_config c ON c.id_alarma = r.id_alarma
  JOIN variable v      ON v.id_variable = c.id_variable
 WHERE r.ts_normalizacion IS NULL;

-- ---------------------------------------------------------------------
-- 7. Umbral de GRADIENTE para la velocidad de cinta  [CÁLCULO con el ensayo real]
--    Ensayo del repositorio (lab4/datos/ensayo_escalon_estacion5_vfd.csv):
--    pendiente máxima muestra a muestra = 2010 rpm/s (1515 rpm/s suavizada).
--    Cota física: K_Hz * rampa del VFD = 57,7 rpm/Hz * 50 Hz/s = 2884 rpm/s.
--    Límite = 8000 rpm/s (~4x lo observado, ~2,8x la cota física).
-- ---------------------------------------------------------------------
INSERT INTO alarma_config (id_variable, tipo, limite_alto, prioridad, mensaje, es_critica)
SELECT id_variable, 'GRADIENTE', 8000.0, 3, 'Salto de velocidad físicamente imposible (ruido o falla de encoder)', FALSE
  FROM variable WHERE tag_isa = 'ST-501'
ON CONFLICT (id_variable, tipo) DO NOTHING;

COMMIT;
