# Predicción: datos MEDIDOS, modelo identificado con ellos

Error de proyección a H segundos (RMSE mm/s) frente a suponer que la velocidad no cambia (persistencia) y cobertura de la banda del 95 %.

| Ensayo | H = 1 s | persist. | cobertura | H = 2 s | persist. | cobertura | H = 3 s | persist. | cobertura |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| I1 | 10.5 | 40.7 | 97 % | 9.9 | 57.0 | 99 % | 10.9 | 53.9 | 100 % |
| Z1 | 14.7 | 13.1 | 77 % | 17.1 | 21.2 | 75 % | 20.8 | 29.5 | 74 % |
| Z2 | 14.0 | 11.8 | 91 % | 22.1 | 19.1 | 95 % | 32.0 | 27.2 | 95 % |
| V1 | 9.7 | 78.1 | 99 % | 8.1 | 110.8 | 100 % | 9.7 | 107.1 | 100 % |
| P1 | 35.4 | 35.4 | 64 % | 51.7 | 51.7 | 40 % | 61.1 | 61.0 | 29 % |
| P2 | 8.5 | 8.5 | 95 % | 10.9 | 10.9 | 98 % | 12.7 | 12.4 | 97 % |

Aviso: la velocidad proyectada cae más de 5 % bajo la estática. Adelanto: tiempo hasta que la velocidad filtrada cruza ese 5 %. Retardo: desde el inicio del freno, conocido solo porque el dato es sintético.

| Ensayo | H | t cruce real (s) | t aviso (s) | adelanto (s) | retardo desde el inicio (s) |
|---|---:|---:|---:|---:|---:|
| P1 | 1 | 2.54 | 2.52 | 0.02 | — |
| P1 | 2 | 2.54 | 2.52 | 0.02 | — |
| P1 | 3 | 2.54 | 2.52 | 0.02 | — |
| P2 | 1 | 4.76 | 4.74 | 0.02 | — |
| P2 | 2 | 4.76 | 4.74 | 0.02 | — |
| P2 | 3 | 4.76 | 4.74 | 0.02 | — |

Avisos falsos en ensayos sin freno: 0 de 6 combinaciones ensayo-horizonte.
