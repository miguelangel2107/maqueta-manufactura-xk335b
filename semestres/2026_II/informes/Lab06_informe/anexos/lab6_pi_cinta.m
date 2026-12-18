clear; clc; close all;
try, set(groot, 'defaultFigureTheme', 'light'); catch, end
lab4 = fullfile('..', '..', 'Lab04_Identificacion_Caja_Negra_DDL');
img = fullfile('..', 'Informe_Lab06', 'img');
if ~exist(img, 'dir'), mkdir(img); end
load(fullfile(lab4, 'modelo_cinta_lab4.mat'));     % K, tau_s, th_s, A, B, tau_f, tau_v

Ts = 0.05;
s = tf('s'); z = tf('z', Ts);

%% Sintonia IMC (modelo fisico: G = 6,11, tau = 0,055 s, retardo 0,16 s)
Gm = 6.11; tau_m = 0.055;
ret = 0.095 + 0.04 + Ts/2;           % latencia PLC-variador + retardo de la banda + medio periodo
lambda = ret;
Kp = tau_m/(Gm*(lambda + ret));      % [Hz por mm/s]
Ki = Kp/tau_m;                       % [Hz por mm/s por s]
fprintf('\n=== SINTONIA IMC ===\n');
fprintf('retardo = %.3f s  lambda = %.3f s\n', ret, lambda);
fprintf('Kp = %.4f Hz/(mm/s)   Ki = %.4f Hz/(mm/s s)\n', Kp, Ki);
c = 1/(Ts*16.67);                    % mm/s que vale una cuenta en 50 ms
fprintf('En el PLC (0,01 Hz por cuenta): Kp = %.3f  Ki*T = %.3f\n', 100*Kp*c, 100*Ki*Ts*c);

%% Controlador discreto y planta discreta
C = Kp + Ki*Ts*z/(z - 1)             % integrador rectangular hacia adelante
G = c2d(K*exp(-th_s*s)/(tau_s*s + 1), Ts, 'zoh')
G = ss(absorbDelay(G));                          % retardo como estados (z^-4)
C = ss(C);
Gd = ss(c2d(-1/(tau_f*s + 1), Ts, 'zoh'));       % perturbacion de carga (perdida de velocidad)

L = C*G;
[Gm_, Pm_, ~, wc] = margin(L);
fprintf('\n=== ESTABILIDAD ===\n');
fprintf('Margen de ganancia = %.1f dB   Margen de fase = %.1f grados   wc = %.2f rad/s\n', 20*log10(Gm_), Pm_, wc);
T_ry = feedback(L, 1);
polos = pole(T_ry);
fprintf('Polo de mayor modulo en lazo cerrado: |z| = %.3f\n', max(abs(polos)));

figure; margin(L); grid on;
claro(gcf); exportgraphics(gcf, fullfile(img, 'bode_lazo.png'), 'Resolution', 150);

%% Respuesta a la referencia y a la perturbacion
t = (0:Ts:10)';
r = 10*(t >= 1);                     % escalon de 10 mm/s
d = 50*(t >= 4 & t < 7);             % freno equivalente a 50 mm/s
y_r = lsim(T_ry, r, t);
y_d = lsim(Gd/(1 + L), d, t);
y = y_r + y_d;
u = lsim(C/(1 + L), r, t) - lsim(C*Gd/(1 + L), d, t);
y_la = lsim(Gd, d, t);               % lazo abierto: la perturbacion pasa entera

info = stepinfo(T_ry);
fprintf('\n=== RESPUESTA ===\n');
fprintf('Sobreimpulso = %.1f %%   tiempo de establecimiento = %.2f s\n', info.Overshoot, info.SettlingTime);
fprintf('Caida maxima con freno de 50 mm/s: lazo abierto %.1f mm/s, lazo cerrado %.1f mm/s\n', -min(y_la), -min(y_d));
k = t >= 5 & t < 7;                  % ultimos 2 s del freno
fprintf('Error medio de 5 a 7 s: lazo abierto %.1f mm/s, lazo cerrado %.1f mm/s\n', -mean(y_la(k)), -mean(y_d(k)));
[~, kmin] = min(y_d);
k2 = find(t > t(kmin) & abs(y_d) < 5, 1);
fprintf('Tiempo para volver a menos de 5 mm/s de error: %.2f s\n', t(k2) - 4);
fprintf('Aumento de frecuencia en regimen durante el freno: %.1f Hz\n', u(find(t < 7, 1, 'last')) - u(find(t < 4, 1, 'last')));

figure;
subplot(2,1,1);
h1 = stairs(t, r, 'k--'); hold on;
h3 = stairs(t, y_la + r, 'r', 'LineWidth', 1.0);
h2 = stairs(t, y, 'b', 'LineWidth', 1.4);
grid on; ylabel('\Delta v [mm/s]');
legend([h1 h2 h3], {'referencia', 'lazo cerrado (PI)', 'lazo abierto'}, 'Location', 'southwest');
title('EscalA3n de referencia en t = 1 s y freno de 4 a 7 s');
subplot(2,1,2); stairs(t, u, 'm', 'LineWidth', 1.2); grid on;
xlabel('Tiempo [s]'); ylabel('\Delta f [Hz]');
claro(gcf); exportgraphics(gcf, fullfile(img, 'simulacion_pi.png'), 'Resolution', 150);

save('pi_cinta_lab6.mat', 'Kp', 'Ki', 'Ts', 'C', 'G', 'Gd');

%% Funciones
function claro(f)
try, theme(f, "light"); catch, set(f, "Color", "w"); end
end
