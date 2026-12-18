# Ensayos de la cinta para el laboratorio del 2026-11-07

Bloque de unos 40 minutos. Usa el modo laboratorio que ya existe (SCADA → Laboratorio → Laboratorio de la cinta). No se cambia ningún AWL ni se fuerza ninguna salida.

La tabla se ensayó el 2026-11-06 en el motor Python con los programas reales (`herramientas/ensayar_motor.py`): el PLC acepta y termina los 18 ensayos. Eso prueba la lógica del PLC, no la planta. La planta real se prueba mañana por primera vez.

**Si hay poco tiempo, hacer solo estos, en este orden (unos 15 min):** I1, Z1, Z2, V1, P2, P1.

## 1. Antes de encender (5 min)

Anotar en papel o foto:

| Qué | Dónde | Para qué |
|---|---|---|
| Potencia, corriente nominal `In`, polos, r/min | Placa del motor; `b0.01`..`b0.05` del variador | Deslizamiento y límite de corriente |
| `F0.00` (2 = V/f), `F4.00`, `F4.01` (fábrica 4 %), `F4.02` (15 Hz), `F4.09` (fábrica 0 %) | Panel, solo leer | Refuerzo de par y compensación de deslizamiento |
| `F8.00` (20), `F8.01` (150 %), `F8.02` (1), `F8.03` (1,00) | Panel, solo leer | Límite y disparo por sobrecarga |
| Diámetro del rodillo motriz, con la banda | Calibre | mm/s → r/min |
| Radio donde actúa el freno | Regla | Par de la perturbación |

Calcular `In` × 1,2 y escribirlo a la vista: es la corriente para soltar el freno.

## 2. Comprobaciones al entrar (2 min)

Requisitos: PLC 1 por cable y en RUN, Selección rearmada (SB1), sin piezas sobre la cinta. Entrar al modo laboratorio y esperar «Laboratorio activo». Crear la carpeta `09_Control_Predictivo/datos_lab/2026-11-07/`: ahí van todos los CSV. Renombre cada archivo como `I1.csv`, `Z1.csv`, etc. Si queda el nombre del SCADA (`ensayo_cinta_N.csv`), el script lo reconoce por los parámetros de su cabecera, salvo R1 y P1, P2, P5, que tienen los mismos parámetros que otros: **esos sí hay que renombrarlos**.

1. **Marcha a f0** con `f0` = 30 Hz, rampas 0,1 s. Debe girar en el sentido normal. Parar.
2. **Medición M1 (refresco):** en **Laboratorio → Cinta en vivo** pulsar **Medir**. Con la marcha a 30 Hz, dejar 20 s y leer la tabla «Refresco real». Pulsar **Guardar medición** y renombrar a `M1.csv`.
3. **Medición M2 (frecuencia en vivo):** dejar **Medir** activo, ir a **Laboratorio de la cinta**, cambiar `f0` y pulsar otra vez **Marcha a f0** con 28, 32, 28 y 32 Hz, 5 s en cada uno. La orden 6 durante la marcha acepta la frecuencia nueva sin parar la cinta; en el motor Python llega al variador en 180 a 380 ms. Volver a **Cinta en vivo**, leer «Consigna a salida», **Guardar medición** y renombrar a `M2.csv`. Pulsar **Detener**.

## 3. Tabla de ensayos

Entrada en el formulario del SCADA: tiempos en s. Los `n_*` son lo que el SCADA escribe: `n_pre = antes/Ts`, `n_esc = duración/Ts`, `n_total = duración total/Ts`. Todos usan 550 muestras, salvo Z1 y Z2 (300). No pasar de 550: con la corrección de `MBUS_INIT` (`04_Docs_y_Config/Correccion_MBUS_INIT.md`) el PLC 1 copia 550 como máximo. El tiempo es la marcha; después el PLC 1 tarda en copiar las muestras (en el motor Python, unos 30 s en total por ensayo; el `Laboratorio_Cinta.md` estima 10 s más). Calcular **1 minuto por ensayo** con el formulario.

