// Serwer pośredniczący (Cloudflare Worker) między aplikacją a Gemini.
// Klucz Gemini siedzi w ustawieniach Workera (sekret GEMINI_KEY), nie w aplikacji.
// Ustawienia Workera:
//   GEMINI_KEY  – sekret: klucz z aistudio.google.com
//   KOD         – sekret: kod dostępu dla grupy (wpisuje się go raz w aplikacji)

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

    if (!env.GEMINI_KEY || !env.KOD) return odp({ error: 'Serwer nie ma ustawionego klucza albo kodu.' }, 500, origin);
    // Kod przychodzi zakodowany (encodeURIComponent), bo nagłówki nie znoszą polskich liter.
    // Wielkość liter i spacje na brzegach nie mają znaczenia.
    const norm = s => s.normalize('NFC').trim().toLowerCase();
    let kod = '';
    try { kod = decodeURIComponent(req.headers.get('X-Kod') || ''); } catch {}
    if (norm(kod) !== norm(env.KOD)) return odp({ error: 'Zły kod dostępu.' }, 401, origin);

    const url = new URL(req.url);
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

    return odp({ error: 'Nie ma takiego adresu.' }, 404, origin);
  },
};
