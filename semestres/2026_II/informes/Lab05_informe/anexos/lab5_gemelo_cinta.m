clear; clc; close all;
try, set(groot, 'defaultFigureTheme', 'light'); catch, end
lab4 = fullfile('..', '..', 'Lab04_Identificacion_Caja_Negra_DDL');
datos = fullfile(lab4, 'Ensayos_Escalon', 'datos_lab_2026-11-07');
img = fullfile('..', 'Informe_Lab05', 'img');
if ~exist(img, 'dir'), mkdir(img); end
load(fullfile(lab4, 'modelo_cinta_lab4.mat'));

fit = @(y, ym) 100*(1 - norm(y - ym)/norm(y - mean(y)));

%% 1. Gemelo digital en Simulink
mdl = 'gemelo_cinta';
if ~exist([mdl '.slx'], 'file')
    new_system(mdl);
    % rama FOPDT
    add_block('simulink/Sources/From Workspace', [mdl '/f_pedida'], 'VariableName', 'u_ts', 'Position', [30 90 110 120]);
    add_block('simulink/Continuous/Transport Delay', [mdl '/Retardo theta'], 'DelayTime', 'th_s', 'Position', [160 90 220 120]);
    add_block('simulink/Continuous/Transfer Fcn', [mdl '/Cinta G(s)'], 'Numerator', '[K]', 'Denominator', '[tau_s 1]', 'Position', [270 85 360 125]);
    add_block('simulink/Sources/Constant', [mdl '/y0'], 'Value', 'y0', 'Position', [270 150 330 175]);
    add_block('simulink/Math Operations/Sum', [mdl '/Suma'], 'Inputs', '++', 'Position', [400 95 420 135]);
    add_block('simulink/Sources/From Workspace', [mdl '/v_medida'], 'VariableName', 'y_ts', 'Position', [380 200 460 230]);
    add_block('simulink/Sinks/Scope', [mdl '/Comparacion'], 'NumInputPorts', '2', 'Position', [520 100 560 220]);
    add_block('simulink/Sinks/To Workspace', [mdl '/v_gemelo'], 'VariableName', 'v_gemelo', 'SaveFormat', 'Timeseries', 'Position', [520 30 590 60]);
    % rama en espacio de estados con el retardo de la red Modbus
    add_block('simulink/Continuous/Transport Delay', [mdl '/Retardo red Modbus'], 'DelayTime', '0.095', 'Position', [40 270 100 300]);
    add_block('simulink/Continuous/State-Space', [mdl '/Espacio de estados'], 'A', 'A', 'B', 'B', 'C', '[0 1 0]', 'D', '0', 'X0', '[0; 0; 0]', 'Position', [160 260 280 310]);
    add_block('simulink/Sinks/To Workspace', [mdl '/v_estados'], 'VariableName', 'v_estados', 'SaveFormat', 'Timeseries', 'Position', [330 270 400 300]);
    add_line(mdl, 'f_pedida/1', 'Retardo theta/1');
    add_line(mdl, 'Retardo theta/1', 'Cinta G(s)/1');
    add_line(mdl, 'Cinta G(s)/1', 'Suma/1');
    add_line(mdl, 'y0/1', 'Suma/2');
    add_line(mdl, 'Suma/1', 'Comparacion/1');
    add_line(mdl, 'Suma/1', 'v_gemelo/1');
    add_line(mdl, 'v_medida/1', 'Comparacion/2');
    add_line(mdl, 'f_pedida/1', 'Retardo red Modbus/1');
    add_line(mdl, 'Retardo red Modbus/1', 'Espacio de estados/1');
    add_line(mdl, 'Espacio de estados/1', 'v_estados/1');
    % mantener el ultimo valor al terminar los datos (550 muestras x 10 ms)
    set_param([mdl '/f_pedida'], 'OutputAfterFinalValue', 'Holding final value');
    set_param([mdl '/v_medida'], 'OutputAfterFinalValue', 'Holding final value');
    set_param(mdl, 'StopTime', '5.49');
    save_system(mdl);
end
open_system(mdl);

