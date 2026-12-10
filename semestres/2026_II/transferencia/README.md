# Función de transferencia de la unidad de transporte

Laboratorios 4 y 5 (ETN-902 y ETN-1034). Planta: PLC CPU 226 CN → driver MINAS A4 → servomotor de 200 W → correa y carro (1,1 m de riel). La posición se mide con el encoder del motor a través del [lector del encoder](../circuito-encoder/).

![Diagrama de bloques completo](../diagramas-bloques/TRANSPORTE_diagrama_bloques_completo.jpg)

## Entrada y salida

- **Entrada:** frecuencia del PTO (pulsos/s), una orden de velocidad. 100 pulsos = 1 mm.
- **Salida:** posición del encoder en el HSC4 (1 cuenta = 0,01 mm).

Como la posición es la integral de la velocidad, el modelo lleva un integrador:

$$G(s) = \frac{K\,e^{-t_d s}}{s\,(\tau s + 1)}$$

Ante un escalón la posición crece como rampa, así que Smith y Sundaresan se aplican sobre la velocidad.

## Ensayos

| Archivo | Uso | Contenido |
|---|---|---|
| `ensayos/E1.csv` | Identificación | +8000 p/s durante 300 ms, pausa de 150 ms y −8000 p/s (pico de 23,89 mm). |
| `ensayos/E2.csv` | Validación cruzada | Escalones hasta ±12 048 p/s. |
| `ensayos/E3.csv` a `E5.csv` | Validación | Escalones largos y Simulink frente a la maqueta. |

## Modelos

| Modelo | Función de transferencia | Parámetros | FIT E1 | FIT E2 |
|---|---|---|---|---|
| ident (2 polos, 1 cero) | $\dfrac{-0{,}3313\,s + 41{,}17}{s^2 + 42{,}06\,s}$ | K = 0,9788, τ = 23,78 ms, cero en +124,3 | — | — |
| P1DI (K libre) | $\dfrac{0{,}978\,e^{-0{,}003 s}}{0{,}029\,s^2 + s}$ | K = 0,978, τ = 29,0 ms, t_d = 3,0 ms | 97,48 % | 94,61 % |
| **P1DI1 (K = 1)** | $\dfrac{e^{-0{,}003 s}}{0{,}030119\,s^2 + s}$ | K = 1, τ = 30,12 ms, t_d = 3,0 ms | 96,35 % | 92,71 % |
| Smith / Sundaresan | — | τ = 35,2 ms / 27,5 ms | 91,9 – 92,7 % | 87,5 – 87,7 % |

Se eligió **P1DI1 (K = 1)**: el driver no pierde pulsos, así que el modelo no deriva en el recorrido completo (1080 mm); con K = 0,978 sí se separa. Error de seguimiento: $e_{ss} = v\,\tau_{eff} = 100 \times 0{,}033 \approx 3{,}3$ mm.

- **Smith (28,3 % y 63,2 %):** τ = 1,5·(t63,2 − t28,3), t_d = t63,2 − τ → τ = 35,17 ms, t_d = 9,32 ms.
- **Sundaresan (35,3 % y 85,3 %):** τ = 0,67·(t85,3 − t35,3), t_d = 1,3·t35,3 − 0,29·t85,3 → τ = 27,48 ms, t_d = 14,88 ms.
- **Mínimos cuadrados** sobre la posición: τ = 29,0 – 30,1 ms, t_d = 3,0 ms.

## Espacio de estados

Con $x_1$ = posición (mm) y $x_2$ = velocidad (mm/s):

$$\dot x = \begin{bmatrix} 0 & 1 \\ 0 & -33{,}2 \end{bmatrix} x + \begin{bmatrix} 0 \\ 33{,}2 \end{bmatrix} u, \qquad y = \begin{bmatrix} 1 & 0 \end{bmatrix} x$$

Controlable y observable (det 𝒞 = −1102,4; det 𝒪 = 1), listo para la realimentación de estados del Lab 7. En Simulink ajusta 98,2 % a la medición en los tres ensayos.

Scripts y modelos de Simulink en `matlab/`; capturas en `capturas-matlab/` y `diapositivas/`; ecuaciones del driver, motor y carro en `Modelo_fisico_carro.pdf`.
