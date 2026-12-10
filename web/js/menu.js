/* En celular y tablet la barra superior se esconde al bajar y vuelve al subir. */
(function () {
  'use strict';
  const barra = document.querySelector('.topbar');
  if (!barra) return;
  const movil = matchMedia('(max-width: 900px)');
  let previo = window.scrollY;
  let pendiente = false;

  function revisar() {
    pendiente = false;
    const y = window.scrollY;
    if (!movil.matches || y < 80) {
      barra.classList.remove('oculta');
    } else if (y > previo + 6) {
      barra.classList.add('oculta');
    } else if (y < previo - 6) {
      barra.classList.remove('oculta');
    } else {
      return;               // movimiento pequeño: no cambia nada
    }
    previo = y;
  }

  window.addEventListener('scroll', () => {
    if (!pendiente) { pendiente = true; requestAnimationFrame(revisar); }
  }, { passive: true });
  movil.addEventListener('change', () => barra.classList.remove('oculta'));
  // Al cambiar de sección (#documentos, #galeria...) la barra vuelve a verse
  window.addEventListener('hashchange', () => { barra.classList.remove('oculta'); previo = window.scrollY; });
})();