ensayos = {'I1', 'V1'};
res = struct();
for i = 1:numel(ensayos)
    T = readtable(fullfile(datos, [ensayos{i} '.csv']), 'CommentStyle', '#');
    tt = T.t_s; uu = T.f_pedida_Hz; yy = movmean(T.velocidad_mm_s, 9);
    % entrada en desviacion; y0 = velocidad de regimen antes del escalon
    k_esc = find(diff(uu) ~= 0, 1);
    y0 = mean(yy(1:k_esc));
    u_ts = timeseries(uu - uu(1), tt); y_ts = timeseries(yy, tt);
    simOut = sim(mdl, 'StopTime', num2str(tt(end)), 'SrcWorkspace', 'current');
    vg = interp1(simOut.v_gemelo.Time, simOut.v_gemelo.Data, tt, 'linear', 'extrap');
    ve = interp1(simOut.v_estados.Time, simOut.v_estados.Data, tt, 'linear', 'extrap') + y0;
    res.([ensayos{i} '_ss']) = fit(yy, ve);
    res.(ensayos{i}) = fit(yy, vg);
    figure; plot(tt, T.velocidad_mm_s, 'Color', [.8 .8 .8]); hold on;
    plot(tt, yy, 'k', tt, vg, 'b', tt, ve, 'm--', 'LineWidth', 1.2); grid on;
    legend('medida cruda', 'medida filtrada', 'gemelo FOPDT', 'gemelo espacio de estados');
    xlabel('Tiempo [s]'); ylabel('Velocidad [mm/s]');
    title(sprintf('Gemelo digital contra el ensayo %s: ajuste %.1f %%', ensayos{i}, res.(ensayos{i})));
    claro(gcf); exportgraphics(gcf, fullfile(img, ['gemelo_' lower(ensayos{i}) '.png']), 'Resolution', 150);
end
vaf = @(f) 100*(1 - (1 - f/100)^2);
fprintf('\n=== GEMELO DIGITAL ===\n');
fprintf('FOPDT:   ajuste NRMSE I1 = %.1f %%  V1 = %.1f %%  |  VAF I1 = %.1f %%  V1 = %.1f %%\n', res.I1, res.V1, vaf(res.I1), vaf(res.V1));
fprintf('Estados: ajuste NRMSE I1 = %.1f %%  V1 = %.1f %%  |  VAF I1 = %.1f %%  V1 = %.1f %%\n', res.I1_ss, res.V1_ss, vaf(res.I1_ss), vaf(res.V1_ss));

%% 2. Discretizacion con ZOH
Ts = 0.05;                          % periodo del PI en el PLC 5 (SMB35 = 50 ms)
fprintf('\nConstante de tiempo tau = %.3f s, retardo theta = %.3f s\n', tau_s, th_s);
wc_max = 1/(2*th_s);
fprintf('Ancho de banda limitado por el retardo: wc <= 1/(2 theta) = %.2f rad/s\n', wc_max);
fprintf('Regla de Astrom (wc*T entre 0,15 y 0,5): T entre %.0f y %.0f ms. Se elige T = %.0f ms\n', 1e3*0.15/wc_max, 1e3*0.5/wc_max, 1e3*Ts);
fprintf('Con T = 50 ms el retardo theta equivale a %.1f muestras\n', th_s/Ts);
G_s = K*exp(-th_s*tf('s'))/(tau_s*tf('s') + 1);
Gz = c2d(G_s, Ts, 'zoh')
figure; step(G_s, 'b', Gz, 'r--', 1.5); grid on;
legend('G(s)', sprintf('G(z), T = %.0f ms', 1e3*Ts));
title('Respuesta al escalon: continuo y discreto');
claro(gcf); exportgraphics(gcf, fullfile(img, 'matlab_step_c2d.png'), 'Resolution', 150);

sysc = ss(A, B, [1 0 0], 0);
sysd = c2d(sysc, Ts, 'zoh');
Ad = sysd.A, Bd = sysd.B
figure; pzmap(sysd); grid on; title(sprintf('Polos y ceros discretos, T = %.0f ms', 1e3*Ts));
claro(gcf); exportgraphics(gcf, fullfile(img, 'matlab_pzmap.png'), 'Resolution', 150);

%% 3. Controlabilidad y observabilidad
Co = ctrb(A, B);
Ob_pos = obsv(A, [1 0 0]);
Ob_vel = obsv(A, [0 1 0]);
fprintf('\n=== PROPIEDADES ESTRUCTURALES ===\n');
fprintf('rank(Co) = %d de %d\n', rank(Co), size(A,1));
fprintf('rank(Ob) midiendo posicion (encoder) = %d\n', rank(Ob_pos));
fprintf('rank(Ob) midiendo solo velocidad     = %d\n', rank(Ob_vel));
Co, Ob_pos

%% Funciones
function claro(f)
try, theme(f, "light"); catch, set(f, "Color", "w"); end
end
