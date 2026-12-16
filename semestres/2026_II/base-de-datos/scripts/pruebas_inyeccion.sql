-- =====================================================================
--  pruebas_inyeccion.sql  -  Lab 5, tarea 23: inyección manual de fallas
--
--  AISLAMIENTO: se ejecuta sobre una COPIA de la base, nunca sobre la base
--  que recibe telemetría real (interpretación de la guía, tarea 25):
--    psql -U postgres -c "CREATE DATABASE xk335b_pruebas TEMPLATE xk335b_telemetria;"
--    psql -U postgres -d xk335b_pruebas -v ON_ERROR_STOP=1 -f pruebas_inyeccion.sql
--  Cada prueba compara lo ESPERADO con lo OBTENIDO y escribe PASS/FAIL.
-- =====================================================================
SET timezone TO 'UTC';
SET client_min_messages TO warning;     -- oculta los NOTICE del trigger

CREATE TEMP TABLE resultado (n TEXT, prueba TEXT, esperado TEXT, obtenido TEXT,
                             veredicto TEXT GENERATED ALWAYS AS
                             (CASE WHEN esperado = obtenido THEN 'PASS' ELSE 'FAIL' END) STORED);

CREATE FUNCTION pg_temp.vid(p_tag TEXT) RETURNS INTEGER LANGUAGE sql AS
  $$ SELECT id_variable FROM variable WHERE tag_isa = p_tag $$;
CREATE FUNCTION pg_temp.nh(p_tag TEXT) RETURNS BIGINT LANGUAGE sql AS
  $$ SELECT count(*) FROM historico_telemetria WHERE id_variable = pg_temp.vid(p_tag) $$;
CREATE FUNCTION pg_temp.na(p_tipo TEXT) RETURNS BIGINT LANGUAGE sql AS
  $$ SELECT count(*) FROM registro_alertas r JOIN alarma_config c USING (id_alarma)
     WHERE c.tipo = p_tipo $$;
CREATE FUNCTION pg_temp.op() RETURNS TEXT LANGUAGE sql AS
  $$ SELECT en_operacion::text FROM planta WHERE nombre = 'XK-335B' $$;
CREATE FUNCTION pg_temp.chk(n TEXT, p TEXT, e TEXT, o TEXT) RETURNS VOID LANGUAGE sql AS
  $$ INSERT INTO resultado (n, prueba, esperado, obtenido) VALUES (n, p, e, o) $$;

-- Usuarios y sesiones de prueba (hash ficticio de 60 caracteres)
INSERT INTO operador (id_rol, usuario, hash_password, nombre_completo)
SELECT id_rol, u, rpad('$2b$12$PRUEBA', 60, 'x'), n
  FROM (VALUES ('Supervisor','sup_prueba','Supervisor de prueba'),
               ('Operador','op_prueba','Operador de prueba')) x(r, u, n)
  JOIN rol ON rol.nombre = x.r;
INSERT INTO sesion (id_operador, ip_origen, resultado)
SELECT id_operador, '127.0.0.1', 'OK' FROM operador WHERE usuario IN ('sup_prueba','op_prueba');
CREATE FUNCTION pg_temp.ses(p_u TEXT) RETURNS BIGINT LANGUAGE sql AS
  $$ SELECT max(s.id_sesion) FROM sesion s JOIN operador o USING (id_operador) WHERE o.usuario = p_u $$;
CREATE FUNCTION pg_temp.planta() RETURNS INTEGER LANGUAGE sql AS
  $$ SELECT id_planta FROM planta WHERE nombre = 'XK-335B' $$;

\set PV '''ST-501'''
\set MV '''SC-501'''
\set DV '''ZS-502'''
\set T0 '''2026-11-02 14:00:00+00'''::timestamptz

-- T01 dato normal ------------------------------------------------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0, 1710);
SELECT pg_temp.chk('T01','Dato normal 1710 rpm se inserta','1/0/true',
       pg_temp.nh(:PV) || '/' || (SELECT count(*) FROM registro_alertas) || '/' || pg_temp.op());

-- T02 HIHI ---------------------------------------------------------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '1 s', 2700);
SELECT pg_temp.chk('T02','Sobrevelocidad 2700 > HIHI 2600 rpm: bloqueo + alerta + paro','1/1/false',
       pg_temp.nh(:PV) || '/' || pg_temp.na('HIHI') || '/' || pg_temp.op());
