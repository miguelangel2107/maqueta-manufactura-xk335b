% prueba_identificacion.m - Prueba identificar_cinta contra datos SINTETICOS de parametros conocidos.
%   python python/planta_cinta.py datos_sinteticos     (una vez)
%   matlab -batch "cd matlab; prueba_identificacion"
aqui = fileparts(mfilename('fullpath'));
carpeta = fullfile(aqui, '..', 'datos_sinteticos');
verdad = jsondecode(fileread(fullfile(carpeta, 'verdad.json')));
m = identificar_cinta(carpeta);

limites = struct('G', 0.02, 'tau', 0.15, 'I0', 0.15, 'kI', 0.20);
fallos = 0;
fprintf('\nParametro   verdad     identificado  error\n');
for nombre = {'G', 'v0', 'tau', 'theta', 's_max', 'fa', 'fp', 'I0', 'kI'}
    n = nombre{1};
    e = (m.(n) - verdad.(n));
    rel = e / abs(verdad.(n));
    fprintf('%-10s %8.4f   %8.4f     %+.1f %%', n, verdad.(n), m.(n), 100 * rel);
    if isfield(limites, n) && abs(rel) > limites.(n)
        fprintf('  FALLA'); fallos = fallos + 1;
    end
    fprintf('\n');
end
if abs(m.fa - verdad.fa) > 1 || abs(m.fp - verdad.fp) > 1, fprintf('zona muerta FALLA\n'); fallos = fallos + 1; end
if abs(m.theta - verdad.theta) > 0.02, fprintf('theta FALLA\n'); fallos = fallos + 1; end
if abs(m.v0 - verdad.v0) > 5, fprintf('v0 FALLA\n'); fallos = fallos + 1; end
for k = 1:numel(m.validacion)
    if m.validacion(k).fit < 85 || abs(m.validacion(k).cuentas_pct) > 10
        fprintf('validacion %s FALLA\n', m.validacion(k).id); fallos = fallos + 1;
    end
end
if fallos > 0, error('prueba_identificacion: %d fallos', fallos); end
fprintf('prueba_identificacion: PASA (datos sinteticos)\n');
