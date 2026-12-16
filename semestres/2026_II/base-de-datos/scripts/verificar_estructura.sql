-- =====================================================================
--  verificar_estructura.sql  - evidencia para el repositorio Git
--  psql -U postgres -d xk335b_telemetria -f verificar_estructura.sql
-- =====================================================================
\echo '== 1. Versión del servidor =='
SELECT version();

\echo '== 2. Tablas creadas y número de columnas =='
SELECT c.table_name AS tabla, count(*) AS columnas
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_name = c.table_name AND t.table_schema = c.table_schema
WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
GROUP BY c.table_name ORDER BY c.table_name;

\echo '== 3. Llaves foráneas y sus reglas (deben ser RESTRICT / CASCADE) =='
SELECT tc.table_name  AS tabla_hija,
       kcu.column_name AS columna_fk,
       ccu.table_name  AS tabla_padre,
       rc.delete_rule  AS on_delete,
       rc.update_rule  AS on_update
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON kcu.constraint_name = tc.constraint_name
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
ORDER BY tabla_hija, columna_fk;

\echo '== 4. Control: FK que NO cumplan la regla (debe devolver 0 filas) =='
SELECT constraint_name, delete_rule, update_rule
FROM information_schema.referential_constraints
WHERE delete_rule <> 'RESTRICT' OR update_rule <> 'CASCADE';

\echo '== 5. Restricciones por tipo =='
SELECT constraint_type, count(*)
FROM information_schema.table_constraints
WHERE table_schema = 'public'
GROUP BY constraint_type ORDER BY constraint_type;

\echo '== 6. Prueba de ON DELETE RESTRICT (debe fallar y revertirse) =='
BEGIN;
SAVEPOINT s1;
DELETE FROM estacion WHERE codigo = 'E05';
ROLLBACK TO SAVEPOINT s1;
ROLLBACK;

\echo '== 7. Prueba de ON UPDATE CASCADE sobre llave natural (revertida) =='
BEGIN;
-- PK IDENTITY BY DEFAULT: admite renumeración controlada (migraciones).
UPDATE unidad SET id_unidad = 99 WHERE simbolo = 'bool';
SELECT v.tag_isa, v.id_unidad AS id_unidad_en_variable
FROM variable v WHERE v.tag_isa = 'ZS-502';
ROLLBACK;

\echo '== 8. Conteo de filas semilla =='
SELECT 'planta' t, count(*) FROM planta UNION ALL
SELECT 'estacion', count(*) FROM estacion UNION ALL
SELECT 'plc', count(*) FROM plc UNION ALL
SELECT 'variable', count(*) FROM variable UNION ALL
SELECT 'tag_config', count(*) FROM tag_config UNION ALL
SELECT 'alarma_config', count(*) FROM alarma_config UNION ALL
SELECT 'rol', count(*) FROM rol;

\echo '== 9. Mapa Modbus resuelto (PLC 1, esclavo 1): registro 4xxxx y bit =='
SELECT v.tag_isa, v.tipo_funcional AS tipo, u.simbolo AS unidad,
       40001 + t.direccion_modbus AS registro, t.tipo_dato, t.bit_index, t.escala
FROM tag_config t JOIN variable v USING (id_variable) JOIN unidad u USING (id_unidad)
ORDER BY t.direccion_modbus, t.bit_index;

\echo '== 10. Prueba de las restricciones nuevas de tag_config (deben fallar) =='
BEGIN;
SAVEPOINT s2;
INSERT INTO tag_config (id_variable, id_plc, direccion_modbus, tipo_dato, bit_index, periodo_muestreo_ms)
SELECT (SELECT id_variable FROM variable WHERE tag_isa='SIC-501'), id_plc, 200, 'BIT', NULL, 500 FROM plc WHERE es_maestro;
ROLLBACK TO SAVEPOINT s2;
INSERT INTO tag_config (id_variable, id_plc, direccion_modbus, tipo_dato, bit_index, periodo_muestreo_ms)
SELECT (SELECT id_variable FROM variable WHERE tag_isa='SIC-501'), id_plc, 200, 'INT16', 3, 500 FROM plc WHERE es_maestro;
ROLLBACK TO SAVEPOINT s2;
ROLLBACK;
