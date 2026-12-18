# Laboratorio de la cinta de Selección

Modo laboratorio de la celda XK-335B para obtener el modelo matemático del motor de la cinta de Selección (ETN-902 y ETN-1034, laboratorios 4, 5 y 6). Programas: AWL rev. 2026-11-03 del PLC 1 y del PLC 5.

## 1. Qué hace

En el modo laboratorio la celda no arranca y el carro no se mueve: **solo la cinta obedece al ensayo**. El ensayo es un escalón de frecuencia en lazo abierto:

1. La cinta acelera a la frecuencia inicial `f0` y se asienta durante la espera.
2. Empieza el registro: cada `Ts` el PLC 5 guarda una muestra.
3. En `t = n_pre·Ts` pide `f1` (el escalón).
4. En «Escalón y vuelta», vuelve a `f0` después de la duración del escalón.
5. Al terminar, la cinta para y las muestras pasan al SCADA.

El muestreo lo hace el **PLC 5 con una interrupción temporizada** (evento 10, `SMB34 = Ts`): el periodo es exacto y no depende de la red ni del PC. El PLC 1 copia las muestras por PPI y el SCADA las lee por el cable Modbus. **El laboratorio no funciona por MQTT ni por internet.**

Cada muestra tiene:

| Columna del CSV | Qué es | Origen |
|---|---|---|
| `f_pedida_Hz` | Frecuencia que pide el programa del ensayo | Se calcula con los parámetros |
| `f_consigna_Hz` | Consigna que el variador **confirmó** por Modbus (registro `0x1000`) | PLC 5 |
| `f_salida_Hz` | Frecuencia de salida del variador (registro `0x1001`) | Lectura Modbus del variador |
| `corriente_A` | Corriente de salida del variador (registro `0x1004`) | Lectura Modbus del variador |
| `cuentas` | Avance del encoder de la cinta en el intervalo que termina en esa muestra | `HC0` del PLC 5, cuadratura x4 |
| `velocidad_mm_s` | `cuentas / Ts / cuentas_por_mm` | SCADA |
| `vel_rodillo_rpm`, `vel_motor_rpm` | Solo si se carga el diámetro del rodillo motriz; el motor gira 10 veces más rápido (reductor 10:1) | SCADA |

`f_salida_Hz` y `corriente_A` se refrescan cada **25 a 35 ms** (una trama Modbus del PLC 5 al variador a 19 200 bps): entre dos lecturas el valor se repite, como un retenedor de orden cero. El encoder es exacto en cada muestra.

## 2. Cómo hacer un ensayo

**Requisitos:**
- El PLC 1 conectado por cable al PC (SCADA con Web Serial o con el concentrador `xk-hub`) y con su selector en **RUN**.
- La celda en reposo: carro quieto, sin ciclo en curso.
- **Selección rearmada** (SB1 de su tablero).
- **Sin piezas sobre la cinta.**

**Pasos:**
1. En el SCADA, abra **Laboratorio → Laboratorio de la cinta** y pulse **Entrar al modo laboratorio**. Espere el estado «Laboratorio activo»: el PLC 1 y Selección confirman.
2. Cargue los parámetros y pulse **Iniciar ensayo**. «Marcha a f0» hace girar la cinta sin registrar, para mirar antes.
3. Mire las gráficas. Las muestras llegan mientras dura el ensayo y terminan de copiarse unos segundos después: 500 muestras tardan unos 10 s más.
4. Pulse **Descargar CSV**.
5. Al terminar, pulse **Salir del modo laboratorio**. El variador recupera las rampas normales y la celda vuelve a operar.

**Paradas:** la seta, el atasco, la falta de rearme o la falla de comunicación con el variador cortan el ensayo (estado «Ensayo cortado»). Si el PLC 1 deja de mandar el NETW del laboratorio durante 2 s, Selección sale sola del laboratorio y para la cinta.

## 3. Recomendaciones para identificar el modelo

### Cadena del proceso

```
SCADA -> Modbus RTU (cable) -> PLC 1 -> PPI -> PLC 5 -> Modbus RTU -> variador Powtran PI9100A (V/f)
      -> motor trifasico -> reductor 10:1 -> rodillo -> banda -> encoder HC0 (x4, ~16,7 cuentas/mm)
```

