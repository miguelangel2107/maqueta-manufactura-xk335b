# Circuito lector del encoder

Lleva el encoder del servo de transporte a las entradas del PLC 1, para cerrar el lazo de posición por fuera del driver ([función de transferencia](../transferencia/)).

![Esquemático](01_esquematico_lector_encoder.png)

## Funcionamiento

- El driver MINAS A4 entrega las fases A, B y Z (C en la placa) como pares diferenciales RS-422.
- A y B pasan por optoacopladores rápidos 6N137; Z, un pulso por vuelta, por un PC817.
- Un 2N2222 lleva cada señal a 24 V para las entradas del PLC.
- A y B van a I0.3 e I0.4 (HSC4, cuenta ×4); Z va a I0.1.
- Un MP1584EN baja de 24 V a 5 V para los 6N137.

## Conexión

1. **Alimentación (M1):** 24 V DC en el pin superior y 0 V en el inferior. Comprobar 5 V a la salida de U5.
2. **Entrada de pulsos (U4):** pares A+/A−, B+/B− y C+/C− desde las salidas del driver.
3. **Salida al PLC (PJ1):** pines A (SAP), B (SBP) y C (SCP) a las entradas de 24 V del PLC, con masa común.

Diseño de la placa (Proteus) en `PCB_*.pdf` y `proteus/RS422.pdsprj`.
