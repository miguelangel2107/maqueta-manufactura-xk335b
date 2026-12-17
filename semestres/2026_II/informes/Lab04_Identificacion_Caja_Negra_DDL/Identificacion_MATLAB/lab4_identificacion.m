%% Laboratorio 4 - Identificacion de la cinta de Seleccion (XK-335B)
% UMSA - Ingenieria Electronica - ETN-902 / ETN-1034 - II/2026
% Metodos de Smith y Sundaresan-Krishnaswamy sobre el ensayo I1
% (escalon 25 -> 35 Hz, Ts = 10 ms) y validacion con el ensayo V1.

clear; clc; close all;
try, set(groot, 'defaultFigureTheme', 'light'); catch, end
datos = fullfile('..', 'Ensayos_Escalon', 'datos_lab_2026-11-07');
img   = fullfile('..', 'Informe_Lab04', 'img');
if ~exist(img, 'dir'), mkdir(img); end

leer = @(f) readtable(fullfile(datos, f), 'CommentStyle', '#');
I1 = leer('I1.csv');  V1 = leer('V1.csv');

t = I1.t_s;  u = I1.f_pedida_Hz;  y = I1.velocidad_mm_s;
ys = movmean(y, 9);                       % media movil de 90 ms (cuantizacion del encoder)

k0 = find(diff(u) > 0, 1) + 1;            % escalon de subida
k1 = find(diff(u) < 0, 1) + 1;            % escalon de bajada
du = u(k0) - u(k0-1);
y_ini = mean(ys(k0-60:k0-1));
y_fin = mean(ys(k1-80:k1-1));
K  = (y_fin - y_ini) / du;                % [mm/s por Hz]
v0 = K*u(k0-1) - y_ini;                   % v = K f - v0

% respuesta normalizada y tiempos caracteristicos
yn = (ys(k0:k1-1) - y_ini) / (y_fin - y_ini);
tt = t(k0:k1-1) - t(k0);
tp = @(p) interp1(yn(find(yn >= p, 1) + [-1 0]), tt(find(yn >= p, 1) + [-1 0]), p);
t28 = tp(0.283); t353 = tp(0.353); t632 = tp(0.632); t853 = tp(0.853);

tau_s = 1.5*(t632 - t28);    th_s = t632 - tau_s;              % Smith
tau_k = 0.67*(t853 - t353);  th_k = 1.3*t353 - 0.29*t853;      % Sundaresan

fprintf('\n=== IDENTIFICACIÓN (I1) ===\n');
fprintf('K   = %.3f mm/s/Hz   v0 = %.1f mm/s\n', K, v0);
fprintf('t28 = %.0f ms  t63 = %.0f ms  t35 = %.0f ms  t85 = %.0f ms\n', 1e3*[t28 t632 t353 t853]);
fprintf('Smith:      tau = %.3f s   theta = %.3f s\n', tau_s, th_s);
fprintf('Sundaresan: tau = %.3f s   theta = %.3f s\n', tau_k, th_k);

s = tf('s');
G_smith = K*exp(-th_s*s)/(tau_s*s + 1)
G_sk    = K*exp(-th_k*s)/(tau_k*s + 1);

% simulacion en desviacion respecto del regimen inicial
sim1 = @(G, tv, uv) lsim(G, uv - uv(1), tv) + ys(1);
yS = sim1(G_smith, t, u);  yK = sim1(G_sk, t, u);
fit = @(y, ym) 100*(1 - norm(y - ym)/norm(y - mean(y)));
fprintf('Ajuste I1:  Smith %.1f %%   Sundaresan %.1f %%\n', fit(ys, yS), fit(ys, yK));

% validacion cruzada con V1
tv = V1.t_s; uv = V1.f_pedida_Hz; yv = movmean(V1.velocidad_mm_s, 9);
yVS = lsim(G_smith, uv - uv(1), tv) + yv(1);
fprintf('Validación V1 (modelo Smith): %.1f %%\n', fit(yv, yVS));
vaf = @(y, ym) 100*(1 - var(y - ym)/var(y));
fprintf('VAF (varianza explicada): I1 %.1f %%   V1 %.1f %%\n\n', vaf(ys, yS), vaf(yv, yVS));

figure('Name','Modelos'); plot(t, y, 'Color', [.8 .8 .8]); hold on;
plot(t, ys, 'k', t, yS, 'b', t, yK, 'g', 'LineWidth', 1.2); grid on;
legend('cruda','filtrada', sprintf('Smith %.1f %%', fit(ys,yS)), sprintf('Sundaresan %.1f %%', fit(ys,yK)));
xlabel('Tiempo [s]'); ylabel('Velocidad [mm/s]'); title('Modelo FOPDT contra el ensayo I1');
claro(gcf); exportgraphics(gcf, fullfile(img, 'matlab_i1_modelos.png'), 'Resolution', 150);

figure('Name','Validación'); plot(tv, V1.velocidad_mm_s, 'Color', [.8 .8 .8]); hold on;
plot(tv, yv, 'k', tv, yVS, 'b', 'LineWidth', 1.2); grid on;
legend('V1 cruda','V1 filtrada','modelo de I1'); xlabel('Tiempo [s]'); ylabel('Velocidad [mm/s]');
title(sprintf('Validación cruzada con V1: ajuste %.1f %%', fit(yv, yVS)));
claro(gcf); exportgraphics(gcf, fullfile(img, 'matlab_v1_validacion.png'), 'Resolution', 150);

%% Modelo en espacio de estados
% x1 = posicion de la banda [mm], x2 = velocidad [mm/s], x3 = frecuencia del variador [Hz]
tau_f = 0.055;   % constante mecanica motor + banda (ensayo V1)
tau_v = 0.10;    % rampa del variador como primer orden
A = [0 1 0; 0 -1/tau_f K/tau_f; 0 0 -1/tau_v];
B = [0; 0; 1/tau_v];
E = [0; -1/tau_f; 0];           % perturbacion (carga / freno)
C = [1 0 0];                    % posicion medida con el encoder
D = 0;
sys = ss(A, B, C, D)
save(fullfile('..', 'modelo_cinta_lab4.mat'), 'G_smith', 'G_sk', 'K', 'v0', 'tau_s', 'th_s', 'A', 'B', 'C', 'D', 'E', 'tau_f', 'tau_v');

%% Funciones
function claro(f)
try, theme(f, "light"); catch, set(f, "Color", "w"); end
end
