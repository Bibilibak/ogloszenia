// Serwer pośredniczący (Cloudflare Worker) między aplikacją a Gemini.
// Klucz Gemini siedzi w ustawieniach Workera (sekret GEMINI_KEY), nie w aplikacji.
// Ustawienia Workera:
//   GEMINI_KEY  – sekret: klucz z aistudio.google.com
//   KOD         – sekret: kod dostępu dla grupy (wpisuje się go raz w aplikacji)
//   OLX         – powiązanie KV (Workers KV): ogłoszenia czekające na wpisanie w OLX, każde żyje godzinę

const DOZWOLONE = ['https://bibilibak.github.io', 'http://localhost:8000'];
const API = 'https://generativelanguage.googleapis.com/v1beta';

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': DOZWOLONE.includes(origin) ? origin : DOZWOLONE[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Kod',
    'Access-Control-Max-Age': '86400',
  };
}

function odp(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });

    const url = new URL(req.url);

    // GET /olx/<id> – skrypt na stronie OLX pobiera ogłoszenie do wpisania (id jest losowe i tajne, żyje godzinę)
    const m = url.pathname.match(/^\/olx\/([a-f0-9-]{36})$/);
    if (req.method === 'GET' && m) {
      const naOlx = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
      if (!env.OLX) return new Response(JSON.stringify({ error: 'Serwer nie ma schowka OLX.' }), { status: 500, headers: naOlx });
      const v = await env.OLX.get('ad:' + m[1]);
      return v ? new Response(v, { headers: naOlx }) : new Response(JSON.stringify({ error: 'Ogłoszenie wygasło albo nie istnieje.' }), { status: 404, headers: naOlx });
    }

    // GET /otworz/<id> – strona przejściowa: sama przenosi Safari na OLX. Przejście bez dotknięcia
    // nie otwiera aplikacji OLX (zwykły link do olx.pl na iPhonie otwiera aplikację, a tam nie ma skryptu).
    const o = url.pathname.match(/^\/otworz\/([a-f0-9-]{36})$/);
    if (req.method === 'GET' && o) {
      const cel = 'https://www.olx.pl/#ogloszenia=' + o[1];
      const html = `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Otwieram OLX…</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:34em;margin:0 auto;padding:24px;color:#222;background:#f6f5f2}a{color:#2f6f5e}</style></head><body>
<h2>Otwieram OLX…</h2>
<p>Jeśli zamiast strony otworzyła się <b>aplikacja OLX</b>, wróć tutaj, <b>przytrzymaj palec</b> na linku niżej i wybierz <b>„Otwórz w nowej karcie”</b>.</p>
<p><a href="${cel}">${cel.replace('#', '<wbr>#')}</a></p>
<p style="color:#666">Pola wypełnia skrypt w Safari, a aplikacja OLX go nie ma.</p>
<script>setTimeout(function(){location.replace(${JSON.stringify(cel)})},700)</script></body></html>`;
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    // POST /diag/<id> – skrypt na OLX przysyła budowę formularza (bez wpisanych wartości), gdy czegoś nie znalazł.
    // Przyjmowane tylko dla istniejącego ogłoszenia. GET /diag – ostatni raport (do poprawiania skryptu).
    const dg = url.pathname.match(/^\/diag\/([a-f0-9-]{36})$/);
    const naDiag = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (req.method === 'POST' && dg && env.OLX) {
      if (!(await env.OLX.get('ad:' + dg[1]))) return new Response('{"error":"brak ogłoszenia"}', { status: 404, headers: naDiag });
      const t = await req.text();
      if (t.length > 300000) return new Response('{"error":"za duże"}', { status: 413, headers: naDiag });
      await env.OLX.put('diag:ostatni', t, { expirationTtl: 3 * 86400 });
      return new Response('{"ok":true}', { headers: naDiag });
    }
    if (req.method === 'GET' && url.pathname === '/diag' && env.OLX)
      return new Response((await env.OLX.get('diag:ostatni')) || '{}', { headers: naDiag });

    if (!env.GEMINI_KEY || !env.KOD) return odp({ error: 'Serwer nie ma ustawionego klucza albo kodu.' }, 500, origin);
    // Kod przychodzi zakodowany (encodeURIComponent), bo nagłówki nie znoszą polskich liter.
    // Wielkość liter i spacje na brzegach nie mają znaczenia.
    const norm = s => s.normalize('NFC').trim().toLowerCase();
    let kod = '';
    try { kod = decodeURIComponent(req.headers.get('X-Kod') || ''); } catch {}
    if (norm(kod) !== norm(env.KOD)) return odp({ error: 'Zły kod dostępu.' }, 401, origin);

    const naglowki = { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY };

    // GET /modele – lista modeli dostępnych dla tego klucza
    if (req.method === 'GET' && url.pathname === '/modele') {
      const r = await fetch(`${API}/models?pageSize=200`, { headers: naglowki });
      const j = await r.json();
      const lista = (j.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => m.name.replace('models/', ''));
      return odp({ modele: lista }, r.status, origin);
    }

    // POST /gemini  { model, body }  → generateContent
    if (req.method === 'POST' && url.pathname === '/gemini') {
      let dane;
      try { dane = await req.json(); } catch { return odp({ error: 'Złe zapytanie.' }, 400, origin); }
      const model = String(dane.model || '');
      if (!/^gemini-[a-z0-9.\-]+$/.test(model)) return odp({ error: 'Niedozwolony model.' }, 400, origin);
      const r = await fetch(`${API}/models/${model}:generateContent`, {
        method: 'POST',
        headers: naglowki,
        body: JSON.stringify(dane.body || {}),
      });
      return new Response(r.body, {
        status: r.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
      });
    }

    // POST /olx  { t, d, price, cond, photos[] } → { id }  – aplikacja odkłada ogłoszenie dla skryptu na OLX
    if (req.method === 'POST' && url.pathname === '/olx') {
      if (!env.OLX) return odp({ error: 'Serwer nie ma schowka OLX (powiązanie KV „OLX”).' }, 500, origin);
      const tekst = await req.text();
      if (tekst.length > 20e6) return odp({ error: 'Za duże ogłoszenie (za dużo zdjęć).' }, 413, origin);
      try { JSON.parse(tekst); } catch { return odp({ error: 'Złe zapytanie.' }, 400, origin); }
      const id = crypto.randomUUID();
      await env.OLX.put('ad:' + id, tekst, { expirationTtl: 3600 });
      return odp({ id }, 200, origin);
    }

    return odp({ error: 'Nie ma takiego adresu.' }, 404, origin);
  },
};
