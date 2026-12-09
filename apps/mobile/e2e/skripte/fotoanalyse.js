// Stellt den Fake der Fotoanalyse im Backend um (`POST /dev/fotoanalyse`, apps/backend/dev/app.ts; #161, #350).
// `BACKEND_URL` setzt scripts/e2e-run, `VERHALTEN` der Aufruf (`runScript` mit `env`). Flow-Variablen sind im
// Skript einfache Globale, `http.post` liefert `ok` und `status`
// (https://docs.maestro.dev/api-reference/commands/runscript, https://docs.maestro.dev/advanced/javascript/make-http-s-requests).
var response = http.post(BACKEND_URL + '/dev/fotoanalyse', {
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ verhalten: VERHALTEN }),
});
if (!response.ok) throw new Error('Fotoanalyse-Fake ließ sich nicht umstellen: HTTP ' + response.status);