- **Entrada `u(t)`:** frecuencia del variador (Hz).
- **Salida `y(t)`:** velocidad de la banda (mm/s, del encoder).
- **Perturbación:** piezas sobre la banda y rozamiento.
- La corriente sirve para estimar el par de carga en un modelo electromecánico.

### No linealidades: trabaje alrededor de un punto de operación

- **Zona muerta:** con la cinta parada, por debajo de **unos 15 Hz** el motor no tiene par para vencer el rozamiento estático y la banda no arranca. Ya en marcha, se detiene por debajo de una frecuencia algo menor.
- **Límite:** el variador está limitado a **50 Hz** (`F0.19 = 50,00`), y el PLC 5 recorta cualquier pedido mayor.
- Haga escalones de 5 a 10 Hz **por encima de 20 Hz**, por ejemplo 25 → 35 → 25 Hz. El modelo lineal vale cerca de ese punto.
- Repita en dos o tres puntos (20–30, 30–40, 35–45 Hz) para ver si la ganancia y la constante de tiempo cambian.
- «Escalón y vuelta» muestra si la subida y la bajada son iguales.

### Rampas del variador

El variador no aplica un escalón puro: limita la pendiente de la frecuencia a `50 Hz / t_rampa`.

| Rampa | Pendiente | Un escalón de 10 Hz tarda |
|---|---|---|
| 1,0 s (aceleración normal del programa, `VW362`) | 50 Hz/s | 0,2 s |
| 0,5 s (deceleración normal, `VW364`) | 100 Hz/s | 0,1 s |
| **0,1 s** (mínima) | 500 Hz/s | **0,02 s** |

- **Con la rampa normal se identifica sobre todo la rampa, no el motor.** Para el ensayo use la mínima, 0,1 s, que es la que trae el formulario.
- Si el variador dispara por sobrecorriente al acelerar, suba a 0,2 o 0,3 s.
- Las rampas del ensayo se escriben en la RAM del variador (`0x000D` / `0x000E`), sin gastar la EEPROM, y al salir del laboratorio vuelven las normales.
- Otra opción: use `f_salida_Hz` como entrada del modelo. Esa ya es la frecuencia que ve el motor, con la rampa incluida.

### Periodo de muestreo

- La constante de tiempo mecánica de un motorreductor pequeño con banda es de decenas de milisegundos. El gemelo arranca con 20 ms, un valor que hay que reemplazar por el medido.
- Con la regla `τ/10 ≤ Ts ≤ τ/4`, use **Ts = 5 o 10 ms** para identificar. El registro admite 550 muestras: 2,75 s con 5 ms, 5,5 s con 10 ms.
- **Resolución del encoder:** con Ts = 10 ms, una cuenta equivale a unos 6 mm/s, cerca del 2 % a 300 mm/s. Para ver mejor la forma, filtre o promedie; para el régimen permanente, promedie varias muestras.

### Tiempo muerto

- La consigna llega al variador unos **40 a 60 ms** después del pedido: una o dos tramas Modbus del PLC 5, más la que estaba en curso.
- Para el modelo del motor, use `f_consigna_Hz` como entrada: así esa latencia no queda dentro del modelo.
- Si el controlador del Lab 6 va a mandar la frecuencia por el mismo camino (PLC 5 → Modbus → variador), esa latencia **sí** está en el lazo: modélela como tiempo muerto (`e^(-θs)`).

### Reductor y velocidades

- **Reductor 10:1:** la velocidad del motor es 10 veces la del rodillo.
- Con un motor de 4 polos, la velocidad de sincronismo a 50 Hz es 1500 r/min: 150 r/min en el rodillo, menos el deslizamiento. Verifique los polos en la placa del motor.
- Para las rpm, cargue el diámetro del rodillo motriz en «Conversión de unidades».
- Las cuentas por mm del encoder están calibradas en unas 16,7. Se pueden verificar midiendo una marca de la banda.

## 4. Uso del CSV en MATLAB

`ensayo_cinta.m` (en esta carpeta) lee el CSV, grafica las señales y arma los datos para la identificación:

