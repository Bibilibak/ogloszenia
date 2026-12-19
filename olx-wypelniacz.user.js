// ==UserScript==
// @name         Ogłoszenia → OLX (wypełniacz)
// @namespace    https://bibilibak.github.io/ogloszenia/
// @version      1.0
// @description  Przycisk „Wystaw na OLX” w aplikacji Ogłoszenia otwiera OLX i sam wypełnia tytuł, zdjęcia, stan, cenę i opis. Ogłoszenia nie publikuje — „Dodaj ogłoszenie” klikasz sam.
// @match        https://bibilibak.github.io/ogloszenia/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://www.olx.pl/adding*
// @match        https://www.olx.pl/d/adding*
// @grant        GM.setValue
// @grant        GM.getValue
// @grant        GM.deleteValue
// @grant        GM.openInTab
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_openInTab
// @run-at       document-start
// @downloadURL  https://bibilibak.github.io/ogloszenia/olx-wypelniacz.user.js
// @updateURL    https://bibilibak.github.io/ogloszenia/olx-wypelniacz.user.js
// ==/UserScript==

(function () {
  'use strict';
  const KEY = 'olx-ogloszenie';
  const VER = '1.0';
  const set = (k, v) => (typeof GM !== 'undefined' && GM.setValue ? GM.setValue(k, v) : Promise.resolve(GM_setValue(k, v)));
  const get = k => (typeof GM !== 'undefined' && GM.getValue ? GM.getValue(k) : Promise.resolve(GM_getValue(k)));
  const del = k => (typeof GM !== 'undefined' && GM.deleteValue ? GM.deleteValue(k) : Promise.resolve(GM_deleteValue(k)));
  const openTab = u => (typeof GM !== 'undefined' && GM.openInTab ? GM.openInTab(u, false) : typeof GM_openInTab === 'function' ? GM_openInTab(u, false) : window.open(u, '_blank'));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- 1. Strona aplikacji: odbierz ogłoszenie i otwórz OLX ---------- */
  if (location.hostname !== 'www.olx.pl') {
    // aplikacja widzi, że skrypt jest zainstalowany (przy document-start <html> może jeszcze nie istnieć)
    const mark = () => { if (document.documentElement) { document.documentElement.dataset.oglAuto = VER; return true; } };
    if (!mark()) new MutationObserver((m, o) => { if (mark()) o.disconnect(); }).observe(document, { childList: true });
    window.addEventListener('message', async e => {
      if (e.source !== window || !e.data || e.data.type !== 'ogl-wystaw' || e.data.site !== 'O') return;
      try {
        await set(KEY, JSON.stringify({ ...e.data.ad, ts: Date.now() }));
        openTab('https://www.olx.pl/adding/');
        window.postMessage({ type: 'ogl-wystaw-ok' }, '*');
      } catch (err) {
        window.postMessage({ type: 'ogl-wystaw-blad', msg: String(err && err.message || err) }, '*');
      }
    });
    return;
  }

  /* ---------- 2. OLX: wypełnij formularz ---------- */
  const $ = s => document.querySelector(s);
  async function waitFor(fn, ms = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const r = fn(); if (r) return r; await sleep(200); }
    return null;
  }
  // React pilnuje wartości pól: trzeba użyć „prawdziwego” settera i wysłać zdarzenie input
  function typeInto(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    el.focus();
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  }
  function dataUrlToFile(u, name) {
    const [head, b64] = u.split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], name, { type: mime });
  }
  let box;
  function note(txt, ok) {
    if (!box) {
      box = document.createElement('div');
      box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);max-width:92vw;padding:12px 16px;border-radius:12px;font:15px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);cursor:pointer';
      box.title = 'Kliknij, żeby schować';
      box.onclick = () => box.remove();
      document.body.append(box);
    }
    box.style.background = ok === false ? '#ffe3e0' : ok ? '#dff5e3' : '#fff8d6';
    box.style.color = '#111';
    box.textContent = 'Ogłoszenia: ' + txt;
  }

  async function chooseState(word) {
    const wrap = $('[data-cy="parameters.state"]');
    const input = wrap && wrap.querySelector('input');
    if (!input || !word) return false;
    input.focus(); input.click();
    (wrap.querySelector('button') || input).click();
    const opt = await waitFor(() => [...document.querySelectorAll('[role="option"]')].find(o => o.textContent.trim().toLowerCase().startsWith(word.toLowerCase())), 4000);
    if (!opt) { document.body.click(); return false; }
    opt.click();
    return true;
  }

  async function fill(ad) {
    const missing = [];
    // Ekran 1: tylko tytuł i „Dalej”
    const title = await waitFor(() => $('input#title'));
    if (!title) { note('nie znalazłem pola tytułu na OLX. Czy jesteś zalogowany?', false); return; }
    await sleep(500);
    if (!$('textarea#description')) {
      note('wpisuję tytuł…');
      typeInto(title, ad.t);
      await sleep(400);
      const next = title.form && title.form.querySelector('button[type="submit"]');
      if (next) next.click();
      if (!await waitFor(() => $('textarea#description'), 20000)) {
        note('OLX nie przeszedł do formularza. Kliknij „Dalej” sam — reszta wypełni się po chwili.', false);
        if (!await waitFor(() => $('textarea#description'), 120000)) return;
      }
      await sleep(800);
    }
    note('wypełniam pola…');
    const t2 = $('input#title');
    if (t2 && t2.value !== ad.t) typeInto(t2, ad.t);

    // Zdjęcia: wszystkie naraz do pierwszego pola (pole przyjmuje kilka plików)
    const photos = (ad.photos || []).slice(0, 8);
    if (photos.length) {
      const inp = $('input[data-testid="attach-photos-input"]');
      if (inp) {
        const dt = new DataTransfer();
        photos.forEach((u, i) => dt.items.add(dataUrlToFile(u, `zdjecie-${String(i + 1).padStart(2, '0')}.jpg`)));
        inp.files = dt.files;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      } else missing.push('zdjęcia');
    }

    // Cena (najpierw zakładka „Sprzedam”)
    if (ad.price) {
      const sell = $('[data-testid="select-price"]'); if (sell) sell.click();
      const price = await waitFor(() => $('input[data-testid="price-input"]'), 3000);
      if (price) typeInto(price, String(ad.price)); else missing.push('cena');
    }

    // Opis
    const desc = $('textarea#description');
    if (desc && ad.d) typeInto(desc, ad.d);

    // Stan
    if (ad.cond && !await chooseState(ad.cond)) missing.push('stan („' + ad.cond + '”)');

    await del(KEY);
    const extra = (ad.photos || []).length > 8 ? ' OLX przyjmuje 8 zdjęć, wgrałem pierwsze 8.' : '';
    note((missing.length ? 'prawie gotowe — uzupełnij sam: ' + missing.join(', ') + '. ' : 'wypełnione. ') +
      'Sprawdź kategorię, którą zaproponował OLX, i pozostałe pola, potem kliknij „Dodaj ogłoszenie”.' + extra, !missing.length);
  }

  (async () => {
    const raw = await get(KEY);
    if (!raw) return;
    let ad; try { ad = JSON.parse(raw); } catch (e) { await del(KEY); return; }
    if (!ad || Date.now() - (ad.ts || 0) > 15 * 60 * 1000) { await del(KEY); return; } // stare dane: nie ruszaj
    await waitFor(() => document.body, 10000);
    fill(ad).catch(err => note('błąd: ' + (err && err.message || err), false));
  })();
})();
