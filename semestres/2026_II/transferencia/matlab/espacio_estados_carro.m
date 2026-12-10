% espacio_estados_carro.m - El carro de Transporte en espacio de estados, armado en Simulink (ETN-1034, Lab 5).
% Parte de la funcion de transferencia identificada con ident (la del gemelo de ETN-902):
%   G(s) = Y(s)/U(s) = K / (s (tau s + 1)) = 1 / (0.030119 s^2 + s)
%   u: velocidad pedida por el PLC [mm/s] (pulsos/s / 100);  y: posicion del carro [mm] (cuentas / 100)
% Arma carro_espacio_estados.slx con la misma entrada del ensayo escalon y compara:
%   - el gemelo de ETN-902 (bloque Transfer Fcn),
%   - el bloque State-Space con A, B, C, D,
%   - el mismo modelo con integradores (un integrador por estado),
%   - lo medido en la maqueta.
% Estados: x1 = posicion del carro [mm], x2 = velocidad del carro [mm/s].
% Para otro ensayo: ensayo = 'E5'; espacio_estados_carro

if ~exist('ensayo', 'var'), ensayo = 'E4'; end
num = 1; den = [0.030119 1 0];            % G(s) del gemelo (ident)

carpeta = fileparts(mfilename('fullpath'));
salida = fullfile(carpeta, 'datos', '2026-12-07');

% ---------------------------------------------------------------- de G(s) a A, B, C, D
G = tf(num, den);
[Ac, Bc, Cc, Dc] = tf2ss(num, den);       % lo que da MATLAB: forma canonica, estados sin nombre fisico
tau = den(1) / den(2); K = num(end) / den(2);
A = [0 1; 0 -1/tau];                       % x1' = x2           (la posicion cambia con la velocidad)
B = [0; K/tau];                            % x2' = (K u - x2)/tau (la velocidad sigue a la pedida con tau)
C = [1 0];                                 % y = x1             (el encoder mide la posicion)
D = 0;
sis = ss(A, B, C, D, 'StateName', {'posicion', 'velocidad'}, 'InputName', 'u', 'OutputName', 'y');

