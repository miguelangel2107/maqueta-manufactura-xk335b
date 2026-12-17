# Identificación con datos medidos, 2026-11-07

Planta real: PLC 5 solo, con el PC haciendo de PLC 1 (`ensayo_ppi --plc5`). CSV: I1, V1, Z1 y Z2. Script: `python/ajuste_real.py`. Figuras: `I1_ajuste_real.png`, `V1_validacion_real.png`.

Todo lo de esta página es **medido**, salvo lo marcado como hipótesis.

## Escalas

- `f_salida` (0x1001) viene en **0,1 Hz**, confirmado en el panel: a 30 Hz se lee 3,00. `ajuste_real.py`, `identificar_cinta.m`, `predecir.py` y Cinta en vivo la multiplican por 10 solos. Cinta en vivo decide con la consigna en régimen, porque el gemelo la da en 0,01 Hz.
- La corriente (0x1004) viene en **0,01 A**, confirmado: el usuario midió unos 70 mA en vacío a 50 Hz. Una muestra suelta alterna entre 0 y 0,07 a 0,08 A, así que solo sirven las medias de 0,5 s o más.
- Las velocidades en mm/s usan 16,67 cuentas/mm, valor sin verificar. Lo que no depende de esa calibración: **1,017 cuentas por Hz cada 10 ms**.

## Curva estática (I1, V1 y Z1 coinciden)

| Fuente | G (mm/s por Hz) | v0 (mm/s) |
|---|---:|---:|
| I1, mesetas de 25 y 35 Hz | 6,11 | 60,9 |
| V1, ajuste propio | 6,10 | 62,1 |
| Z1, rampa lenta por encima de 19 Hz | 6,10 | 65,0 |

**v ≈ 6,1 · f − 61 mm/s, válida por encima de unos 19 Hz.** Da 92 mm/s a 25 Hz, 122 a 30 Hz y unos 244 a 50 Hz. El gemelo supone 300 mm/s a 30 Hz, sin término fijo: da unas 2,5 veces más.

## Zona muerta (Z1 sube y Z2 baja a 1,96 Hz/s)

- **Al subir:** la banda empieza a moverse a 13,9 Hz y queda bajo la recta hasta unos 19 Hz (4 mm/s a 16 Hz, 45 a 18 Hz).
- **Al bajar:** se mantiene sobre la recta y se detiene a 9,3 Hz.
- Hay histéresis. El gemelo usa 15 y 12 Hz.

## Dinámica

| | I1 (rampa pedida 0,1 s) | V1 (rampa pedida 0,5 s) |
|---|---:|---:|
| Pedido → consigna confirmada | 90 ms | 100 ms |
| Rampa real, subida y bajada | 50 y 51 Hz/s | 92 y 87 Hz/s |
| Retardo total consigna → banda | 36 ms | 43 ms |
| τ del motor con la banda | No se distingue de la rampa (llega al mínimo del ajuste) | 0,055 s |
| Ajuste al propio ensayo | 77,6 % | 87,6 % |

- **Con 0,1 s el variador hace 50 Hz/s, como con 1,0 s.** Con 0,5 s y con 25,5 s sí sigue lo pedido.
  - Hipótesis: la escritura de 0,1 s no se aplica y queda la rampa anterior, o actúa un límite.
  - Para saberlo: repetir un escalón con 0,2 s.
  - Mientras tanto, I6 y los escalones con 0,1 s muestran la rampa, no el motor.
- **τ es corta:** 0,055 s o menos. No contradice los 0,02 s del gemelo, pero tampoco los confirma.
- **La latencia del PLC 5 al variador es de 90 a 100 ms**, no 40 a 60. Entra en el lazo de un PI en el PLC 5.
- **El ajuste no llega a 100 % por una ondulación** de 12,8 Hz a 152 mm/s y de 15,8 Hz a 193 mm/s, con una desviación de unos 6 mm/s. La frecuencia crece con la velocidad, a una vuelta cada unos 12 mm de banda, así que es mecánica: el modelo no la reproduce y la trata como ruido.

## Validación: modelo de I1 contra V1

- **Cuentas acumuladas: +1,07 %.** El criterio de la etapa 5 pide 10 % o menos: se cumple con este modelo. El modelo actual del gemelo no lo cumple.
- Ajuste de la forma: 79,1 % con la rampa de la cabecera de V1. El propio V1 llega a 87,6 %: el resto es la ondulación.

## Perturbación: P1 y P2, freno a mano a 30 Hz

El modelo para el predictor es `modelo_cinta_real.json`: G, v0, τ y θ salen de I1 y V1; fa y fp, de Z1 y Z2. El límite de par queda en 200 mm/s como supuesto, porque no se midió.

| | P1 (fuerte) | P2 (medio) |
|---|---:|---:|
| Velocidad sin freno / frenada | 122 / 44 mm/s | 122 / 110 mm/s |
| Carga estimada por el filtro, media (mín. a máx.) | 78 (41 a 110) mm/s | 12 (2 a 33) mm/s |
| Oscilación de la carga | 3,2 Hz | lenta |
| Corriente media leída | 0,03 → 0,106 | 0,03 → 0,044 |

