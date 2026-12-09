// Stellt den Fake der Fotoanalyse im Backend um (`POST /dev/fotoanalyse`, apps/backend/dev/app.ts; #161, #350).
// `BACKEND_URL` setzt scripts/e2e-run, `VERHALTEN` der Aufruf (`runScript` mit `env`). Flow-Variablen sind im
// Skript einfache Globale, `http.post` liefert `ok` und `status`
// (https://docs.maestro.dev/api-reference/commands/runscript, https://docs.maestro.dev/advanced/javascript/make-http-s-requests).
// Die Funktion hält `response` lokal: Ein Ablauf ruft das Skript mehrmals auf, und Maestro behält den globalen
// Zustand über die Skripte eines Ablaufs (`output`).
/* global http, BACKEND_URL, VERHALTEN */
(function () {
  const response = http.post(BACKEND_URL + '/dev/fotoanalyse', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ verhalten: VERHALTEN }),
  });
  if (!response.ok) throw new Error('Fotoanalyse-Fake ließ sich nicht umstellen: HTTP ' + response.status);
})();