fprintf('G(s) identificada:\n'); G %#ok<NOPTS>
fprintf('tf2ss (forma canonica de MATLAB):\n'); disp(table(Ac, Bc, Cc', 'VariableNames', {'A', 'B', 'C_transpuesta'})); fprintf('D = %g\n\n', Dc);
fprintf('Con estados fisicos x1 = posicion (mm), x2 = velocidad (mm/s):\n'); A, B, C, D %#ok<NOPTS>
fprintf('Polos de A: %s  (los de G: %s)\n', mat2str(eig(A).', 4), mat2str(pole(G).', 4));
fprintf('Las dos formas dan la misma G(s): diferencia maxima en frecuencia %.2e\n\n', ...
        max(abs(squeeze(freqresp(tf(sis) - G, logspace(-1, 3, 200))))));

% ---------------------------------------------------------------- datos del ensayo escalon
d = readtable(fullfile(salida, [ensayo '.csv']), 'CommentStyle', '#');
Ts = d.t_s(2) - d.t_s(1);
u_sim = [d.t_s d.u_pulsos_s / 100];        % mm/s
y_med = [d.t_s d.y_cuentas / 100];         % mm
Tfin = d.t_s(end);

% ---------------------------------------------------------------- modelo de Simulink
mdl = 'carro_espacio_estados';
archivo = fullfile(carpeta, [mdl '.slx']);  % este script lo rehace cada vez
if bdIsLoaded(mdl), close_system(mdl, 0); end
if exist(archivo, 'file'), delete(archivo); end
new_system(mdl);
set_param(mdl, 'Solver', 'ode4', 'SolverType', 'Fixed-step', 'FixedStep', '1e-3', 'StopTime', 'Tfin');
b = @(n) [mdl '/' n];
v = @(x) mat2str(x, 6);                    % los bloques llevan los numeros, no los nombres de las variables

add_block('simulink/Sources/From Workspace', b('Entrada u'), 'VariableName', 'u_sim', 'Interpolate', 'off', ...
          'OutputAfterFinalValue', 'Holding final value', 'Position', [30 213 120 247]);
add_block('simulink/Sources/From Workspace', b('Medido'), 'VariableName', 'y_med', 'Interpolate', 'on', ...
          'OutputAfterFinalValue', 'Holding final value', 'Position', [30 33 120 67]);

% Gemelo de ETN-902: la funcion de transferencia
add_block('simulink/Continuous/Transfer Fcn', b('Gemelo ETN-902 G(s)'), 'Numerator', v(num), 'Denominator', v(den), ...
          'Position', [250 105 370 145]);
% Bloque State-Space con las matrices
add_block('simulink/Continuous/State-Space', b('Espacio de estados'), 'A', v(A), 'B', v(B), 'C', v(C), 'D', v(D), ...
          'InitialCondition', '[0; 0]', 'Position', [250 205 370 255]);
% Con integradores: x2' = (K u - x2)/tau ; x1' = x2
add_block('simulink/Math Operations/Gain', b('K'), 'Gain', v(K), 'Position', [170 390 220 430]);
add_block('simulink/Math Operations/Sum', b('Suma'), 'Inputs', '|+-', 'IconShape', 'round', 'Position', [265 397 291 423]);
add_block('simulink/Math Operations/Gain', b('Por 1 entre tau'), 'Gain', v(1/tau), 'Position', [322 388 398 432]);
add_block('simulink/Continuous/Integrator', b('x2 velocidad'), 'Position', [440 392 475 428]);
add_block('simulink/Continuous/Integrator', b('x1 posicion'), 'Position', [520 392 555 428]);

add_block('simulink/Signal Routing/Mux', b('Mux'), 'Inputs', '4', 'Position', [600 30 605 430]);
add_block('simulink/Sinks/Scope', b('Posicion'), 'Position', [660 210 700 250]);
add_block('simulink/Sinks/To Workspace', b('A MATLAB'), 'VariableName', 'curvas', 'SaveFormat', 'Array', ...
          'Position', [660 310 730 340]);
add_block('simulink/Sinks/Scope', b('Velocidad x2'), 'Position', [560 480 600 520]);
add_block('simulink/Sinks/To Workspace', b('x2 a MATLAB'), 'VariableName', 'x2_sim', 'SaveFormat', 'Array', ...
          'Position', [660 545 730 575]);

add_line(mdl, 'Entrada u/1', 'Gemelo ETN-902 G(s)/1', 'autorouting', 'on');
add_line(mdl, 'Entrada u/1', 'Espacio de estados/1', 'autorouting', 'on');
add_line(mdl, 'Entrada u/1', 'K/1', 'autorouting', 'on');
add_line(mdl, 'K/1', 'Suma/1');
add_line(mdl, 'Suma/1', 'Por 1 entre tau/1');
add_line(mdl, 'Por 1 entre tau/1', 'x2 velocidad/1');
add_line(mdl, 'x2 velocidad/1', 'x1 posicion/1');
add_line(mdl, 'x2 velocidad/1', 'Suma/2', 'autorouting', 'on');
add_line(mdl, 'x2 velocidad/1', 'Velocidad x2/1', 'autorouting', 'on');
add_line(mdl, 'x2 velocidad/1', 'x2 a MATLAB/1', 'autorouting', 'on');
add_line(mdl, 'Medido/1', 'Mux/1', 'autorouting', 'on');
add_line(mdl, 'Gemelo ETN-902 G(s)/1', 'Mux/2', 'autorouting', 'on');
add_line(mdl, 'Espacio de estados/1', 'Mux/3', 'autorouting', 'on');
add_line(mdl, 'x1 posicion/1', 'Mux/4', 'autorouting', 'on');
add_line(mdl, 'Mux/1', 'Posicion/1', 'autorouting', 'on');
add_line(mdl, 'Mux/1', 'A MATLAB/1', 'autorouting', 'on');
nombres = {'medido', 'G(s) gemelo', 'State-Space', 'integradores'};
lineas = get_param(b('Mux'), 'LineHandles');
for k = 1:4, set_param(lineas.Inport(k), 'Name', nombres{k}); end
set_param(get_param(b('x2 velocidad'), 'LineHandles').Outport, 'Name', 'x2');
set_param(get_param(b('x1 posicion'), 'LineHandles').Outport, 'Name', 'y');
set_param(b('Posicion'), 'NumInputPorts', '1');
for n = {'K', 'Suma', 'Por 1 entre tau', 'x2 velocidad', 'x1 posicion'}, set_param(b(n{1}), 'NamePlacement', 'alternate'); end
matrices = sprintf('A = %s     B = %s\nC = %s     D = %s', v(A), v(B), v(C), v(D));
add_block('built-in/Note', [mdl '/' strrep(matrices, '/', '//')], 'Position', [250 290]);
nota = sprintf(['G(s) = %g / (%g s^2 + s)      K = %g,  tau = %g s\n' ...
                'x1 = posicion (mm),  x2 = velocidad (mm/s)\n' ...
                'x1'' = x2,   x2'' = (K u - x2) / tau = %.4g u - %.4g x2,   y = x1'], ...
               num(end), den(1), K, tau, K/tau, 1/tau);
add_block('built-in/Note', [mdl '/' strrep(nota, '/', '//')], 'Position', [130 480]);
save_system(mdl, archivo);

% ---------------------------------------------------------------- simular y comparar
r = sim(mdl);
t = r.tout; c = r.curvas;
ym = interp1(t, c(:, 1), d.t_s);
fprintf('Ensayo %s: %d muestras, Ts = %g ms, recorrido medido %.2f mm\n', ensayo, height(d), 1e3 * Ts, d.y_cuentas(end) / 100);
for k = 2:4
    z = interp1(t, c(:, k), d.t_s);
    fit = 100 * (1 - norm(ym - z) / norm(ym - mean(ym)));
    fprintf('  %-13s ajuste %6.2f %%, error rms %.2f mm, final %.2f mm\n', nombres{k}, fit, rms(ym - z), z(end));
end
fprintf('  State-Space - G(s): diferencia maxima %.2e mm; integradores - G(s): %.2e mm\n', ...
        max(abs(c(:, 3) - c(:, 2))), max(abs(c(:, 4) - c(:, 2))));

% ---------------------------------------------------------------- capturas
% Con matlab -batch los iconos (1/s, K) salen en blanco; con MATLAB abierto salen bien.
print(['-s' mdl], '-dpng', '-r150', fullfile(salida, 'ss_modelo_simulink.png'));

% Grafica con el aspecto del Scope de Simulink: posicion arriba, velocidad abajo.
x2 = r.x2_sim;
um = interp1(u_sim(:, 1), u_sim(:, 2), t, 'previous', 'extrap');
vm = movmean(gradient(d.y_cuentas / 100, d.t_s), 5);    % velocidad medida: derivada del encoder, suavizada
fondo = [0.08 0.08 0.08]; rejilla = [0.55 0.55 0.55]; letra = [0.88 0.88 0.88];
amarillo = [1 1 0.07]; azul = [0.07 0.62 1]; naranja = [1 0.41 0.16]; verde = [0.39 0.83 0.07]; gris = [0.62 0.62 0.62];
f = figure('Position', [100 100 1200 820], 'Color', [0.13 0.13 0.13], 'Visible', 'off', 'InvertHardcopy', 'off');
tl = tiledlayout(f, 2, 1, 'TileSpacing', 'compact', 'Padding', 'compact');
estilo = @(ax) set(ax, 'Color', fondo, 'XColor', letra, 'YColor', letra, 'GridColor', rejilla, 'GridAlpha', 0.35, ...
                  'MinorGridColor', rejilla, 'FontSize', 13, 'Box', 'on', 'XGrid', 'on', 'YGrid', 'on', 'LineWidth', 0.8);
ax1 = nexttile(tl); hold(ax1, 'on');
plot(ax1, t, c(:, 2), '-', 'Color', azul, 'LineWidth', 4);
plot(ax1, t, c(:, 3), '--', 'Color', naranja, 'LineWidth', 2.2);
plot(ax1, t, c(:, 4), ':', 'Color', verde, 'LineWidth', 2.4);
plot(ax1, d.t_s, d.y_cuentas / 100, '-', 'Color', amarillo, 'LineWidth', 1.4);
estilo(ax1); ylabel(ax1, 'posicion x1 (mm)', 'Color', letra);
lg = legend(ax1, {'G(s), gemelo ETN-902', 'bloque State-Space', 'con integradores', 'medido en la maqueta'}, 'Location', 'best');
set(lg, 'TextColor', letra, 'Color', [0.16 0.16 0.16], 'EdgeColor', rejilla, 'FontSize', 12);
title(ax1, sprintf('Ensayo %s: misma entrada para los tres modelos', ensayo), 'Color', letra, 'FontSize', 15, 'FontWeight', 'normal');
ax2 = nexttile(tl); hold(ax2, 'on');
stairs(ax2, t, um, '-', 'Color', gris, 'LineWidth', 1.4);
plot(ax2, d.t_s, vm, '-', 'Color', amarillo, 'LineWidth', 1.2);
plot(ax2, t, x2, '-', 'Color', verde, 'LineWidth', 2.2);
estilo(ax2); ylabel(ax2, 'velocidad x2 (mm/s)', 'Color', letra); xlabel(ax2, 't (s)', 'Color', letra);
lg = legend(ax2, {'u pedida por el PLC', 'medida (derivada del encoder)', 'x2 del modelo'}, 'Location', 'best');
set(lg, 'TextColor', letra, 'Color', [0.16 0.16 0.16], 'EdgeColor', rejilla, 'FontSize', 12);
linkaxes([ax1 ax2], 'x'); xlim(ax1, [0 t(end)]);
exportgraphics(f, fullfile(salida, sprintf('ss_comparacion_%s.png', ensayo)), 'Resolution', 130, 'BackgroundColor', 'current');
close(f);
fprintf('Guardado: %s, ss_modelo_simulink.png y ss_comparacion_%s.png en datos/2026-12-07\n', [mdl '.slx'], ensayo);