- **El motor no se detuvo con P1.** La carga llegó a 110 mm/s: el par máximo equivale a más de unos 170 mm/s de deslizamiento (v0 más la carga).
- A 30 Hz quedan 20 Hz de margen, unos 122 mm/s. Un PI habría compensado P2 entero y casi todo P1, si el par alcanza a más frecuencia. Eso no se probó.
- **La corriente indica el par.** A 30 Hz, con medias de 0,5 s:
  - **I ≈ 0,028 A + 0,00101 A por cada mm/s de carga**, con r = 0,96 contra la carga que estima el filtro con la velocidad.
  - Se desvía 0,0095 A de la recta, o sea unos ±9 mm/s de carga.
  - En vacío da 28 mA a 30 Hz y 70 mA a 50 Hz (medido por el usuario): hay que comparar siempre a la misma frecuencia.
  - La velocidad estima la carga antes y con menos ruido; la corriente sirve para confirmarla y para el par.
  - Para pasarla a N·m hacen falta los datos de placa del motor.
- **Avisos del predictor** (`prediccion_real.md`, figuras `P1_prediccion.png` y `P2_prediccion.png`):
  - Con el ajuste de los datos sintéticos (σ_r = 20) avisaba en falso antes del freno: la banda varía despacio 3 a 5 mm/s.
  - Con σ_r = 2 (`AJUSTE_REAL`, también en Cinta en vivo) no hay avisos falsos en I1, V1, P1 ni P2. El umbral queda en 8 % (P1) y 7 % (P2), por encima de esa variación.
  - **El aviso llega 0,02 s antes del cruce, en los dos frenos.** Un freno a mano entra en menos de 0,5 s: no se puede anunciar, solo detectar y medir.
- **Proyección a 1 s:**
  - Con la consigna conocida (I1, V1), error de 10 mm/s contra 41 a 78 mm/s de la persistencia: sí predice el efecto de lo que se pide.
  - Durante un freno, igual que la persistencia: 35 mm/s en P1 y 8,5 mm/s en P2.
  - La banda del 95 % cubre 95 % en P2 y 64 % en P1, donde el freno oscila a 3,2 Hz.

## `identificar_cinta.m` con los seis CSV reales

```bash
matlab -batch "cd matlab; identificar_cinta('../datos_lab/2026-11-07')"
```

Con datos reales, el script cambia tres cosas:
- usa `f_salida` medida en lugar de la rampa pedida;
- deja G y v0 de la curva estática: 19 mesetas dan G = 6,04 y v0 = 59,3;
- ajusta solo con I1.

| Resultado | Valor |
|---|---|
| Zona muerta | fa = 13,7 Hz, fp = 9,3 Hz |
| τ | 0,027 ± 0,029 s: no se distingue de cero con este muestreo |
| θ | −0,005 s: `f_salida` se lee con atraso |
| Validación con V1 | ajuste 86,6 %, RMSE 7,9 mm/s, **cuentas +0,42 %** |
| Carga máxima, P1 y P2 | 100 y 25 mm/s |
| `s_max` | Queda en el valor inicial (150): ningún ensayo lo alcanzó |

Figuras: `ajuste_validacion.png` y `estatica_corriente.png`. Con datos sintéticos, `prueba_identificacion` sigue pasando.

## Placa del motor (foto del usuario)

JSCC 80YS25GY38: motor trifásico de inducción de 25 W, con reductor aparte de 10:1. Lo que sigue se lee en la foto y conviene confirmarlo en la placa: 1300 r/min a 50 Hz (1600 a 60 Hz) y unos 0,19 A.

- **Deslizamiento nominal:** (1500 − 1300)/1500 = 13 %, propio de un motor tan chico. Explica parte del término fijo v0.
- **Par nominal en el motor:** 25 W / (1300 · 2π/60) = 0,18 N·m. En la salida del reductor, unos 1,8 N·m por el rendimiento del reductor, que no se conoce.
- **Par de P1, solo orden de magnitud:** si la corriente sobre el vacío creciera en proporción al par, P1 habría pedido (0,106 − 0,028)/(0,19 − 0,028) ≈ 48 % del nominal, unos 0,09 N·m en el motor. Cerca del vacío la corriente no crece en proporción al par, así que es solo una cota.
- **Hipótesis a comprobar:** el «38» del modelo puede indicar 380 V. Si el variador entrega 220 V, el motor trabaja con poco flujo: menos par, más deslizamiento y 70 mA en vacío en lugar de unos 0,1 A. Para saberlo: tensión nominal en la placa y `b0.02` del variador.

## Simulink en tiempo real

Ver `simulink/LEEME.md`. El modelo corre al lado de la cinta real, con la misma frecuencia. Reproduciendo P1, con la carga de 78 mm/s aplicada mientras la real frena, el recorrido difiere −3,1 %.

## Falta

- La rampa de 0,2 s.
- El límite de par: hasta dónde aguanta, sin pasar de lo que se pueda frenar con seguridad.
- Pasar G, v0 y la zona muerta al gemelo. Su cinta no tiene término fijo, así que hace falta cambiar `celda_virtual.py`.