SELECT pg_temp.chk('T02b','La alerta guarda valor y estampa del dato desviado','2700/2026-11-02 14:00:01+00',
       (SELECT valor_detectado || '/' || ts_dato FROM registro_alertas ORDER BY id_evento DESC LIMIT 1));

-- T03 rearme por Supervisor -------------------------------------------
CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('sup_prueba'), NULL);
SELECT pg_temp.chk('T03','Supervisor rearma: planta true y alerta reconocida','true/0',
       pg_temp.op() || '/' || (SELECT count(*) FROM registro_alertas r JOIN alarma_config c USING (id_alarma)
                               WHERE c.es_critica AND r.ts_reconocimiento IS NULL));

-- T04 RANGO (velocidad negativa imposible) -----------------------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '2 s', -100);
SELECT pg_temp.chk('T04','-100 rpm fuera de rango [0, 3000]: bloqueo RANGO','1/1/false',
       pg_temp.nh(:PV) || '/' || pg_temp.na('RANGO') || '/' || pg_temp.op());
CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('sup_prueba'), NULL);

-- T05-T09 INVALIDO -----------------------------------------------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '3 s', 'NaN');
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '4 s', 'Infinity');
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '5 s', NULL);
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), now() + interval '1 hour', 1710);
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:DV), :T0 + interval '6 s', 0.5);
SELECT pg_temp.chk('T05-09','NaN, Infinito, NULL, estampa futura, bool=0.5: 5 desvíos INVALIDO','1/0/5/false',
       pg_temp.nh(:PV) || '/' || pg_temp.nh(:DV) || '/' || pg_temp.na('INVALIDO') || '/' || pg_temp.op());
CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('sup_prueba'), NULL);

-- T10-T12 advertencia HI: un evento por episodio y normalización --------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '10 s', 2500);
SELECT pg_temp.chk('T10','HI 2500 > 2450 rpm: se inserta, alerta no crítica, planta sigue','2/1/true',
       pg_temp.nh(:PV) || '/' || pg_temp.na('HI') || '/' || pg_temp.op());
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '11 s', 2550);
SELECT pg_temp.chk('T11','HI repetido en el mismo episodio: sin alerta duplicada','3/1',
       pg_temp.nh(:PV) || '/' || pg_temp.na('HI'));
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '12 s', 2000);
SELECT pg_temp.chk('T12','Vuelta a 2000 rpm: el episodio HI se normaliza','4/0',
       pg_temp.nh(:PV) || '/' || (SELECT count(*) FROM v_alertas_activas WHERE tipo = 'HI'));

-- T13 GRADIENTE: 2000 -> 1000 rpm en 0.1 s = 10 000 rpm/s > 8000 ---------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:PV), :T0 + interval '12.1 s', 1000);
SELECT pg_temp.chk('T13','Salto imposible: se inserta como UNCERTAIN con alerta GRADIENTE','UNCERTAIN/1/true',
       (SELECT calidad FROM historico_telemetria WHERE ts_utc = :T0 + interval '12.1 s')
       || '/' || pg_temp.na('GRADIENTE') || '/' || pg_temp.op());

-- T14 lote mixto en UNA sentencia: aislamiento fila a fila ---------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor) VALUES
  (pg_temp.vid(:PV), :T0 + interval '20 s', 1710),
  (pg_temp.vid(:PV), :T0 + interval '21 s', 2700),
  (pg_temp.vid(:PV), :T0 + interval '22 s', 1720),
  (pg_temp.vid(:PV), :T0 + interval '23 s', 'NaN'),
  (pg_temp.vid(:PV), :T0 + interval '24 s', 1730);
SELECT pg_temp.chk('T14','Lote de 5 (2 malas): entran 3; HIHI 1->2, INVALIDO 5->6; paro','8/2/6/false',
       pg_temp.nh(:PV) || '/' || pg_temp.na('HIHI') || '/' || pg_temp.na('INVALIDO')
       || '/' || pg_temp.op());

-- T15 histórico inmutable ------------------------------------------------
DO $$ BEGIN
  UPDATE historico_telemetria SET valor = 0 WHERE TRUE;
  PERFORM pg_temp.chk('T15','UPDATE sobre el histórico debe fallar','ERROR','sin error');
EXCEPTION WHEN insufficient_privilege THEN
  PERFORM pg_temp.chk('T15','UPDATE sobre el histórico debe fallar','ERROR','ERROR');
END $$;

