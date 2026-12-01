// Service worker aplikacji „Moje miasto” (instalacja ze strony): obsługuje tylko otwarcie strony (nawigację), zawsze z sieci,
// a bez sieci pokazuje krótki komunikat. Kafle, teren i skrypty gry idą zwykłą drogą przeglądarki – bez własnej pamięci,
// więc każda nowa wersja na serwerze działa od razu.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="background:#0b1f17;color:#7dffb0;font:18px sans-serif;padding:24px">Brak połączenia z internetem – gra „Moje miasto” potrzebuje sieci. Spróbuj ponownie za chwilę.</body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
