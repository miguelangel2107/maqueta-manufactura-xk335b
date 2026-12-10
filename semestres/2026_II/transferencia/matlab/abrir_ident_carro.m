% abrir_ident_carro.m - Deja los ensayos del carro en el espacio de trabajo como iddata y abre ident.
% E1 (ida y vuelta) y E2 (aleatoria) para identificar, E3 (escalera) para validar. u: pulsos/s, y: cuentas (100 = 1 mm).

carpeta = fullfile(fileparts(mfilename('fullpath')), 'datos', '2026-12-07');
d1 = readtable(fullfile(carpeta, 'E1.csv'), 'CommentStyle', '#');
d2 = readtable(fullfile(carpeta, 'E2.csv'), 'CommentStyle', '#');
Ts = d1.t_s(2) - d1.t_s(1);                       % 0,002 s
E1 = iddata(d1.y_cuentas, d1.u_pulsos_s, Ts, 'InputName', 'u', 'InputUnit', 'pulsos/s', ...
            'OutputName', 'y', 'OutputUnit', 'cuentas', 'ExperimentName', 'E1 ida y vuelta');
E2 = iddata(d2.y_cuentas, d2.u_pulsos_s, Ts, 'InputName', 'u', 'InputUnit', 'pulsos/s', ...
            'OutputName', 'y', 'OutputUnit', 'cuentas', 'ExperimentName', 'E2 aleatoria');
d3 = readtable(fullfile(carpeta, 'E3.csv'), 'CommentStyle', '#');
E3 = iddata(d3.y_cuentas, d3.u_pulsos_s, Ts, 'InputName', 'u', 'InputUnit', 'pulsos/s', ...
            'OutputName', 'y', 'OutputUnit', 'cuentas', 'ExperimentName', 'E3 escalera');
fprintf('E1: %d muestras, E2: %d, E3: %d, Ts = %g s\n', size(E1, 1), size(E2, 1), size(E3, 1), Ts);
if usejava('desktop')
    ident
end