| Id / CSV | Para qué | `Ts` ms | `f0` Hz | `f1` Hz | Tipo | Espera s | Antes s | Duración s | Total s | Acel s | Decel s | `n_pre` | `n_esc` | `n_total` |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **I1** | Identificar y etapa 5 | 10 | 25 | 35 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,1 | 0,1 | 100 | 250 | 550 |
| **I2** | Otro punto | 10 | 20 | 30 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,1 | 0,1 | 100 | 250 | 550 |
| **I3** | Otro punto | 10 | 30 | 40 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,1 | 0,1 | 100 | 250 | 550 |
| **I4** | Otro punto | 10 | 35 | 45 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,1 | 0,1 | 100 | 250 | 550 |
| **I5** | Escalón chico, linealidad | 20 | 28 | 32 | Escalón y vuelta | 2 | 2 | 5 | 11 | 0,1 | 0,1 | 100 | 250 | 550 |
| **I6** | Forma fina y tiempo muerto | 5 | 25 | 35 | Escalón | 2 | 0,5 | — | 2,75 | 0,1 | 0,1 | 100 | 0 | 550 |
| **Z1** | Zona muerta al arrancar | 50 | 0 | 30 | Escalón | 0,1 | 0,5 | — | 15 | 25,5 | 1,0 | 10 | 0 | 300 |
| **Z2** | Zona muerta al parar | 50 | 25 | 0 | Escalón | 2 | 0,5 | — | 15 | 1,0 | 25,5 | 10 | 0 | 300 |
| **A1** | Arranque y parada | 10 | 0 | 30 | Escalón y vuelta | 0,1 | 0,5 | 3 | 5,5 | 0,1 | 0,1 | 50 | 300 | 550 |
| **A2** | Arranque cerca de la zona muerta | 10 | 0 | 18 | Escalón y vuelta | 0,1 | 0,5 | 3 | 5,5 | 0,1 | 0,1 | 50 | 300 | 550 |
| **V1** | Validación, no entra al ajuste | 10 | 22 | 42 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,5 | 0,5 | 100 | 250 | 550 |
| **V2** | Validación, no entra al ajuste | 10 | 0 | 38 | Escalón y vuelta | 0,1 | 0,5 | 3 | 5,5 | 0,2 | 0,2 | 50 | 300 | 550 |
| **R1** | Repetir I1 al final: deriva y calor | 10 | 25 | 35 | Escalón y vuelta | 2 | 1 | 2,5 | 5,5 | 0,1 | 0,1 | 100 | 250 | 550 |
| **P1** | Freno suave a 30 Hz | 20 | 30 | 30 | Escalón | 2 | 6 | — | 11 | 0,1 | 0,1 | 300 | 0 | 550 |
| **P2** | Freno medio a 30 Hz | 20 | 30 | 30 | Escalón | 2 | 6 | — | 11 | 0,1 | 0,1 | 300 | 0 | 550 |
| **P3** | Freno medio a 45 Hz | 20 | 45 | 45 | Escalón | 2 | 6 | — | 11 | 0,1 | 0,1 | 300 | 0 | 550 |
| **P4** | Freno medio a 20 Hz | 20 | 20 | 20 | Escalón | 2 | 6 | — | 11 | 0,1 | 0,1 | 300 | 0 | 550 |
| **P5** | Freno que crece despacio | 20 | 30 | 30 | Escalón | 2 | 6 | — | 11 | 0,1 | 0,1 | 300 | 0 | 550 |

Z1 y Z2 usan una rampa lenta del variador (25,5 s para 50 Hz, unos 2 Hz/s). En un solo registro dan el punto exacto de arranque o parada y la curva de velocidad contra frecuencia. Con 50 ms, una cuenta son 1,2 mm/s. Z1 llega a unos 28 Hz.

