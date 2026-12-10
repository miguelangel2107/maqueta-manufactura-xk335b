% simular_carro.m - Arma carro_escalon.slx y simula un escalon de velocidad del carro de Transporte.
% Modelo identificado el 2026-12-07 (ensayos E1, E2 y E4): G(s) = Y/U = 1 / (s (tau s + 1)), tau = 33 ms.
% Entrada u: velocidad pedida [mm/s] (pulsos/s / 100). Salida y: posicion del carro [mm].
% El ensayo en la maqueta es el mismo: ensayo_carro.py ensayo xkhub --seq "0:20,-15000:6000,0:500" --ts 4
%   v       velocidad del escalon [mm/s] (- hacia Alimentacion)
%   t_on    inicio del escalon [s];  dur  duracion [s];  t_fin  tiempo total [s]

v = -150; t_on = 0.020; dur = 6.0; t_fin = 6.52;
K = 1; tau = 0.033;

mdl = 'carro_escalon';
carpeta = fileparts(mfilename('fullpath'));
if bdIsLoaded(mdl), close_system(mdl, 0); end
new_system(mdl);
add_block('simulink/Sources/Step', [mdl '/Arranque'], 'Time', 't_on', 'Before', '0', 'After', 'v', 'Position', [40 40 70 70]);
add_block('simulink/Sources/Step', [mdl '/Parada'], 'Time', 't_on+dur', 'Before', '0', 'After', '-v', 'Position', [40 110 70 140]);
add_block('simulink/Math Operations/Add', [mdl '/Suma'], 'Position', [120 70 150 110]);
add_block('simulink/Continuous/Transfer Fcn', [mdl '/Driver y carro'], 'Numerator', 'K', 'Denominator', '[tau 1]', ...
          'Position', [210 70 300 110]);
add_block('simulink/Continuous/Integrator', [mdl '/Posicion'], 'Position', [350 70 380 110]);
add_block('simulink/Continuous/Integrator', [mdl '/Posicion pedida'], 'Position', [350 160 380 200]);
add_block('simulink/Sinks/To Workspace', [mdl '/u'], 'VariableName', 'u_sim', 'SaveFormat', 'Timeseries', 'Position', [210 10 270 40]);
add_block('simulink/Sinks/To Workspace', [mdl '/y'], 'VariableName', 'y_sim', 'SaveFormat', 'Timeseries', 'Position', [440 60 500 90]);
add_block('simulink/Sinks/To Workspace', [mdl '/r'], 'VariableName', 'r_sim', 'SaveFormat', 'Timeseries', 'Position', [440 165 500 195]);
add_block('simulink/Sinks/To Workspace', [mdl '/vel'], 'VariableName', 'v_sim', 'SaveFormat', 'Timeseries', 'Position', [350 0 410 30]);
add_block('simulink/Sinks/Scope', [mdl '/Scope'], 'NumInputPorts', '2', 'Position', [440 110 470 150]);
add_line(mdl, 'Arranque/1', 'Suma/1');
add_line(mdl, 'Parada/1', 'Suma/2');
add_line(mdl, 'Suma/1', 'Driver y carro/1');
add_line(mdl, 'Suma/1', 'u/1');
add_line(mdl, 'Suma/1', 'Posicion pedida/1');
add_line(mdl, 'Driver y carro/1', 'Posicion/1');
add_line(mdl, 'Driver y carro/1', 'vel/1');
add_line(mdl, 'Posicion/1', 'y/1');
add_line(mdl, 'Posicion/1', 'Scope/1');
add_line(mdl, 'Posicion pedida/1', 'r/1');
add_line(mdl, 'Posicion pedida/1', 'Scope/2');
set_param(mdl, 'StopTime', 't_fin', 'Solver', 'ode45', 'MaxStep', '1e-3');
save_system(mdl, fullfile(carpeta, [mdl '.slx']));

out = sim(mdl);
t = out.y_sim.Time; y = out.y_sim.Data; r = interp1(out.r_sim.Time, out.r_sim.Data, t);
vel = interp1(out.v_sim.Time, out.v_sim.Data, t);
atraso = r - y;
k = find(t >= t_on + dur / 2, 1);
k95 = find(abs(vel) >= 0.95 * abs(v), 1);
fprintf('Simulink: velocidad en regimen %.1f mm/s, atraso en regimen %.2f mm, 95 %% de la velocidad a los %.0f ms\n', ...
        vel(k), atraso(k), 1e3 * (t(k95) - t_on));
fprintf('Simulink: recorrido pedido %.1f mm, final %.2f mm\n', r(end), y(end));
save(fullfile(carpeta, 'datos', '2026-12-07', 'simulink_escalon_150.mat'), 't', 'y', 'r', 'vel', 'v', 't_on', 'dur');
