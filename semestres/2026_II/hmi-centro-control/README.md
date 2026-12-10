# HMI y Centro de Control

## Centro de Control

Aplicación de Windows para manejar la planta en el laboratorio (WiFi a la CPU de la maqueta) o desde otra red (MQTT): estado de los seis PLC, Micro/WIN y descarga del HMI por el WiFi. Reemplaza a los `.bat` que se usaban antes.

![Centro de Control](01_centro_de_control.jpg)

## HMI MCGS TPC7062KX

Proyectos del editor MCGSE 6.8, en `proyectos-mcgs/` (ver `Guia_Editor_MCGSE_HMI.pdf`).

| Proyecto | Conexión |
|---|---|
| `HMI_Planta_serie.MCE` | Puerto serie. Estaciones, transporte, mantenimiento y registros. |
| `HMI_Planta_xkhub.MCE` | Concentrador xk-hub. |
| `HMI_Planta_simulacion_PC.MCE` | Simulación en la PC, sin planta. |
| `HMI_PPI_PLC1.MCE` | Prueba por PPI con el PLC 1. |
