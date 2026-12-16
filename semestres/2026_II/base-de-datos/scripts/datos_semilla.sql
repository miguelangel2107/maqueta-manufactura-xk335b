-- =====================================================================
--  datos_semilla.sql   [RECOMENDACIÓN - no exigido por la guía del Lab 4]
--  Carga mínima para que el esquema sea verificable y para que los
--  triggers del Lab 5 tengan variables reales sobre las cuales actuar.
--  Ejecutar DESPUÉS de estructura_telemetria.sql:
--      psql -U postgres -d xk335b_telemetria -v ON_ERROR_STOP=1 -f datos_semilla.sql
--
--  Revisión dic-2026: alineada con el repositorio del grupo
--  (maqueta-manufactura-xk335b, rama main), que es la referencia de la planta:
--   [REPO-PPI]  configuracion/Protocolo_Comunicacion_PPI.md  (nodos 1..6)
--   [REPO-MAP]  configuracion/Mapeo_Memoria_Global.md         (registros 400xx)
--   [REPO-AWL]  programas-plc/awl/05_Seleccion_VFD.awl         (E/S del PLC 5)
--   [REPO-L3]   base-de-datos/02_seed_data_xk335b.sql          (tags ISA del Lab 3)
--   [ENSAYO]    ensayo_escalon_estacion5_vfd.csv (K = 57,7 rpm/Hz, caja gris)
--   [SUP]       suposición a confirmar físicamente en la planta
--   [RECOM]     propuesta de ingeniería (registros 40075..40080 hoy sin uso)
-- =====================================================================
SET timezone TO 'UTC';
BEGIN;

INSERT INTO planta (nombre, ubicacion) VALUES
  ('XK-335B', 'Laboratorio de Control - Ing. Electrónica, Facultad de Ingeniería UMSA');

-- Seis unidades, codificadas por su número de nodo en el bus PPI [REPO-PPI].
-- orden_secuencia = número de nodo (no el orden del proceso).
-- NOTA: el seed del Lab 3 [REPO-L3] tiene 5 estaciones y numera Procesamiento = 3
-- y Ensamblaje = 4; los programas vigentes usan nodo 3 = Ensamblaje y
-- nodo 4 = Procesamiento, y agregan el Brazo 4DOF como nodo 6 (discrepancia D-BD1).
INSERT INTO estacion (id_planta, codigo, nombre, orden_secuencia)
SELECT p.id_planta, e.codigo, e.nombre, e.orden
FROM planta p,
     (VALUES ('E01','Transporte',1),    ('E02','Alimentación',2),
             ('E03','Ensamblaje',3),    ('E04','Procesamiento',4),
             ('E05','Selección',5),     ('E06','Brazo 4DOF',6)) AS e(codigo, nombre, orden)
WHERE p.nombre = 'XK-335B';

-- direccion_esclavo = número de nodo en el bus (PPI 19200 bps, puerto 1).
-- El PLC 1 es además ESCLAVO MODBUS RTU dirección 1 en su puerto 0
-- (19200 8-N-1): es el único PLC que la PC interroga [REPO-MAP].
INSERT INTO plc (id_estacion, marca, modelo, direccion_esclavo, es_maestro)
SELECT e.id_estacion, 'Siemens', x.modelo, x.dir, x.maestro
FROM estacion e
JOIN (VALUES ('E01','S7-200 CPU 226 CN',    1, TRUE),
             ('E02','S7-200 CPU 224 CN',    2, FALSE),
             ('E03','S7-200 CPU 226 CN',    3, FALSE),
             ('E04','S7-200 CPU 224 CN',    4, FALSE),
             ('E05','S7-200 CPU 224XP CN',  5, FALSE),
             ('E06','S7-200 CPU 224 CN',    6, FALSE)) AS x(codigo, modelo, dir, maestro)
  ON x.codigo = e.codigo;

INSERT INTO unidad (simbolo, descripcion) VALUES
  ('Hz',  'hertz - frecuencia'),
  ('m/s', 'metro por segundo - velocidad lineal'),
  ('rpm', 'revoluciones por minuto'),
  ('%',   'porcentaje del rango'),
  ('V',   'voltio'),
  ('A',   'amperio'),
  ('bool','estado lógico 0/1'),
  ('cnt', 'cuentas de contador');

-- Instrumentos del lazo de velocidad de la cinta (Unidad de Selección, PLC 5).
-- Tags ISA del Lab 3 [REPO-L3]; SIC-501 y ZS-502 son nuevos [RECOM]/[SUP].
INSERT INTO instrumento (id_estacion, tag_isa, tipo, marca, modelo)
SELECT e.id_estacion, i.tag, i.tipo, i.marca, i.modelo
FROM estacion e
JOIN (VALUES
  -- tipo (máx. 40 car.)                         marca      modelo (máx. 40 car.)
  ('SC-501',  'Variador de frecuencia, AI1 0-10 V',  'POWTRAN', 'PI9100A (PT9100A en Lab 3)'),     -- AQW0 -> AI1
  ('ST-501',  'Encoder incremental 1000 ppr',        NULL,      'ZSP3806-003G-1000BZ1'),         -- rodillo motriz, HSC0
  ('SIC-501', 'Controlador PI de velocidad en PLC',  'Siemens', 'CPU 224XP CN'),                 -- INT_LAZO_VEL
  ('ZS-502',  'Sensor de presencia de pieza (I0.3)', NULL,      NULL)                            -- [SUP] modelo
) AS i(tag, tipo, marca, modelo) ON e.codigo = 'E05';

