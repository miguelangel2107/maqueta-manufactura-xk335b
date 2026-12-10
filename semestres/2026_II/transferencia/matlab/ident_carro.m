% ident_carro.m - Funcion de transferencia del carro de Transporte con los ensayos del PLC 1 (ensayo_carro.py).
% Entrada u: pulsos/s mandados. Salida y: cuentas del encoder (100 = 1 mm). Modelo P1DI: K e^(-Td s) / (s (Tp1 s + 1)).
% Ensayos del 2026-12-07: E1 ida y vuelta a 8000 pulsos/s, E2 secuencia aleatoria (semilla 3).

carpeta = fullfile(fileparts(mfilename('fullpath')), 'datos', '2026-12-07');
d1 = readtable(fullfile(carpeta, 'E1.csv'), 'CommentStyle', '#');
d2 = readtable(fullfile(carpeta, 'E2.csv'), 'CommentStyle', '#');
Ts = d1.t_s(2) - d1.t_s(1);
e1 = iddata(d1.y_cuentas, d1.u_pulsos_s, Ts, 'InputName', 'u', 'OutputName', 'y');
e2 = iddata(d2.y_cuentas, d2.u_pulsos_s, Ts, 'InputName', 'u', 'OutputName', 'y');

% Identificar con E1 y validar con E2 (no entra al ajuste)
m1 = procest(e1, 'P1DI');
figure('Name', 'Validacion con E2'); compare(e2, m1);

% Con los dos ensayos juntos. Partir del modelo de E1: sin valores iniciales procest cae en un minimo local.
m = procest(merge(e1, e2), m1);
G = tf(m)
figure('Name', 'Modelo con E1 y E2'); compare(merge(e1, e2), m);
