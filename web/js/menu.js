/* En celular y tablet la barra superior se esconde al bajar y vuelve al subir
   una distancia clara (no con cualquier movimiento pequeño). */
(function () {
  'use strict';
  const barra = document.querySelector('.topbar');
  if (!barra) return;
  const movil = matchMedia('(max-width: 900px)');
  const MOSTRAR = 60;     // px subiendo seguidos para que vuelva
  let previo = window.scrollY;
  let subido = 0;         // lo que se lleva subiendo sin bajar
  let pendiente = false;

  function revisar() {
    pendiente = false;
    const y = window.scrollY;
    const d = y - previo;
    previo = y;
    if (!movil.matches || y < 80) { barra.classList.remove('oculta'); subido = 0; return; }
    if (d > 0) {
      subido = 0;
      if (y > 120) barra.classList.add('oculta');
    } else if (d < 0) {
      subido -= d;
      if (subido >= MOSTRAR) barra.classList.remove('oculta');
    }
  }

  window.addEventListener('scroll', () => {
    if (!pendiente) { pendiente = true; requestAnimationFrame(revisar); }
  }, { passive: true });
  movil.addEventListener('change', () => barra.classList.remove('oculta'));
  // Al cambiar de sección (#documentos, #galeria...) la barra vuelve a verse
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#ver/')) return;
    barra.classList.remove('oculta'); previo = window.scrollY; subido = 0;
  });
})();