-- T16 integridad referencial ----------------------------------------------
DO $$ BEGIN
  INSERT INTO historico_telemetria (id_variable, ts_utc, valor) VALUES (99999, now(), 1);
  PERFORM pg_temp.chk('T16','Variable inexistente: FK debe rechazar','FK','sin error');
EXCEPTION WHEN foreign_key_violation THEN
  PERFORM pg_temp.chk('T16','Variable inexistente: FK debe rechazar','FK','FK');
END $$;

-- T17 RBAC: un Operador no puede rearmar -----------------------------------
DO $$ DECLARE r VARCHAR; BEGIN
  CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('op_prueba'), r);
  PERFORM pg_temp.chk('T17','Operador intenta rearmar: DENEGADO, planta sigue false, queda en log',
          'DENEGADO/false/1', r || '/' || pg_temp.op() || '/' ||
          (SELECT count(*) FROM accion_log WHERE tipo_accion = 'REARME_DENEGADO'));
END $$;
CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('sup_prueba'), NULL);

-- T18 MV: consigna de 9,4 V (47 Hz) > HIHI 9,2 V ---------------------------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:MV), :T0 + interval '30 s', 9.4);
SELECT pg_temp.chk('T18','Consigna 9,4 V (47 Hz) al VFD: bloqueo HIHI de la MV','0/false',
       pg_temp.nh(:MV) || '/' || pg_temp.op());
CALL sp_rearmar_planta(pg_temp.planta(), pg_temp.ses('sup_prueba'), NULL);

-- T19 dato válido cierra episodios críticos abiertos de la variable ----------
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES (pg_temp.vid(:MV), :T0 + interval '31 s', 6.0);
SELECT pg_temp.chk('T19','Dato válido de la MV normaliza su episodio HIHI','0',
       (SELECT count(*)::text FROM v_alertas_activas WHERE tag_isa = 'SC-501'));

-- CARGA: 10 000 filas con 1 % de excursiones HIHI deterministas -------------
DO $$
DECLARE t_ini TIMESTAMPTZ := clock_timestamp(); n0 BIGINT; a0 BIGINT; dur INTERVAL;
BEGIN
  n0 := pg_temp.nh('ST-501'); a0 := pg_temp.na('HIHI');
  INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
  SELECT pg_temp.vid('ST-501'),
         '2026-11-02 15:00:00+00'::timestamptz + g * interval '100 ms',
         CASE WHEN g % 100 = 50 THEN 2700 ELSE 1710 + 50 * sin(g / 50.0) END
    FROM generate_series(1, 10000) g;
  dur := clock_timestamp() - t_ini;
  PERFORM pg_temp.chk('CARGA','10 000 filas, 100 excursiones: entran 9 900, 100 alertas HIHI','9900/100',
          (pg_temp.nh('ST-501') - n0) || '/' || (pg_temp.na('HIHI') - a0));
  PERFORM pg_temp.chk('CARGA-t', format('Duración de la carga: %s (%s µs/fila)', dur,
          round(extract(epoch FROM dur) * 1e6 / 10000)), 'medido', 'medido');
END $$;

-- ===================== REPORTE =====================
\echo
\echo '================ RESULTADOS DE LAS PRUEBAS DE INYECCIÓN ================'
SELECT n, prueba, esperado, obtenido, veredicto FROM resultado ORDER BY
  CASE WHEN n ~ '^T\d' THEN substring(n from 2 for 2)::int ELSE 99 END, n;
SELECT count(*) FILTER (WHERE veredicto = 'PASS') AS pass,
       count(*) FILTER (WHERE veredicto = 'FAIL') AS fail FROM resultado;

\echo '================ Alertas generadas (extracto) ================'
SELECT c.tipo, c.es_critica, count(*) AS eventos,
       min(r.ts_activacion) AS primera, max(r.ts_activacion) AS ultima
  FROM registro_alertas r JOIN alarma_config c USING (id_alarma)
 GROUP BY c.tipo, c.es_critica ORDER BY c.es_critica DESC, c.tipo;

\echo '================ Costo del trigger en una inserción (revertida) ================'
BEGIN;
EXPLAIN (ANALYZE, COSTS OFF, TIMING ON, SUMMARY OFF)
INSERT INTO historico_telemetria (id_variable, ts_utc, valor)
VALUES ((SELECT id_variable FROM variable WHERE tag_isa = 'ST-501'),
        '2026-11-02 16:00:00+00', 1720);
ROLLBACK;
