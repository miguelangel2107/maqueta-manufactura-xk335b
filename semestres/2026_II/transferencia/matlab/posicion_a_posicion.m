% posicion_a_posicion.m - El carro como sistema posicion pedida -> posicion real.
% Entrada r: pulsos mandados hasta t (columna "pulsos", 100 = 1 mm). Salida y: cuentas del encoder.
% Modelo P1D: Y/R = K e^(-Td s) / (Tp1 s + 1). Es el mismo carro que el P1DI de velocidad -> posicion,
% visto con la entrada integrada (R = U/s).
% Ademas simula el escalon largo: 100 mm/s de Alimentacion (0) a Seleccion (1075 mm).

carpeta = fullfile(fileparts(mfilename('fullpath')), 'datos', '2026-12-07');
nombres = {'E1', 'E2', 'E3'};
for i = 1:3
    d = readtable(fullfile(carpeta, [nombres{i} '.csv']), 'CommentStyle', '#');
    Ts = d.t_s(2) - d.t_s(1);
    D{i} = iddata(d.y_cuentas, d.pulsos, Ts, 'InputName', 'r', 'InputUnit', 'cuentas', ...
                  'OutputName', 'y', 'OutputUnit', 'cuentas', 'ExperimentName', nombres{i});
end

% Un modelo por ensayo y cada uno contra los tres (validacion cruzada)
fprintf('%-4s %7s %8s %8s | %6s %6s %6s\n', '', 'K', 'Tp1 ms', 'Td ms', 'E1', 'E2', 'E3');
for i = 1:3
    m{i} = procest(D{i}, 'P1D');
    for j = 1:3
        [~, f(j)] = compare(D{j}, m{i});
    end
    fprintf('%-4s %7.4f %8.1f %8.1f | %5.1f%% %5.1f%% %5.1f%%\n', nombres{i}, m{i}.Kp, 1e3 * m{i}.Tp1, 1e3 * m{i}.Td, f);
end

% Con los tres juntos
M = procest(merge(D{1}, D{2}, D{3}), m{1});
for j = 1:3
    [~, f(j)] = compare(D{j}, M);
end
fprintf('%-4s %7.4f %8.1f %8.1f | %5.1f%% %5.1f%% %5.1f%%\n', 'todos', M.Kp, 1e3 * M.Tp1, 1e3 * M.Td, f);
Gp = tf(M)

% Respuesta a un escalon de posicion (cuanto tarda el carro en seguir una orden de posicion)
S = stepinfo(Gp);
fprintf('Escalon de posicion: subida 10-90 %% %.1f ms, asentamiento 2 %% %.1f ms, sobrepaso %.1f %%\n', ...
        1e3 * S.RiseTime, 1e3 * S.SettlingTime, S.Overshoot);

% Escalon largo: 10000 pulsos/s (100 mm/s) durante 10,75 s = 107500 pulsos, despues quieto
Ts = 0.002; t = (0:Ts:11.5)';
r = min(10000 * t, 107500);
y = lsim(Gp, r, t);
v = [0; diff(y)] / Ts;
atraso = r - y;
k = find(t >= 5, 1);
fprintf('Escalon largo: velocidad en regimen %.1f mm/s, atraso en regimen %.2f mm, al final %.2f mm de 1075\n', ...
        v(k) / 100, atraso(k) / 100, y(end) / 100);
k95 = find(v >= 0.95 * v(k), 1);
fprintf('La velocidad llega al 95 %% en %.0f ms\n', 1e3 * t(k95));

figure('Name', 'Escalon largo', 'Position', [100 100 900 700]);
subplot(3, 1, 1); plot(t, r / 100, '--', t, y / 100); grid on;
ylabel('posicion (mm)'); legend('pedida', 'real (modelo)', 'Location', 'southeast');
title('Escalon de velocidad de 100 mm/s, de Alimentacion a Seleccion');
subplot(3, 1, 2); plot(t, [0; diff(r)] / Ts / 100, '--', t, v / 100); grid on; xlim([0 0.5]);
ylabel('velocidad (mm/s)'); legend('pedida', 'real (modelo)', 'Location', 'southeast');
subplot(3, 1, 3); plot(t, atraso / 100); grid on; xlim([0 0.5]);
ylabel('pedida - real (mm)'); xlabel('t (s)');
exportgraphics(gcf, fullfile(carpeta, 'escalon_largo_prediccion.png'), 'Resolution', 110);

figure('Name', 'Escalon de posicion');
step(Gp * 100, 0.25); grid on; title('Respuesta a un escalon de posicion de 1 mm (100 cuentas)');
exportgraphics(gcf, fullfile(carpeta, 'escalon_posicion.png'), 'Resolution', 110);