En los P, `f0 = f1`: el «escalón» no cambia nada y el registro dura 11 s. Pulsar **Iniciar ensayo** con el freno suelto.

**Reparto del tiempo si sobra o falta:** identificación y zona muerta 12 min, validación 3 min, preparar el freno 8 min, perturbación 8 min, margen 9 min.

## 4. Cómo saber en el momento si salió bien

Valores esperados de velocidad: el gemelo usa 10 mm/s por Hz. Es una calibración, no una medida; si la planta da otro número estable, no es un error.

| Ensayo | Bien si | Repetir o corregir si |
|---|---|---|
| Todos | Estado «Ensayo terminado», muestras = `n_total`, copiadas = muestras | «Ensayo cortado»: mirar seta, rearme, comunicación |
| I1..I4, V1, R1 | La consigna llega a `f1` en menos de 0,2 s; la velocidad se asienta antes del regreso; vuelve a la velocidad inicial con menos de 2 % de diferencia | Disparo por sobrecorriente: subir rampas a 0,3 s y anotar. Velocidad con ruido periódico grande: anotar, puede ser excentricidad del rodillo |
| I5 | Se distingue el escalón sin promediar mucho | Si no se ve, no repetir: sirve igual para la curva estática |
| I6 | Cada escalón de `cuentas` tiene unos 12 mm/s de ruido por cuenta: es normal | Falta de muestras |
| Z1 | La velocidad es 0 al principio y arranca en un punto claro, cerca de 15 Hz | Arrancó desde el inicio: revisar `f0` = 0 |
| Z2 | La velocidad cae y llega a 0 en un punto claro, cerca de 12 Hz | Sigue moviéndose a 0 Hz: el `Decel` no se aplicó |
| A1, V2 | Arranca, se asienta y para antes del final | No para: revisar duración |
| A2 | Cualquier resultado sirve: que arranque o no es un dato | — |
| P1..P5 | La velocidad cae al frenar y vuelve al soltar; la corriente sube; `f_salida` sigue en `f0` | Si `f_salida` baja sola, actuó el límite de corriente: anotar. `f_salida` = 0 con consigna ≠ 0: disparó el variador, ver sección 6 |
| R1 contra I1 | Velocidad en régimen dentro de 2 % | Más: la banda o el motor se calentaron, o hay deriva; anotar |

## 5. Perturbación: el freno

**No sujetar el eje ni el rodillo con la mano, ni con un trapo en la mano.** En la salida del reductor el par es 10 veces el del motor, descontadas las pérdidas. Agarra, arrastra y no avisa.

Preparar antes, con la alimentación del variador cortada:

1. **Lo mejor, si el eje de salida queda accesible: freno de correa.** Una correa o cuerda de una vuelta parcial sobre una polea o tambor en el eje. Un extremo a un dinamómetro de resorte fijo al chasis, el otro a una pesa colgada. El par es (peso − lectura) × radio: **así la perturbación queda medida**. Se aplica levantando o bajando la pesa con una cuerda larga.
2. **Si no hay eje accesible: taco sobre la banda.** Un taco de madera con fieltro, atado al chasis con una cuerda para que no lo arrastre, sobre el tramo superior de la banda y lejos de los rodillos. Se cargan pesas conocidas sobre el taco. La fuerza es μ × m × g, repetible aunque no se conozca bien μ. Se aplica bajándolo con una palanca de al menos 50 cm. No se ponen ni se quitan pesas con la banda en marcha.

Durante el ensayo:

- **Una persona con la mano en la seta, sin hacer otra cosa.** Otra opera el freno y no mira la pantalla. Si solo son dos, la de la seta también opera el SCADA y lee la corriente en voz alta.
- Sin guantes, sin ropa suelta ni pulseras; pelo recogido; manos fuera de la zona entre banda y rodillo.
- Aplicar a los **3 s** de iniciado el registro y soltar a los **8 s**: 5 s de carga. Contar en voz alta desde «Registrando», con cronómetro. La muestra exacta sale de los datos, no hay que acertarla.
- **Soltar de inmediato** si la corriente pasa de 1,2 × `In` o si la cinta casi se detiene. Si no suelta o hace ruido raro: seta.
- Al menos **1 minuto de descanso** entre ensayos cargados: la protección térmica acumula.
- En P1 buscar una caída de velocidad apenas visible; en P2, entre 5 y 10 %. En P5, ir cargando de a poco durante unos 5 s. No buscar el límite de par mañana: se calcula de los datos.
- **No se fuerzan salidas Q** en la planta real.

### Qué protege y qué no

- **El atasco del PLC 5 no corta el ensayo al frenar.** `M4.1` solo se activa en `SBR_DIAGNOSTICO` con `VW330` en 10 a 30 o `VW332` en 10, 30 o 50. `SBR_LAB` pone ambos en 0 en cada ciclo. El corte de la red 5 por `M4.1` solo actúa si la alarma venía de antes; en ese caso el ensayo ni arranca.
- **El PLC no vigila la corriente.** Solo protegen el variador y las personas. El variador limita y dispara así (manual, F8):
  - `F8.01` = 150 %: el variador detiene su rampa si la corriente lo pasa **al acelerar o decelerar**. En régimen no actúa como limitador.
  - `F8.02` = 1, `F8.03` = 1,00: disparo por sobrecarga del motor con 150 % de `In` durante 60 s o 220 % durante 1 s, curva inversa.
  - Sobrecarga del variador tipo G: 150 % por 1 min, 180 % por 2 s. Si `In` del motor es mucho menor que la del variador, la del motor manda.
- **Si el variador dispara,** Modbus sigue contestando, el PLC no lo detecta y el registro continúa con `f_salida` = 0.
- Cortes que sí funcionan: seta, retirada del rearme, falla de comunicación con el variador (`M14.6`) y 2 s sin NETW del PLC 1.

## 6. Si algo falla

- **Disparo del variador:** seta o «Parar». Anotar el código del panel. STOP/RESET en el panel solo cuando la cinta esté detenida y el freno suelto. El CSV de ese ensayo es útil: bájelo igual. Subir la rampa o bajar el freno.
- **«Ensayo cortado»:** mirar las banderas; rearmar con SB1 y seguir. El ensayo se repite completo.
- **No hay datos en Modbus:** el laboratorio solo funciona por cable, no por MQTT.
- **Si Modbus no arranca:** los mismos ensayos se toman por PPI con `xk_hub.ensayo_ppi`, que usa `plan_ensayos.csv` y guarda `datos_lab/<fecha>/<id>.csv`. Ver el bloque 2 de `PLAN_LABORATORIO.md`, «Si Modbus sigue sin arrancar».
- **Al terminar:** Salir del modo laboratorio para que vuelvan las rampas normales. Si se cambió `F4.09` (opción de abajo), dejar el valor anotado.

## 7. Si sobran 5 minutos: la compensación del propio variador

**O1:** en el panel, anotar `F4.09` y ponerlo en 100 %; repetir P2 con el mismo freno, guardar como `O1.csv`; volver `F4.09` a su valor. Muestra cuánto mantiene la velocidad el variador solo, sin tocar el lazo. Es un cambio del variador: solo si el responsable del equipo lo aprueba. Si no, no se hace.

## 8. Al terminar

```bash
python herramientas/revisar_csv.py datos_lab/2026-11-07
```

`revisar_csv.py` dice qué ensayos faltan y si cada CSV está completo, sin MATLAB. Después:

- En MATLAB, desde `09_Control_Predictivo/matlab`: `identificar_cinta('../datos_lab/2026-11-07')`.
- Etapa 5 del proyecto: copiar `I1.csv` a `gemelo/cpu_virtual/datos/`. Criterio: las cuentas del encoder difieren 10 % o menos.
- Copiar los CSV y las notas a un segundo lugar antes de salir del laboratorio.
