% controlabilidad_carro.m - Controlabilidad y observabilidad del modelo del carro (ETN-1034, Lab 5).
% Mismo modelo que espacio_estados_carro.m: x1 = posicion (mm), x2 = velocidad (mm/s), u = velocidad pedida (mm/s).
num = 1; den = [0.030119 1 0];
tau = den(1) / den(2); K = num(end) / den(2);
A = [0 1; 0 -1/tau]; B = [0; K/tau]; C = [1 0]; D = 0;

Co = ctrb(A, B)                            % [B  A*B]
Ob = obsv(A, C)                            % [C; C*A]
fprintf('rango(Co) = %d, det(Co) = %.6g\n', rank(Co), det(Co));
fprintf('rango(Ob) = %d, det(Ob) = %.6g\n', rank(Ob), det(Ob));
fprintf('Estados: %d -> controlable: %d, observable: %d\n', size(A, 1), rank(Co) == size(A, 1), rank(Ob) == size(A, 1));

% La forma que da tf2ss tambien es controlable y observable: G(s) no tiene cancelaciones polo-cero.
[Ac, Bc, Cc] = tf2ss(num, den);
fprintf('tf2ss: rango ctrb = %d, rango obsv = %d\n', rank(ctrb(Ac, Bc)), rank(obsv(Ac, Cc)));
fprintf('Realizacion minima: %d estados (minreal deja %d)\n', size(A, 1), size(minreal(ss(A, B, C, D), [], false).A, 1));
