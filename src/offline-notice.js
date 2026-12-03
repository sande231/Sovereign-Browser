// Phase 2.5c: shown in a web tab whose load Offline mode blocked. Local page: no network, no
// preload, no API. Every value is set as text (never HTML). "Go Online" navigates to
// sovereign://offline/go-online, which main accepts only from this page and answers with the
// toolbar's confirmation bar.
(() => {
  const params = new URLSearchParams(window.location.search);
  const message = params.get('m') || "Offline mode is on, so this site can't load. Switch to Online to open it.";
  const address = params.get('u') || '';
  document.querySelector('#offline-message').textContent = message;
  document.querySelector('#offline-address').textContent = address;
  document.querySelector('#go-online').addEventListener('click', () => {
    window.location.href = 'sovereign://offline/go-online';
  });
})();
