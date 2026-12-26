// Serwer pośredniczący (Cloudflare Worker) między aplikacją a Gemini.
// Klucz Gemini siedzi w ustawieniach Workera (sekret GEMINI_KEY), nie w aplikacji.
// Ustawienia Workera:
//   GEMINI_KEY  – sekret: klucz z aistudio.google.com
//   KOD         – sekret: kod dostępu dla grupy (wpisuje się go raz w aplikacji)
//   OLX         – powiązanie KV (Workers KV): ogłoszenia czekające na wpisanie w OLX, każde żyje godzinę; tu też dzienne liczniki

const DOZWOLONE = ['https://bibilibak.github.io', 'http://localhost:8000'];
const API = 'https://generativelanguage.googleapis.com/v1beta';
const MODELE = ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']; // te same co PROBY w index.html

// Limity (wszystko w darmowym planie Cloudflare)
const LIMIT_AI_DZIEN = 300;   // zapytań do AI na dobę, cała grupa razem (jedno „Zapytaj AI” to 1–3 zapytania)
const LIMIT_OLX_DZIEN = 100;  // ogłoszeń wysłanych do OLX na dobę, cała grupa razem
const LIMIT_AI_IP = 30;       // zapytań do AI z jednego adresu na 10 minut
const LIMIT_ZLY_KOD = 10;     // błędnych kodów z jednego adresu na 10 minut
const MAX_AI = 15e6;          // znaków w jednym zapytaniu do AI (zdjęcia + polecenie)
const OKNO = 10 * 60 * 1000;

// Liczniki na adres są w pamięci Workera: nic nie kosztują, ale Cloudflare czasem je zeruje.
// Dlatego kod grupy i tak musi być długi i losowy.
const pamiec = new Map();
function ile(klucz, dodaj) {
  const teraz = Date.now();
  if (pamiec.size > 5000) for (const [k, v] of pamiec) if (v.do < teraz) pamiec.delete(k);
  let w = pamiec.get(klucz);
  if (!w || w.do < teraz) w = { n: 0, do: teraz + OKNO };
  if (dodaj) { w.n++; pamiec.set(klucz, w); }
  return w.n;
}
// Licznik dobowy w KV. Gdy KV chwilowo nie działa, nie blokuje grupy.
async function ponadDzien(env, nazwa, max) {
  if (!env.OLX) return false;
  const k = 'licznik:' + nazwa + ':' + new Date().toISOString().slice(0, 10);
  try {
    const n = +(await env.OLX.get(k)) || 0;
    if (n >= max) return true;
    await env.OLX.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
  } catch {}
  return false;
}
const zaDuze = (req, max) => +(req.headers.get('Content-Length') || 0) > max;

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
    // Przyjmowane tylko dla istniejącego ogłoszenia. Odczyt (GET /diag) jest niżej i wymaga kodu.
    const dg = url.pathname.match(/^\/diag\/([a-f0-9-]{36})$/);
    const naDiag = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (req.method === 'POST' && dg && env.OLX) {
      if (!(await env.OLX.get('ad:' + dg[1]))) return new Response('{"error":"brak ogłoszenia"}', { status: 404, headers: naDiag });
      if (zaDuze(req, 1e6)) return new Response('{"error":"za duże"}', { status: 413, headers: naDiag });
      const t = await req.text();
      if (t.length > 300000) return new Response('{"error":"za duże"}', { status: 413, headers: naDiag });
      await env.OLX.put('diag:ostatni', t, { expirationTtl: 3 * 86400 });
      return new Response('{"ok":true}', { headers: naDiag });
    }

    if (!env.GEMINI_KEY || !env.KOD) return odp({ error: 'Serwer nie ma ustawionego klucza albo kodu.' }, 500, origin);
    // Kod przychodzi zakodowany (encodeURIComponent), bo nagłówki nie znoszą polskich liter.
    // Wielkość liter i spacje na brzegach nie mają znaczenia.
    const norm = s => s.normalize('NFC').trim().toLowerCase();
    let kod = '';
    try { kod = decodeURIComponent(req.headers.get('X-Kod') || ''); } catch {}
    const ip = req.headers.get('CF-Connecting-IP') || '?';
    if (ile('kod:' + ip) >= LIMIT_ZLY_KOD) return odp({ error: 'Za dużo błędnych kodów. Spróbuj za 10 minut.', limit: true }, 429, origin);
    if (norm(kod) !== norm(env.KOD)) { ile('kod:' + ip, true); return odp({ error: 'Zły kod dostępu.' }, 401, origin); }

    // GET /diag – ostatni raport ze skryptu OLX (do poprawiania skryptu)
    if (req.method === 'GET' && url.pathname === '/diag')
      return new Response((env.OLX && await env.OLX.get('diag:ostatni')) || '{}', { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) } });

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
      const duze = () => odp({ error: 'Za dużo zdjęć naraz. Usuń kilka i spróbuj jeszcze raz.', limit: true }, 413, origin);
      if (zaDuze(req, MAX_AI * 1.1)) return duze();
      const surowe = await req.text();
      if (surowe.length > MAX_AI) return duze();
      let dane;
      try { dane = JSON.parse(surowe) || {}; } catch { return odp({ error: 'Złe zapytanie.' }, 400, origin); }
      const model = String(dane.model || '');
      if (!MODELE.includes(model)) return odp({ error: 'Niedozwolony model.' }, 400, origin);
      if (ile('ai:' + ip, true) > LIMIT_AI_IP) return odp({ error: 'Za dużo zapytań naraz. Spróbuj za 10 minut.', limit: true }, 429, origin);
      if (await ponadDzien(env, 'ai', LIMIT_AI_DZIEN)) return odp({ error: 'Dzienny limit AI dla grupy się skończył. Wróci jutro.', limit: true }, 429, origin);
      const r = await fetch(`${API}/models/${model}:generateContent`, {
        method: 'POST',
        headers: naglowki,
        body: JSON.stringify({ contents: dane.body?.contents, generationConfig: { temperature: 0.4, maxOutputTokens: 8192 } }), // tylko treść: bez narzędzi i własnych ustawień
      });
      return new Response(r.body, {
        status: r.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
      });
    }

    // POST /olx  { t, d, price, cond, photos[] } → { id }  – aplikacja odkłada ogłoszenie dla skryptu na OLX
    if (req.method === 'POST' && url.pathname === '/olx') {
      if (!env.OLX) return odp({ error: 'Serwer nie ma schowka OLX (powiązanie KV „OLX”).' }, 500, origin);
      if (zaDuze(req, 22e6)) return odp({ error: 'Za duże ogłoszenie (za dużo zdjęć).' }, 413, origin);
      const tekst = await req.text();
      if (tekst.length > 20e6) return odp({ error: 'Za duże ogłoszenie (za dużo zdjęć).' }, 413, origin);
      try { JSON.parse(tekst); } catch { return odp({ error: 'Złe zapytanie.' }, 400, origin); }
      if (await ponadDzien(env, 'olx', LIMIT_OLX_DZIEN)) return odp({ error: 'Dzienny limit ogłoszeń OLX dla grupy się skończył. Wróci jutro.', limit: true }, 429, origin);
      const id = crypto.randomUUID();
      await env.OLX.put('ad:' + id, tekst, { expirationTtl: 3600 });
      return odp({ id }, 200, origin);
    }

    return odp({ error: 'Nie ma takiego adresu.' }, 404, origin);
  },
};
