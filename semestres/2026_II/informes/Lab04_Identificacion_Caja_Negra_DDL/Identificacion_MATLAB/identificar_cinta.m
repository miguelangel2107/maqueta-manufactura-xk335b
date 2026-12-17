function modelo = identificar_cinta(carpeta, varargin)
%IDENTIFICAR_CINTA Modelo de caja gris de la cinta de Seleccion a partir de los CSV del laboratorio.
%   modelo = identificar_cinta('datos_lab/2026-11-07')
%
%   Modelo (v: banda en mm/s; f: salida del variador en Hz; d: carga como caida de velocidad en mm/s):
%     tau dv/dt = sat(G f(t - theta) - v, +-s_max) - v0 - d    s = G f - v (deslizamiento, proporcional al par)
%     I^2 = I0^2 + (kI s)^2
%     zona muerta: parada no arranca bajo fa; en marcha se detiene bajo fp
%     la rampa del variador viene de la cabecera del CSV
%
%   Ajuste con I1..I6, A1, A2 y Z1, Z2. Validacion con V1, V2 y R1, que no entran al ajuste.
%   Guarda modelo_cinta.json y las figuras en <carpeta>/resultados.

    args = struct('graficas', true);
    for k = 1:2:numel(varargin), args.(varargin{k}) = varargin{k + 1}; end

    ensayos = leer_ensayos(carpeta);
    assert(~isempty(ensayos), 'No hay CSV en %s', carpeta);
    grupos = {ensayos.grupo};
    sintetico = any([ensayos.sintetico]);
    etiqueta = '';
    if sintetico, etiqueta = ' [DATOS SINTETICOS]'; end
    fprintf('%d ensayos en %s%s\n', numel(ensayos), carpeta, etiqueta);
    salida = fullfile(carpeta, 'resultados');
    if ~exist(salida, 'dir'), mkdir(salida); end

    % ---- 1. Zona muerta (rampas lentas Z1 y Z2)
    fa = frecuencia_arranque(ensayos);

    % ---- 2. Curva estatica v = G f - v0
    [foS, vS, IS] = puntos_estaticos(ensayos, fa + 2);
    c = polyfit(foS, vS, 1);
    G = c(1); v0 = -c(2);
    fp = frecuencia_parada(ensayos, G, v0);
    fprintf('Zona muerta: arranca en fa = %.1f Hz, se detiene en fp = %.1f Hz\n', fa, fp);
    fprintf('Estatica: G = %.2f (mm/s)/Hz, v0 = %.1f mm/s (%d puntos), error %.1f mm/s\n', G, v0, numel(foS), rms(polyval(c, foS) - vS));

    % ---- 3. Dinamica: G, v0, tau, theta con todos los ensayos de ajuste
    if sintetico
        ajuste = ensayos(ismember(grupos, {'identificacion', 'arranque', 'zona_muerta'}));
    else
        % Datos reales: bajo unos 19 Hz la curva no es la recta del modelo; las rampas lentas quedan fuera del ajuste
        ajuste = ensayos(ismember(grupos, {'identificacion', 'arranque'}));
    end
    if isempty(ajuste), ajuste = ensayos(~strcmp(grupos, 'validacion') & ~strcmp(grupos, 'perturbacion')); end
    x0 = [G, v0, 0.1, 0.02, 150];
    lb = [0.3 * G, v0 - 0.3 * abs(G) * 10 - 20, 0.003, -0.03, 5];
    ub = [3 * G, v0 + 0.3 * abs(G) * 10 + 20, 3, 0.3, 3000];
    if ~sintetico
        % Datos reales: G y v0 quedan los de la curva estatica (muchas mesetas); el ajuste solo busca tau, theta y
        % s_max. theta puede salir negativo: f_salida se lee con 25 a 50 ms de atraso respecto de la real.
        lb([1 2]) = [G v0]; ub([1 2]) = [G v0]; lb(4) = -0.1;
    end
    fres = @(x) residuo(x, ajuste, fa, fp);
    if exist('lsqnonlin', 'file')
        ops = optimoptions('lsqnonlin', 'Display', 'off', 'MaxIterations', 40, 'FiniteDifferenceStepSize', 1e-2);
        [x, ~, ~, ~, ~, ~, J] = lsqnonlin(fres, x0, lb, ub, ops);
        r = fres(x);
        cov = full(pinv(full(J' * J))) * (r' * r) / max(1, numel(r) - 5);
        ic = 1.96 * sqrt(diag(cov))';
    else
        x = fminsearch(@(z) sum(fres(z).^2), x0);
        ic = nan(1, 5);
    end
    G = x(1); v0 = x(2); tau = x(3); theta = x(4); s_max = x(5);
    fprintf('Dinamica: G = %.2f +-%.2f, v0 = %.1f +-%.1f, tau = %.3f +-%.3f s, theta = %.3f +-%.3f s, s_max = %.0f +-%.0f mm/s\n', G, ic(1), v0, ic(2), tau, ic(3), theta, ic(4), s_max, ic(5));

    % ---- 4. Subida y bajada
    [tauS, tauB] = tau_asimetrico(x, ensayos(strcmp(grupos, 'identificacion')), fa, fp);
    fprintf('tau de subida %.3f s, de bajada %.3f s\n', tauS, tauB);

    % ---- 5. Corriente: I^2 = I0^2 + (kI s)^2
    [I0, kI, errI] = ajustar_corriente(ensayos, G, tau, v0);
    fprintf('Corriente: I0 = %.3f A, kI = %.5f A/(mm/s), error %.3f A\n', I0, kI, errI);

    % ---- 6. Latencia del pedido a la consigna confirmada
    lat = latencia_consigna(ensayos);
    fprintf('Latencia pedido -> consigna confirmada: %.0f ms (mediana)\n', lat * 1000);

    % ---- 7. Validacion
    validacion = ensayos(ismember({ensayos.id}, {'V1', 'V2', 'R1'}));
    filasV = struct('id', {}, 'fit', {}, 'rmse', {}, 'cuentas_pct', {});
    for e = validacion
        vs = simular_modelo(x, e, fa, fp);
        ini = 3;
        err = vs(ini:end) - e.v(ini:end);
        ajusteV = 100 * (1 - norm(err) / norm(e.v(ini:end) - mean(e.v(ini:end))));
        ctas = 100 * (sum(vs(ini:end)) - sum(e.v(ini:end))) / max(sum(e.v(ini:end)), 1);
        filasV(end + 1) = struct('id', e.id, 'fit', ajusteV, 'rmse', sqrt(mean(err.^2)), 'cuentas_pct', ctas); %#ok<AGROW>
        fprintf('Validacion %s: ajuste %.1f %%, RMSE %.1f mm/s, cuentas acumuladas %+.2f %%\n', e.id, ajusteV, sqrt(mean(err.^2)), ctas);
    end
    if ~isempty(filasV) && min([filasV.fit]) < 70
        warning('Validacion debil (< 70 %%): revisar si hace falta un modelo de mayor orden.');
    end

    % ---- 8. Perturbacion estimada en los ensayos P
    pert = estimar_perturbaciones(ensayos, G, v0, tau, theta);
    for p = pert
        fprintf('Perturbacion %s: caida %.1f mm/s, carga d maxima %.1f mm/s, corriente %.2f -> %.2f A\n', p.id, p.caida, p.dmax, p.I_ini, p.I_max);
    end

    % ---- 9. Modelos de transferencia de referencia (System Identification Toolbox)
    if exist('procest', 'file') && license('test', 'Identification_Toolbox')
        aviso = warning('off', 'all');
        for e = ensayos(strcmp(grupos, 'identificacion'))
            try
                n0 = e.cab.n_pre; n1 = n0 + max(e.cab.n_esc, 200);
                n1 = min(n1, numel(e.t));
                u = e.fc(1:n1) - mean(e.fc(1:n0));
                y = e.v(1:n1) - mean(e.v(1:n0));
                dat = iddata(y(:), u(:), e.ts);
                m1 = procest(dat, 'P1D');
                m2 = procest(dat, 'P2D');
                fprintf('%s procest: P1D K=%.2f Tp1=%.3f Td=%.3f (ajuste %.1f %%) | P2D ajuste %.1f %%\n', e.id, m1.Kp, m1.Tp1, m1.Td, m1.Report.Fit.FitPercent, m2.Report.Fit.FitPercent);
            catch err
                fprintf('%s procest: %s\n', e.id, err.message);
            end
        end
        warning(aviso);
    end

    % ---- 10. Resultado
    modelo = struct('G', G, 'v0', v0, 'tau', tau, 'theta', theta, 's_max', s_max, 'fa', fa, 'fp', fp, 'I0', I0, 'kI', kI, ...
        'tau_subida', tauS, 'tau_bajada', tauB, 'lat_consigna', lat, 'ic95', ic, 'sintetico', sintetico, ...
        'validacion', filasV, 'perturbaciones', pert, 'fecha', char(datetime('now', 'Format', 'yyyy-MM-dd HH:mm')));
    fid = fopen(fullfile(salida, 'modelo_cinta.json'), 'w');
    fprintf(fid, '%s', jsonencode(modelo, 'PrettyPrint', true));
    fclose(fid);
    save(fullfile(salida, 'modelo_cinta.mat'), 'modelo');
    fprintf('Modelo guardado en %s\n', fullfile(salida, 'modelo_cinta.json'));

    if args.graficas
        graficar(ensayos, x, fa, fp, foS, vS, IS, I0, kI, salida, etiqueta, pert);
    end
end

function ensayos = leer_ensayos(carpeta)
    aqui = fileparts(mfilename('fullpath'));
    plan = readtable(fullfile(aqui, '..', 'plan_ensayos.csv'), 'TextType', 'string');
    arch = dir(fullfile(carpeta, '*.csv'));
    ensayos = struct('id', {}, 'grupo', {}, 'cab', {}, 'sintetico', {}, 'ts', {}, 't', {}, 'fp', {}, 'fc', {}, 'fo', {}, 'I', {}, 'c', {}, 'v', {}, 'archivo', {}, 'usar_fo', {});
    for k = 1:numel(arch)
        ruta = fullfile(arch(k).folder, arch(k).name);
        txt = fileread(ruta);
        cab = struct();
        tok = regexp(txt, '(\w+)=([-\d.]+)', 'tokens');
        for j = 1:numel(tok), cab.(tok{j}{1}) = str2double(tok{j}{2}); end
        if ~isfield(cab, 'Ts_ms'), continue; end
        lin = splitlines(string(txt));
        lin = lin(strlength(lin) > 0 & ~startsWith(lin, "#") & ~startsWith(lin, "k,"));
        d = str2double(split(lin, ","));
        d = d(all(~isnan(d(:, 1:7)), 2), :);
        if isempty(d), continue; end
        [~, nombre] = fileparts(arch(k).name);
        fila = find(arrayfun(@(p) startsWith(upper(string(nombre)), p), plan.id), 1);
        if isempty(fila)
            ts = plan.ts_ms; n = @(s) round(s * 1000 ./ ts);
            nEsc = n(plan.esc_s) .* (plan.tipo == "vuelta");
            fila = find(ts == cab.Ts_ms & plan.f0 == cab.f0_Hz & plan.f1 == cab.f1_Hz & n(plan.pre_s) == cab.n_pre ...
                & nEsc == cab.n_esc & plan.acel_s == cab.rampa_acel_s & plan.decel_s == cab.rampa_decel_s, 1);
        end
        if isempty(fila), id = nombre; grupo = 'otro'; else, id = char(plan.id(fila)); grupo = char(plan.grupo(fila)); end
        if max(d(:, 4)) > 5 && max(d(:, 5)) / max(d(:, 4)) < 0.14 && max(d(:, 5)) / max(d(:, 4)) > 0.06
            d(:, 5) = 10 * d(:, 5);     % 0x1001 en 0,1 Hz (confirmado en el panel el 2026-11-07)
            fprintf('%s: f_salida x10\n', nombre);
        end
        sg = sign(sum(d(:, 7)));
        if sg == 0, sg = 1; end
        e = struct('id', id, 'grupo', grupo, 'cab', cab, 'sintetico', contains(txt, 'SINTETICO') || contains(txt, 'simulada'), ...
            'ts', cab.Ts_ms / 1000, 't', d(:, 2), 'fp', d(:, 3), 'fc', d(:, 4), 'fo', d(:, 5), 'I', d(:, 6), ...
            'c', d(:, 7) * sg, 'v', d(:, 7) * sg / (cab.Ts_ms / 1000) / cab.cuentas_por_mm, 'archivo', arch(k).name, ...
            'usar_fo', ~(contains(txt, 'SINTETICO') || contains(txt, 'simulada')));
        ensayos(end + 1) = e; %#ok<AGROW>
    end
end

function fa = frecuencia_arranque(ensayos)
    fa = 15;
    z1 = ensayos(strcmp({ensayos.id}, 'Z1'));
    if isempty(z1), warning('Sin Z1: se usa fa = 15 Hz.'); return; end
    k = find(movmean(z1(1).v, 5) > 8, 1);
    if ~isempty(k), fa = z1(1).fo(max(1, k - 2)); end
end

function fp = frecuencia_parada(ensayos, G, v0)
%FRECUENCIA_PARADA En la rampa lenta de bajada: donde la velocidad se separa de la recta estatica.
    fp = 12;
    z2 = ensayos(strcmp({ensayos.id}, 'Z2'));
    if isempty(z2), warning('Sin Z2: se usa fp = 12 Hz.'); return; end
    e = z2(1);
    vf = movmean(e.v, 5);
    if e.sintetico
        sep = vf - max(0, G * e.fo - v0);
        k = find(abs(sep) > 12 & e.fo < e.cab.f0_Hz - 2, 1);
    else
        k = find(vf > 8, 1, 'last');    % real: la curva se separa de la recta mucho antes de parar
    end
    if ~isempty(k), fp = e.fo(k); end
end

function [foS, vS, IS] = puntos_estaticos(ensayos, fmin)
    foS = []; vS = []; IS = [];
    for e = ensayos
        n = numel(e.t); ts = e.ts;
        ventanas = [];
        nP = e.cab.n_pre; nE = e.cab.n_esc;
        switch e.grupo
            case 'zona_muerta'
                % Rampa lenta: bloques de 1 s
                m = round(1 / ts);
                for k = 1:m:(n - m), ventanas = [ventanas; k, k + m - 1]; end %#ok<AGROW>
            case 'perturbacion'
                ventanas = [max(1, round(0.5 / ts)), round(2.5 / ts)];
            otherwise
                if nP > 30, ventanas = [ventanas; max(1, nP - round(0.5 / ts)), nP]; end
                if nE > 0
                    ventanas = [ventanas; nP + nE - round(0.5 / ts), nP + nE; n - round(0.5 / ts), n];
                else
                    ventanas = [ventanas; n - round(0.5 / ts), n];
                end
        end
        for w = ventanas'
            i = w(1):w(2);
            f = mean(e.fo(i)); v = mean(e.v(i));
            if f > fmin && v > 8 && std(e.fo(i)) < 2.2
                foS(end + 1) = f; vS(end + 1) = v; IS(end + 1) = mean(e.I(i)); %#ok<AGROW>
            end
        end
    end
end

function r = residuo(x, ensayos, fa, fp)
    r = [];
    for e = ensayos
        vs = simular_modelo(x, e, fa, fp);
        r = [r; (vs(3:end) - e.v(3:end)) * sqrt(e.ts / 0.01)]; %#ok<AGROW>
    end
end

function vs = simular_modelo(x, e, fa, fp, tauB)
%SIMULAR_MODELO Velocidad media en cada intervalo de muestreo, como la mide el encoder.
    if nargin < 5, tauB = x(3); end
    G = x(1); v0 = x(2); tau = x(3); theta = x(4); s_max = x(5);
    dt = min(0.001, e.ts / 5);
    m = round(e.ts / dt);
    n = numel(e.t);
    fcFino = repelem(e.fc(:), m);
    N = numel(fcFino);
    subeP = 50 * dt / e.cab.rampa_acel_s;
    bajaP = 50 * dt / e.cab.rampa_decel_s;
    fv = zeros(N, 1);
    f = e.fc(1);
    for j = 1:N
        d = fcFino(j) - f;
        if abs(fcFino(j)) > abs(f), p = subeP; else, p = bajaP; end
        f = f + max(-p, min(p, d));
        fv(j) = f;
    end
    if e.usar_fo
        % Datos reales: el variador no sigue la rampa pedida de 0,1 s. Se usa f_salida medida, interpolada
        % entre sus instantes de refresco (cuando cambia el valor leido).
        ic = [1; find(diff(e.fo) ~= 0) + 1];
        tfino = e.t(1) - e.ts + (1:N)' * dt;
        fv = interp1(e.t(ic), e.fo(ic), tfino, 'linear', NaN);
        fv = fillmissing(fv, 'nearest');
    end
    % Retardo fraccionario: permite que el ajuste vea theta de forma continua
    pos = (1:N)' - theta / dt;
    pos = max(1, min(N, pos));
    i0 = floor(pos); a = pos - i0; i1 = min(N, i0 + 1);
    fv = (1 - a) .* fv(i0) + a .* fv(i1);
    v = mean(e.v(1:min(3, n)));
    if e.cab.f0_Hz < fa, v = 0; end
    vsum = zeros(n, 1);
    for j = 1:N
        fd = fv(j);
        parada = v <= 1e-6;
        if (parada && abs(fd) < fa) || (~parada && abs(fd) < fp)
            s = 0;
        else
            s = max(-s_max, min(s_max, G * fd - v));
        end
        par = s - v0;
        if parada && par <= 0
            v = 0;
        else
            if par > 0, t = tau; else, t = tauB; end
            v = max(0, v + dt / t * par);
        end
        k = ceil(j / m);
        vsum(k) = vsum(k) + v;
    end
    vs = vsum / m;
end

function [tS, tB] = tau_asimetrico(x, ensayos, fa, fp)
    if isempty(ensayos), tS = x(3); tB = x(3); return; end
    f = @(z) resid_asim(x, z, ensayos, fa, fp);
    z = fminsearch(@(z) sum(f(abs(z)).^2), [x(3), x(3)], optimset('Display', 'off', 'MaxIter', 40, 'TolX', 1e-3));
    tS = abs(z(1)); tB = abs(z(2));
end

function r = resid_asim(x, z, ensayos, fa, fp)
    r = [];
    xx = x; xx(3) = z(1);
    for e = ensayos
        vs = simular_modelo(xx, e, fa, fp, z(2));
        r = [r; vs(3:end) - e.v(3:end)]; %#ok<AGROW>
    end
end

function [I0, kI, err] = ajustar_corriente(ensayos, G, tau, v0) %#ok<INUSD>
%AJUSTAR_CORRIENTE Solo con muestras casi en regimen: en los transitorios el filtro de v falsea s.
    s = []; I = [];
    for e = ensayos
        if ~ismember(e.grupo, {'identificacion', 'perturbacion', 'validacion', 'repetibilidad'}), continue; end
        w = round(0.1 / e.ts) + 1;
        vf = movmean(e.v, w);
        dv = [0; diff(vf)] / e.ts;
        sk = G * e.fo - vf;
        fijo = movmax(e.fo, 2 * w) - movmin(e.fo, 2 * w) < 0.2;
        ok = fijo & e.fo > 16 & vf > 15 & abs(dv) < 150 & sk > 0;
        s = [s; sk(ok)]; I = [I; e.I(ok)]; %#ok<AGROW>
    end
    if numel(I) < 10, I0 = NaN; kI = NaN; err = NaN; return; end
    X = [ones(numel(s), 1), s.^2];
    b = X \ I.^2;
    I0 = sqrt(max(b(1), 0));
    kI = sqrt(max(b(2), 0));
    err = sqrt(mean((sqrt(max(X * b, 0)) - I).^2));
    if max(s) - min(s) < 15
        warning('La corriente casi no vario con la carga: kI queda mal determinado. Faltan ensayos P.');
    end
end

function lat = latencia_consigna(ensayos)
    l = [];
    for e = ensayos
        kP = find(diff(e.fp) ~= 0, 1) + 1;
        if isempty(kP), continue; end
        kC = find(abs(e.fc(kP:end) - e.fp(kP)) < 0.02, 1) - 1;
        if ~isempty(kC), l(end + 1) = kC * e.ts; end %#ok<AGROW>
    end
    if isempty(l), lat = NaN; else, lat = median(l); end
end

function pert = estimar_perturbaciones(ensayos, G, v0, tau, theta) %#ok<INUSD>
    pert = struct('id', {}, 'caida', {}, 'dmax', {}, 'I_ini', {}, 'I_max', {});
    for e = ensayos(strcmp({ensayos.grupo}, 'perturbacion'))
        vf = movmean(e.v, round(0.1 / e.ts));
        dv = [0; diff(vf)] / e.ts;
        d = G * e.fo - v0 - vf - tau * dv;
        ini = round(2 / e.ts);
        pert(end + 1) = struct('id', e.id, 'caida', mean(vf(1:ini)) - min(vf(ini:end)), 'dmax', max(movmean(d, round(0.3 / e.ts))), ...
            'I_ini', mean(e.I(1:ini)), 'I_max', max(movmean(e.I, 5))); %#ok<AGROW>
    end
end

function graficar(ensayos, x, fa, fp, foS, vS, ~, I0, kI, salida, etiqueta, pert)
    vis = 'on';
    if ~usejava('desktop'), vis = 'off'; end
    f1 = figure('Visible', vis, 'Position', [50 50 1100 720], 'Name', 'Ajuste y validacion');
    ids = {'I1', 'I3', 'A1', 'V1', 'V2', 'Z1'};
    for k = 1:numel(ids)
        e = ensayos(strcmp({ensayos.id}, ids{k}));
        subplot(3, 2, k);
        if isempty(e), title([ids{k} ' (falta)']); continue; end
        vs = simular_modelo(x, e, fa, fp);
        plot(e.t, e.v, 'Color', [0.65 0.65 0.65]); hold on;
        plot(e.t, movmean(e.v, 5), 'k'); plot(e.t, vs, 'r', 'LineWidth', 1.2); grid on;
        ylabel('v (mm/s)'); xlabel('t (s)');
        title([ids{k} ' (' e.grupo ')' etiqueta]);
        if k == 1, legend('medida', 'media 5', 'modelo', 'Location', 'best'); end
    end
    exportgraphics(f1, fullfile(salida, 'ajuste_validacion.png'), 'Resolution', 110);

    f2 = figure('Visible', vis, 'Position', [80 80 1100 420], 'Name', 'Estatica y corriente');
    subplot(1, 2, 1);
    plot(foS, vS, 'o'); hold on; fg = linspace(min(foS), max(foS), 10);
    plot(fg, x(1) * fg - x(2), 'r'); grid on; xlabel('f salida (Hz)'); ylabel('v (mm/s)');
    title(['Curva estatica' etiqueta]);
    subplot(1, 2, 2);
    hold on; grid on;
    for e = ensayos(strcmp({ensayos.grupo}, 'perturbacion'))
        vf = movmean(e.v, 7);
        plot(x(1) * e.fo - vf, e.I, '.', 'DisplayName', e.id);
    end
    if ~isnan(I0)
        sg = linspace(0, 90, 60);
        plot(sg, hypot(I0, kI * sg), 'k', 'LineWidth', 1.3, 'DisplayName', 'modelo');
    end
    xlabel('s = G f - v (mm/s)'); ylabel('I (A)'); title(['Corriente contra deslizamiento' etiqueta]); legend('Location', 'best');
    exportgraphics(f2, fullfile(salida, 'estatica_corriente.png'), 'Resolution', 110);
    if ~isempty(pert) && strcmp(vis, 'off'), close all; end
end
