% simulink_carro.m - Arma en Simulink la comparacion del carro: lo medido en un ensayo contra los dos modelos.
%   u_sim (pulsos/s del ensayo) -> modelo de ident:  (-0.3313 s + 41.17) / (s^2 + 42.06 s)   (retardo en el cero)
%                               -> modelo P1DI:      0.978 e^(-0.003 s) / (0.029 s^2 + s)
%   y_med (cuentas del encoder) -> Scope, junto con los dos modelos
%   1/s de u_sim -> Display: pulsos que recibieron los modelos (revision)
% Para usar otro ensayo: ensayo = 'E1'; simulink_carro

if ~exist('ensayo', 'var'), ensayo = 'E2'; end
carpeta = fullfile(fileparts(mfilename('fullpath')), 'datos', '2026-12-07');
d = readtable(fullfile(carpeta, [ensayo '.csv']), 'CommentStyle', '#');
Ts = d.t_s(2) - d.t_s(1);
u_sim = [d.t_s d.u_pulsos_s];
y_med = [d.t_s d.y_cuentas];
Tfin = d.t_s(end);

modelo = 'carro_validacion';
archivo = fullfile(fileparts(mfilename('fullpath')), [modelo '.slx']);   % lo rehace este script cada vez
if bdIsLoaded(modelo), close_system(modelo, 0); end
if exist(archivo, 'file'), delete(archivo); end
new_system(modelo);
set_param(modelo, 'SolverType', 'Fixed-step', 'Solver', 'ode4', 'FixedStep', num2str(Ts), ...
          'StopTime', 'Tfin', 'SaveTime', 'on', 'TimeSaveName', 'tout');

b = @(nombre) [modelo '/' nombre];
add_block('simulink/Sources/From Workspace', b('u_sim'), 'VariableName', 'u_sim', 'Interpolate', 'off', ...
          'OutputAfterFinalValue', 'Setting to zero', 'SampleTime', num2str(Ts), 'Position', [40 140 120 170]);
add_block('simulink/Sources/From Workspace', b('y_med'), 'VariableName', 'y_med', 'Interpolate', 'on', ...
          'OutputAfterFinalValue', 'Holding final value', 'SampleTime', num2str(Ts), 'Position', [40 40 120 70]);
add_block('simulink/Continuous/Transfer Fcn', b('Modelo ident'), 'Numerator', '[-0.3313 41.17]', ...
          'Denominator', '[1 42.06 0]', 'Position', [260 130 400 180]);
add_block('simulink/Continuous/Transport Delay', b('Retardo'), 'DelayTime', '0.003', 'Position', [180 220 220 250]);
add_block('simulink/Continuous/Transfer Fcn', b('Modelo P1DI'), 'Numerator', '0.978', ...
          'Denominator', '[0.029 1 0]', 'Position', [260 210 400 260]);
add_block('simulink/Continuous/Integrator', b('Pulsos'), 'Position', [180 300 210 330]);
add_block('simulink/Sinks/Display', b('Pulsos recibidos'), 'Position', [260 300 360 330]);
add_block('simulink/Signal Routing/Mux', b('Mux'), 'Inputs', '3', 'Position', [470 40 475 260]);
add_block('simulink/Sinks/Scope', b('Scope'), 'Position', [530 130 560 170]);
add_block('simulink/Sinks/To Workspace', b('A MATLAB'), 'VariableName', 'curvas', 'SaveFormat', 'Array', ...
          'Position', [530 220 600 250]);

add_line(modelo, 'u_sim/1', 'Modelo ident/1', 'autorouting', 'on');
add_line(modelo, 'u_sim/1', 'Retardo/1', 'autorouting', 'on');
add_line(modelo, 'Retardo/1', 'Modelo P1DI/1', 'autorouting', 'on');
add_line(modelo, 'u_sim/1', 'Pulsos/1', 'autorouting', 'on');
add_line(modelo, 'Pulsos/1', 'Pulsos recibidos/1', 'autorouting', 'on');
add_line(modelo, 'y_med/1', 'Mux/1', 'autorouting', 'on');
add_line(modelo, 'Modelo ident/1', 'Mux/2', 'autorouting', 'on');
add_line(modelo, 'Modelo P1DI/1', 'Mux/3', 'autorouting', 'on');
add_line(modelo, 'Mux/1', 'Scope/1', 'autorouting', 'on');
add_line(modelo, 'Mux/1', 'A MATLAB/1', 'autorouting', 'on');
nombres = {'y_med', 'Modelo ident', 'Modelo P1DI'};
lineas = get_param(b('Mux'), 'LineHandles');
for k = 1:3, set_param(lineas.Inport(k), 'Name', nombres{k}); end

save_system(modelo, archivo);
r = sim(modelo);
t = r.tout;
c = r.curvas;

% Ajuste como compare de MATLAB, sobre las muestras del ensayo
ym = interp1(t, c(:, 1), d.t_s);
fprintf('%s: %d muestras, Ts = %g s, pulsos mandados %g\n', ensayo, height(d), Ts, d.pulsos(end));
for k = 2:3
    z = interp1(t, c(:, k), d.t_s);
    fit = 100 * (1 - norm(ym - z) / norm(ym - mean(ym)));
    fprintf('  %-13s ajuste %5.1f %%, error rms %.2f mm, final %.0f cuentas (medido %d)\n', nombres{k}, fit, ...
            sqrt(mean((ym - z).^2)) / 100, z(end), d.y_cuentas(end));
end

figure('Name', ['Carro: ' ensayo ' contra los modelos']);
plot(t, c(:, 1) / 100, 'LineWidth', 1.5); hold on;
plot(t, c(:, 2) / 100, '--', t, c(:, 3) / 100, ':', 'LineWidth', 1.2); grid on;
xlabel('t (s)'); ylabel('posicion (mm)'); legend(nombres, 'Location', 'best');
title(sprintf('Ensayo %s', ensayo));
if usejava('desktop'), open_system(modelo); end
