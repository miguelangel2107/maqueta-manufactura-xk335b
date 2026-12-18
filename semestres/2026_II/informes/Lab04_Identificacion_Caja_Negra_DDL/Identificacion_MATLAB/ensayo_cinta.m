% ensayo_cinta.m - Lee un ensayo de la cinta de Seleccion (CSV del SCADA, Laboratorio de la cinta)
% y arma los datos para identificar el modelo del motor de la cinta.
% Celda XK-335B - ETN-902 / ETN-1034. Ver Laboratorio_Cinta.md en esta carpeta.

archivo = 'ensayo_cinta_1.csv';                 % cambie por el nombre de su archivo
d = readtable(archivo, 'CommentStyle', '#');

t  = d.t_s;
Ts = t(2) - t(1);
fp = d.f_pedida_Hz;                             % programa del ensayo
fc = d.f_consigna_Hz;                           % consigna confirmada por el variador
fo = d.f_salida_Hz;                             % salida del variador (se refresca cada 25 a 35 ms)
if max(fo) > 0 && max(fo) < max(fc) / 5         % el variador real la da en 0,1 Hz (F0.02 = 1)
    fo = fo * 10;
end
v  = d.velocidad_mm_s;                          % velocidad de la banda (encoder)
I  = d.corriente_A;

figure('Name', 'Ensayo de la cinta');
subplot(3, 1, 1); plot(t, fp, '--', t, fc, t, fo); grid on;
ylabel('f (Hz)'); legend('pedida', 'consigna', 'salida', 'Location', 'best');
subplot(3, 1, 2); plot(t, v); grid on; ylabel('v (mm/s)');
subplot(3, 1, 3); plot(t, I); grid on; ylabel('I (A)'); xlabel('t (s)');

% ---- Datos alrededor del punto de operacion (antes del escalon)
k0 = find(diff(fp) ~= 0, 1);                    % muestra del escalon
if isempty(k0), k0 = 20; end
u = fc - mean(fc(1:k0));
y = v - mean(v(1:k0));

% ---- Primer orden por el metodo del 63 % (no necesita toolbox), solo con el primer escalon
fin = find(diff(fp) ~= 0, 2);
if numel(fin) >= 2, k1 = fin(2); else, k1 = numel(t); end
du = mean(u(k1 - 10:k1));                       % escalon efectivo de la consigna
dy = mean(y(k1 - 20:k1));                       % cambio de velocidad en regimen
K  = dy / du;                                   % (mm/s) / Hz
k63 = find(y(k0:k1) >= 0.632 * dy, 1) + k0 - 1;
kc  = find(abs(u(k0:k1)) >= 0.5 * abs(du), 1) + k0 - 1;   % instante en que el variador acepto la consigna
tau = (k63 - kc) * Ts;
fprintf('Primer orden aproximado: K = %.2f (mm/s)/Hz, tau = %.3f s (desde la consigna confirmada)\n', K, tau);

% ---- Con el System Identification Toolbox
if exist('iddata', 'file')
    datos = iddata(y(1:k1), u(1:k1), Ts, 'InputName', 'f', 'OutputName', 'v');
    m1 = procest(datos, 'P1D');                 % K e^(-Td s) / (Tp1 s + 1)
    fprintf('procest P1D: K = %.2f (mm/s)/Hz, Tp1 = %.3f s, Td = %.3f s\n', m1.Kp, m1.Tp1, m1.Td);
    figure('Name', 'Validacion'); compare(datos, m1);
end
