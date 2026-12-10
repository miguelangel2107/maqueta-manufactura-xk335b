# SCADA web de la celda

Supervisión y mando de toda la celda desde el navegador. Lee al PLC 1 (Transporte) por Modbus RTU; el PLC 1 reúne por la red PPI los datos de las otras unidades, así que una sola conexión basta.

## Uso

- **Sin la planta:** abrir `index.html` y pulsar **Demo**. Simula el ciclo completo con los cinco tipos de pieza, la pieza negra sin prensa, el Brazo y el variador. En *Diagnóstico* se pueden simular fallas.
- **Con la planta:** Chrome o Edge, conversor USB-RS485 al Puerto 0 del PLC 1 (pin 3 a A+, pin 8 a B−, pin 5 a GND) y el selector del PLC 1 en RUN. **Conectar PLC** y elegir el puerto. Dirección 1, 8-N-1, velocidad automática (115200 o 19200).

## Ventanas

| Grupo | Ventanas |
|---|---|
| Operación | Planta (2D), Planta 3D, Alarmas, Producción |
| Unidades | Transporte, Alimentación, Procesamiento, Ensamblaje, Selección y variador, Brazo 4-DOF |
| Ingeniería | Diagnóstico, Configuración, Comunicación |
| Laboratorio | Ensayo de escalón de la cinta con descarga en CSV (`laboratorio.html`) |

Cada ventana se puede abrir aparte en otro monitor.

## Seguridad

- **Marcha** equivale al SB1 de Transporte en Automático; los SB1/SB2 virtuales piden confirmación la primera vez.
- Toda escritura de cotas y parámetros pide confirmación y el PLC la valida.
- El SCADA no sustituye a las setas de emergencia: cerrar el navegador no detiene la producción.

El mapa de registros está en `../configuracion/Mapeo_Memoria_Global.md`.
