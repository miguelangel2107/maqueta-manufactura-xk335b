% comparar_simulink_maqueta.m - El escalon de velocidad del ensayo E5 en Simulink (carro_escalon.slx) y en la maqueta.
% Simulink usa la velocidad que el PLC mando de verdad: el PTO redondea el periodo a microsegundos enteros
% (15000 pulsos/s -> 67 us -> 14925 pulsos/s).

carpeta = fileparts(mfilename('fullpath'));
d = readtable(fullfile(carpeta, 'datos', '2026-12-07', 'E5.csv'), 'CommentStyle', '#');
tm = d.t_s; ym = d.y_mm; rm = d.pulsos / 100;
um = d.u_pulsos_s / 100;
on = find(um ~= 0);
v = mean(um(on)); t_on = tm(on(1)); dur = tm(on(end)) - tm(on(1)) + (tm(2) - tm(1));
t_on = 0.020; dur = rm(end) / v;                  % el tren exacto: empieza en 20 ms y dura pulsos / velocidad
K = 1; tau = 0.033; t_fin = tm(end);

load_system(fullfile(carpeta, 'carro_escalon.slx'));
out = sim('carro_escalon');
ts = out.y_sim.Time;
ys = interp1(ts, out.y_sim.Data, tm);
rs = interp1(out.r_sim.Time, out.r_sim.Data, tm);
vs = interp1(out.v_sim.Time, out.v_sim.Data, tm);
Ts = tm(2) - tm(1);
vm = [0; (ym(3:end) - ym(1:end-2)) / (2 * Ts); 0];
vm_f = movmean(vm, 7);                               % 28 ms, para ver la forma sin el ruido de una cuenta

k1 = find(tm >= 1, 1); k5 = find(tm >= 5, 1);
fprintf('Velocidad pedida por el PLC: %.2f mm/s, recorrido pedido %.2f mm\n', v, rm(end));
fprintf('%-28s %12s %12s\n', '', 'Simulink', 'Maqueta');
fprintf('%-28s %12.2f %12.2f\n', 'Velocidad media 1-5 s (mm/s)', (ys(k5) - ys(k1)) / (tm(k5) - tm(k1)), (ym(k5) - ym(k1)) / (tm(k5) - tm(k1)));
fprintf('%-28s %12.2f %12.2f\n', 'Atraso medio 1-5 s (mm)', mean(rs(k1:k5) - ys(k1:k5)), mean(rm(k1:k5) - ym(k1:k5)));
fprintf('%-28s %12.2f %12.2f\n', 'Posicion final (mm)', ys(end), ym(end));
k95s = find(abs(vs) >= 0.95 * abs(v), 1); k95m = find(abs(vm_f) >= 0.95 * abs(v), 1);
fprintf('%-28s %12.0f %12.0f\n', '95 % de la velocidad (ms)', 1e3 * (tm(k95s) - t_on), 1e3 * (tm(k95m) - t_on));
e = ym - ys;
fit = 100 * (1 - norm(e) / norm(ym - mean(ym)));
fprintf('Simulink contra la maqueta: ajuste %.2f %%, error rms %.2f mm, maximo %.2f mm\n', fit, rms(e), max(abs(e)));

figure('Position', [100 100 950 800]);
subplot(3, 1, 1); plot(tm, rm, 'k--', tm, ym, tm, ys, ':', 'LineWidth', 1.2); grid on;
ylabel('posicion (mm)'); legend('pedida', 'maqueta', 'Simulink', 'Location', 'northeast');
title(sprintf('Escalon de %.1f mm/s: Simulink contra la maqueta (ajuste %.1f %%, error rms %.2f mm)', v, fit, rms(e)));
subplot(3, 2, 3); plot(tm, um, 'k--', tm, vm_f, tm, vs, 'LineWidth', 1.2); grid on; xlim([0 0.4]);
ylabel('velocidad (mm/s)'); title('Arranque'); legend('pedida', 'maqueta', 'Simulink', 'Location', 'northeast');
subplot(3, 2, 4); plot(tm, um, 'k--', tm, vm_f, tm, vs, 'LineWidth', 1.2); grid on; xlim(t_on + dur + [-0.1 0.3]);
title('Parada');
subplot(3, 1, 3); plot(tm, rm - ym, tm, rs - ys, 'LineWidth', 1.2); grid on;
ylabel('pedida - real (mm)'); xlabel('t (s)'); legend('maqueta', 'Simulink', 'Location', 'southeast');
exportgraphics(gcf, fullfile(carpeta, 'datos', '2026-12-07', 'E5_simulink_maqueta.png'), 'Resolution', 110);
