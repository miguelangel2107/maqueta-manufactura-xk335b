-- ===============================================================
-- datos_semilla.sql - Catálogo inicial Planta XK-335B
-- ===============================================================
SET timezone TO 'UTC';
BEGIN;

INSERT INTO planta (nombre, ubicacion, fecha_puesta_marcha)
VALUES ('XK-335B', 'Laboratorio de Control Automático - UMSA', '2026-08-18');

INSERT INTO estacion (id_planta, codigo, nombre, orden_secuencia)
SELECT id_planta, c, n, o
  FROM planta,
       (VALUES ('E01', 'Alimentación',  1),
               ('E02', 'Procesamiento', 2),
               ('E03', 'Selección',     3),
               ('E04', 'Ensamblaje',    4),
               ('E05', 'Transporte',    5)) AS t(c, n, o)
 WHERE planta.nombre = 'XK-335B';

INSERT INTO plc (id_estacion, marca, modelo, direccion_esclavo, es_maestro)
SELECT id_estacion, 'Siemens', 'S7-200 CN', 1, TRUE
  FROM estacion WHERE codigo = 'E05';

INSERT INTO unidad (simbolo, descripcion) VALUES
  ('rpm',  'Revoluciones por minuto'),
  ('V',    'Voltios'),
  ('bool', 'Estado lógico binario');

INSERT INTO instrumento (id_estacion, tag_isa, tipo, marca, modelo)
SELECT id_estacion, tag, tipo, marca, modelo
  FROM estacion,
       (VALUES ('ST-501', 'Encoder incremental',   'Omron',   'E6B2-CWZ6C'),
               ('SC-501', 'Variador de frecuencia','Powtran', 'PI9130A'),
               ('ZS-502', 'Sensor fotoeléctrico',  'Omron',   'E3Z-LS61')) AS t(tag, tipo, marca, modelo)
 WHERE estacion.codigo = 'E05';

INSERT INTO variable (id_instrumento, id_unidad, tag_isa, tipo_funcional, rango_min, rango_max)
SELECT i.id_instrumento, u.id_unidad, t.tag, t.func, t.rmin, t.rmax
  FROM (VALUES ('ST-501', 'rpm',  'PV', 0.0, 3000.0),
               ('SC-501', 'V',    'MV', 0.0,   10.0),
               ('ZS-502', 'bool', 'DV', 0.0,    1.0)) AS t(tag, uni, func, rmin, rmax)
  JOIN instrumento i ON i.tag_isa = t.tag
  JOIN unidad u      ON u.simbolo = t.uni;

INSERT INTO alarma_config (id_variable, tipo, limite_alto, prioridad, mensaje)
SELECT v.id_variable, t.tipo, t.lim, t.prio, t.msg
  FROM (VALUES ('ST-501', 'HI',   2450.0, 2, 'Velocidad alta en cinta transportadora'),
               ('ST-501', 'HIHI', 2600.0, 1, 'Sobrevelocidad crítica en cinta transportadora'),
               ('SC-501', 'HIHI',    9.2, 1, 'Consigna crítica de voltaje hacia el VFD')) AS t(tag, tipo, lim, prio, msg)
  JOIN variable v ON v.tag_isa = t.tag;

INSERT INTO rol (nombre, descripcion) VALUES
  ('Supervisor', 'Autorizado para rearmar planta y reconocer alarmas críticas'),
  ('Ingeniero',  'Autorizado para configuración y rearme de planta'),
  ('Operador',   'Operación de campo sin permiso de rearme tras paro crítico');

COMMIT;