```matlab
d = readtable('ensayo_cinta_1.csv', 'CommentStyle', '#');
Ts = d.t_s(2) - d.t_s(1);
u = d.f_consigna_Hz - d.f_consigna_Hz(1);      % desviaciones respecto del punto de operacion
y = d.velocidad_mm_s - mean(d.velocidad_mm_s(1:20));
datos = iddata(y, u, Ts);                       % System Identification Toolbox
modelo = procest(datos, 'P1D');                 % K e^(-Td s) / (Tp1 s + 1)
```

Sin el toolbox, el script calcula una aproximación de primer orden con el método del 63 %.

## 5. El gemelo para el laboratorio 5

El gemelo con los PLC virtuales corre el mismo programa y tiene el mismo modo laboratorio: el SCADA no distingue la planta del gemelo. La cinta del gemelo se modela así:

- **Primer orden:** constante de tiempo `cinta_tau_s`, en la ventana Calibración del gemelo.
- **Zona muerta:** no arranca por debajo de `cinta_f_arranque_hz` (15 Hz) y, en marcha, para por debajo de `cinta_f_parada_hz` (12 Hz).
- **Corriente:** estimada (magnetización + carga + aceleración).

Después de identificar la planta real, cargue esos valores en Calibración: el gemelo queda con el modelo de la planta, para probar el controlador antes de llevarlo al PLC (la condición del laboratorio 5).

## 6. Registros Modbus del laboratorio (para su propio programa, laboratorio 8)

Esclavo Modbus del PLC 1, dirección 1, 115 200 bps, 8-N-1. Registro 40001 = `VW1000`.

| Registro | PLC 1 | Contenido |
|---|---|---|
| 40129 | `VW1256` | Orden: 1 entrar, 2 salir, 4 iniciar ensayo, 5 parar, 6 marcha de prueba a f0, 7 parar la marcha. El PLC contesta 0 (aceptada) o 3 (no ahora). |
| 40130 | `VW1258` | Estado: bit 0 laboratorio, bit 1 Selección en laboratorio, bit 2 Selección en red, bit 3 muestras completas |
| 40132 | `VW1262` | Byte alto `Ts` (ms, 5..250), byte bajo rampa de aceleración (0,1 s) |
| 40133 | `VW1264` | Byte alto rampa de deceleración (0,1 s), byte bajo espera a f0 (0,1 s) |
| 40134 / 40135 | `VW1266` / `VW1268` | `f0` / `f1` (0,01 Hz, 0..5000) |
| 40136 / 40137 / 40138 | `VW1270` / `VW1272` / `VW1274` | `n_pre`, `n_esc` (0 = sin vuelta), `n_total` (10..550) |
| 40139 | `VW1276` | Byte alto estado del ensayo (0 fuera, 1 reposo, 2 configurando el variador, 3 espera a f0, 4 registrando, 5 terminado, 6 cortado, 7 marcha de prueba), byte bajo banderas de Selección (bit 0 laboratorio, 1 variador configurado, 2 falla del variador, 3 emergencia, 4 sin rearmar, 5 cinta en marcha, 6 atasco) |
| 40140 | `VW1278` | Muestras registradas |
| 40141 / 40142 / 40143 | `VW1280` / `VW1282` / `VW1284` | Consigna confirmada, frecuencia de salida (0,01 Hz), corriente (0,01 A) |
| 40144 | `VW1286` | Byte alto número de ensayo, byte bajo `Ts` del ensayo |
| 40145..40146 | `VD1288` | Posición del encoder `HC0` |
| 40147 | `VW1292` | Muestras ya copiadas al PLC 1 |
| 42001 + 4k .. 42004 + 4k | `VW5000 + 8k` | Muestra k: cuentas del intervalo (con signo), consigna, frecuencia de salida (0,01 Hz), corriente (0,01 A) |

Para iniciar, escriba primero 40132..40138 y después 4 en 40129. Las muestras de un ensayo nuevo empiezan cuando cambia el número de ensayo.

Para la base de datos (ETN-1000): el CSV del ensayo, o estos registros leídos por el cable. La imagen normal de la planta (40001..40128) también se publica por MQTT, pero el laboratorio no.