-- Variables del lazo. Rango de ST-501: 0..3000 rpm  (K = 57,7 rpm/Hz x 50 Hz = 2884 rpm) [ENSAYO].
-- SI-501 (frecuencia de salida leída por Modbus al VFD) pertenece al instrumento SC-501.
INSERT INTO variable (id_instrumento, id_unidad, tag_isa, tipo_funcional, rango_min, rango_max)
SELECT i.id_instrumento, u.id_unidad, v.tag, v.tipo, v.rmin, v.rmax
FROM (VALUES
  ('ST-501',  'rpm',  'ST-501',  'PV', 0.0, 3000.0),
  ('SC-501',  'V',    'SC-501',  'MV', 0.0,   10.0),
  ('SC-501',  'Hz',   'SI-501',  'MV', -50.0,  50.0),
  ('ZS-502',  'bool', 'ZS-502',  'DV', 0.0,    1.0),
  ('SIC-501', 'rpm',  'SIC-501', 'SP', 0.0, 3000.0)
) AS v(tag_inst, simb, tag, tipo, rmin, rmax)
JOIN instrumento i ON i.tag_isa = v.tag_inst
JOIN unidad u      ON u.simbolo = v.simb;

-- Mapa Modbus: todo se lee del PLC 1 (esclavo 1), FC03 [REPO-MAP].
--   40067 (PDU 66)  VFD_FREQ_OUT, 0,01 Hz, con signo (existe hoy)
--   40120 (PDU 119) byte alto = IB0 del PLC 5 -> I0.3 = bit 11 (existe hoy)
--   40075..40077    PV, MV x100 [Hz], SP del bloque VW2200 del PLC 5, copiados por
--                   un NETR nuevo del PLC 1 [RECOM, Lab 6]. MV: 0,01 Hz x 0,2 V/Hz = 0,002 V.
INSERT INTO tag_config (id_variable, id_plc, direccion_modbus, funcion_modbus,
                        tipo_dato, bit_index, escala, offset_val, periodo_muestreo_ms)
SELECT v.id_variable, p.id_plc, t.dir, 3, t.tipo, t.bit, t.esc, 0.0, 500
FROM (VALUES ('ST-501',   74, 'INT16', NULL::smallint, 1.0),
             ('SC-501',   75, 'INT16', NULL,           0.002),
             ('SIC-501',  76, 'INT16', NULL,           1.0),
             ('SI-501',   66, 'INT16', NULL,           0.01),
             ('ZS-502',  119, 'BIT',   11,             1.0)) AS t(tag, dir, tipo, bit, esc)
JOIN variable v ON v.tag_isa = t.tag
JOIN plc p ON p.direccion_esclavo = 1 AND p.es_maestro;

-- Umbrales [ENSAYO + Lab 2: rango operativo 15..45 Hz]:
--   45 Hz x 57,7 rpm/Hz = 2596 rpm -> HIHI 2600 ; HI 2450 rpm (~42,5 Hz)
--   La MV se satura en 45 Hz = 9,0 V por programa: HIHI 9,2 V (46 Hz) solo salta
--   ante un error de escala o del programa, no por la saturación normal.
INSERT INTO alarma_config (id_variable, tipo, limite_bajo, limite_alto, prioridad, mensaje)
SELECT v.id_variable, a.tipo, a.lb, a.la, a.pr, a.msg
FROM (VALUES
  ('ST-501', 'HI',   NULL, 2450.0, 3, 'Velocidad de cinta alta'),
  ('ST-501', 'HIHI', NULL, 2600.0, 1, 'Sobrevelocidad de cinta (> 45 Hz equivalentes): riesgo de expulsión de pieza'),
  ('SC-501', 'HIHI', NULL,    9.2, 1, 'Consigna analógica al VFD sobre el límite programado (45 Hz = 9,0 V)'),
  ('SC-501', 'LO',    3.0,   NULL, 4, 'Consigna analógica al VFD bajo el mínimo operativo (15 Hz = 3,0 V)')
) AS a(tag, tipo, lb, la, pr, msg)
JOIN variable v ON v.tag_isa = a.tag;

-- Roles de los Labs 2 y 7 (RBAC).
INSERT INTO rol (nombre, descripcion) VALUES
  ('Operador',        'Opera la planta desde la HMI'),
  ('Supervisor',      'Reconoce alarmas y rearma la planta'),
  ('Mantenimiento',   'Consulta diagnósticos y fallas'),
  ('Calidad',         'Consulta indicadores de producción'),
  ('Ingeniero',       'Modifica setpoints y sintonía'),
  ('Investigador',    'Solo lectura de históricos'),
  ('Publico General', 'Solo lectura del dashboard público');

COMMIT;
