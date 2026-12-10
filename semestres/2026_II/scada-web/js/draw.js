/* =============================================================================
   SCADA XK-335B - Dibujos SVG que no salen del modelo: indicador del variador y Brazo.
   La planta y las unidades estan en planta2d.js. Cada vista devuelve { el, update(m) }.
   Los colores usan las variables CSS del tema.
   ============================================================================= */
'use strict';

(function (XK) {
  const { s, attr, txt, bit } = XK;

  // -------------------------------------------------------------- utilidades
  function show(el, on) { attr(el, 'visibility', on ? 'visible' : 'hidden'); }
  function move(el, x, y) { const v = 'translate(' + (x || 0) + 'px,' + (y || 0) + 'px)'; if (el.style.transform !== v) el.style.transform = v; }
  function text(x, y, value, cls, anchor) { return s('text', { x, y, class: cls || 'sv-m', 'text-anchor': anchor || 'start', text: value }); }
  function svg(w, hgt, cls) { return s('svg', { viewBox: '0 0 ' + w + ' ' + hgt, class: 'canvas ' + (cls || ''), role: 'img' }); }
  function kindClass(kind) { return { ok: 'sv-ok', run: 'sv-run', warn: 'sv-warn', bad: 'sv-bad', idle: 'sv-idle' }[kind] || 'sv-idle'; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // ============================================================== VARIADOR (indicador)
  function gaugeView() {
    const root = svg(260, 160);
    const cx = 130, cy = 132, r = 100;
    const arc = (a0, a1) => {
      const p = a => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))];
      const [x0, y0] = p(a0), [x1, y1] = p(a1);
      return `M${x0} ${y0} A${r} ${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`;
    };
    root.appendChild(s('path', { d: arc(0, 1), fill: 'none', 'stroke-linecap': 'round', style: { stroke: 'var(--surface-3)', strokeWidth: '16px' } }));
    const val = s('path', { d: arc(0, 0.001), fill: 'none', 'stroke-linecap': 'round', style: { stroke: 'var(--accent)', strokeWidth: '16px' } });
    root.appendChild(val);
    for (let hz = 0; hz <= 50; hz += 10) {
      const a = hz / 50, x = cx + (r - 26) * Math.cos(Math.PI * (1 - a)), y = cy - (r - 26) * Math.sin(Math.PI * (1 - a));
      root.appendChild(text(x, y + 4, String(hz), 'sv-s', 'middle'));
    }
    const vT = text(cx, cy - 18, '0,0', 'sv-tl', 'middle');
    vT.style.fontSize = '30px';
    root.append(vT, text(cx, cy + 4, 'Hz de salida', 'sv-s', 'middle'));
    return {
      el: root,
      update(hz) {
        const a = clamp(hz / 50, 0.001, 1);
        attr(val, 'd', arc(0, a));
        txt(vT, XK.fmt(hz, 1));
      }
    };
  }

  // ============================================================== BRAZO
  function robotView() {
    const root = svg(480, 270);
    root.appendChild(s('rect', { x: 1, y: 1, width: 478, height: 268, rx: 16, class: 'sv-floor' }));
    root.appendChild(s('rect', { x: 20, y: 186, width: 130, height: 26, rx: 8, class: 'sv-belt' }));
    root.appendChild(text(85, 232, 'Fin de cinta', 'sv-s', 'middle'));
    root.appendChild(s('rect', { x: 340, y: 200, width: 120, height: 12, rx: 3, class: 'sv-steel-l' }));
    root.appendChild(s('rect', { x: 350, y: 212, width: 8, height: 30, class: 'sv-steel-l' }));
    root.appendChild(s('rect', { x: 442, y: 212, width: 8, height: 30, class: 'sv-steel-l' }));
    root.appendChild(text(400, 258, 'Mesa exterior', 'sv-s', 'middle'));
    root.appendChild(s('rect', { x: 212, y: 216, width: 56, height: 30, rx: 6, class: 'sv-steel' }));
    root.appendChild(s('rect', { x: 232, y: 130, width: 16, height: 88, rx: 3, class: 'sv-steel-l' }));
    const arm = s('path', { d: '', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', style: { stroke: 'var(--steel)', strokeWidth: '9px' } });
    root.appendChild(arm);
    const grip = s('g', { class: 'sv-move' });
    const piece = s('circle', { cx: 0, cy: 14, r: 11, class: 'sv-unknown' });
    const jl = s('rect', { x: -14, y: 0, width: 6, height: 18, rx: 2, class: 'sv-steel' });
    const jr = s('rect', { x: 8, y: 0, width: 6, height: 18, rx: 2, class: 'sv-steel' });
    grip.append(piece, jl, jr);
    root.appendChild(grip);
    const tablePiece = s('circle', { cx: 400, cy: 188, r: 11, class: 'sv-unknown' });
    root.appendChild(tablePiece);
    const beltPiece = s('circle', { cx: 120, cy: 182, r: 11, class: 'sv-unknown' });
    root.appendChild(beltPiece);
    const poses = [
      { from: 0, to: 0, p: [300, 70], hold: false },
      { from: 1, to: 39, p: [190, 80], hold: false },
      { from: 40, to: 99, p: [110, 140], hold: false },
      { from: 100, to: 109, p: [110, 158], hold: true },
      { from: 110, to: 119, p: [110, 118], hold: true },
      { from: 120, to: 129, p: [190, 100], hold: true },
      { from: 130, to: 139, p: [330, 100], hold: true },
      { from: 140, to: 149, p: [400, 164], hold: true },
      { from: 150, to: 159, p: [400, 164], hold: false },
      { from: 160, to: 169, p: [400, 110], hold: false },
      { from: 170, to: 255, p: [210, 90], hold: false }
    ];
    return {
      el: root,
      update(m) {
        const R = m.R;
        const pose = poses.find(q => R.step >= q.from && R.step <= q.to) || poses[0];
        const [x, y] = pose.p;
        const sx = 240, sy = 130;
        const ex = (sx + x) / 2 + (x < sx ? 10 : -10), ey = Math.min(sy, y) - 34;
        attr(arm, 'd', `M${sx} ${sy} L${ex} ${ey} L${x} ${y}`);
        move(grip, x, y);
        show(piece, pose.hold);
        move(jl, pose.hold ? 3 : 0, 0); move(jr, pose.hold ? -3 : 0, 0);
        show(tablePiece, R.step >= 150 && R.step < 200);
        show(beltPiece, bit(m.S.stat, 6) && R.step < 100);
      }
    };
  }

  XK.draw = { gaugeView, robotView, kindClass };
})(window.XK);
