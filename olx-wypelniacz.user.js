// ==UserScript==
// @name         Ogłoszenia → OLX (wypełniacz)
// @namespace    https://bibilibak.github.io/ogloszenia/
// @version      2.0
// @description  Link „Otwórz OLX” z aplikacji Ogłoszenia: skrypt sam wypełnia na OLX tytuł, zdjęcia, stan, cenę i opis. Ogłoszenia nie publikuje — „Dodaj ogłoszenie” klikasz sam.
// @match        https://www.olx.pl/*
// @match        https://m.olx.pl/*
// @grant        GM.setValue
// @grant        GM.getValue
// @grant        GM.deleteValue
// @grant        GM.xmlHttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      ogloszenia.ibibilibak.workers.dev
// @run-at       document-start
// @downloadURL  https://bibilibak.github.io/ogloszenia/olx-wypelniacz.user.js
// @updateURL    https://bibilibak.github.io/ogloszenia/olx-wypelniacz.user.js
// ==/UserScript==

(function () {
  'use strict';
  const KEY = 'olx-ogloszenie';
  const VER = '2.0';
  const set = (k, v) => (typeof GM !== 'undefined' && GM.setValue ? GM.setValue(k, v) : Promise.resolve(GM_setValue(k, v)));
  const get = k => (typeof GM !== 'undefined' && GM.getValue ? GM.getValue(k) : Promise.resolve(GM_getValue(k)));
  const del = k => (typeof GM !== 'undefined' && GM.deleteValue ? GM.deleteValue(k) : Promise.resolve(GM_deleteValue(k)));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const SERWER = 'https://ogloszenia.ibibilibak.workers.dev';
  // pobranie ogłoszenia z serwera aplikacji (GM.xmlHttpRequest omija ograniczenia strony OLX)
  function pobierz(id) {
    const url = SERWER + '/olx/' + id;
    const xhr = typeof GM !== 'undefined' && GM.xmlHttpRequest ? GM.xmlHttpRequest : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!xhr) return fetch(url).then(r => r.ok ? r.json() : r.json().then(j => { throw new Error(j.error || r.status); }));
    return new Promise((ok, no) => xhr({ method: 'GET', url, onload: r => {
      let j = {}; try { j = JSON.parse(r.responseText); } catch (e) {}
      r.status === 200 ? ok(j) : no(new Error(j.error || ('serwer ' + r.status)));
    }, onerror: () => no(new Error('brak połączenia z serwerem')) }));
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
      box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);max-width:92vw;padding:12px 16px;border-radius:12px;font:15px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);pointer-events:none;opacity:.96'; // nie zasłania przycisków OLX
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
    const find = () => [...document.querySelectorAll('[role="option"]')].find(o => o.textContent.trim().toLowerCase().startsWith(word.toLowerCase()));
    input.focus(); input.click();
    let opt = await waitFor(find, 1200);
    if (!opt && wrap.querySelector('button')) { wrap.querySelector('button').click(); opt = await waitFor(find, 3000); }
    if (!opt) { document.body.click(); return false; }
    opt.click();
    return true;
  }

  // Każde pole wypełniamy, gdy pojawi się na ekranie. Dzięki temu działa i na komputerze
  // (wszystko na jednym ekranie), i na telefonie (formularz w kilku krokach).
  async function fill(ad) {
    const photos = (ad.photos || []).slice(0, 8);
    const todo = { t: 'tytuł', ph: photos.length ? 'zdjęcia' : null, price: ad.price ? 'cena' : null, d: ad.d ? 'opis' : null, st: ad.cond ? 'stan' : null };
    Object.keys(todo).forEach(k => { if (!todo[k]) delete todo[k]; });
    const seen = {}, tries = { st: 0 }, done = [];
    let nextClicked = false, busy = false;
    const ready = (k, el) => { if (!el) { delete seen[k]; return false; } seen[k] = seen[k] || Date.now(); return Date.now() - seen[k] > 600; };
    const finish = k => { done.push(todo[k]); delete todo[k]; };
    const status = () => note(Object.keys(todo).length
      ? 'wypełnione: ' + (done.join(', ') || 'nic') + '. Czekam na: ' + Object.values(todo).join(', ') + ' — przejdź dalej w formularzu, jeśli trzeba.'
      : 'wypełnione. Sprawdź kategorię, którą zaproponował OLX, i pozostałe pola, potem kliknij „Dodaj ogłoszenie”.' +
        ((ad.photos || []).length > 8 ? ' OLX przyjmuje 8 zdjęć, wgrałem pierwsze 8.' : ''), Object.keys(todo).length ? undefined : true);

    async function step() {
      if (busy) return; busy = true;
      try {
        const title = $('input#title');
        if (todo.t && ready('t', title)) {
          if (title.value !== ad.t) typeInto(title, ad.t);
          finish('t'); status();
        }
        // pierwszy ekran OLX: sam tytuł → klikamy „Dalej” (nigdy „Dodaj ogłoszenie”)
        if (!nextClicked && title && title.value === ad.t && !$('textarea#description') && !$('input[data-testid="attach-photos-input"]')) {
          const btn = [...document.querySelectorAll('button[type="submit"], button')].find(x => /^\s*dalej\s*$/i.test(x.textContent));
          if (btn) { nextClicked = true; await sleep(300); btn.click(); }
        }
        const inp = $('input[data-testid="attach-photos-input"]');
        if (todo.ph && ready('ph', inp)) {
          const dt = new DataTransfer();
          photos.forEach((u, i) => dt.items.add(dataUrlToFile(u, `zdjecie-${String(i + 1).padStart(2, '0')}.jpg`)));
          inp.files = dt.files;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          finish('ph'); status();
        }
        const sell = $('[data-testid="select-price"]'), price = $('input[data-testid="price-input"]');
        if (todo.price && (ready('sell', sell) || ready('price', price))) {
          if (!price && sell) sell.click();
          const pr = price || await waitFor(() => $('input[data-testid="price-input"]'), 3000);
          if (pr) { typeInto(pr, String(ad.price)); finish('price'); status(); }
        }
        const desc = $('textarea#description');
        if (todo.d && ready('d', desc)) { typeInto(desc, ad.d); finish('d'); status(); }
        const stw = $('[data-cy="parameters.state"]');
        if (todo.st && tries.st < 3 && ready('st', stw)) {
          tries.st++;
          if (await chooseState(ad.cond)) { finish('st'); status(); }
          else if (tries.st >= 3) { todo.st = 'stan („' + ad.cond + '” — wybierz sam)'; status(); }
        }
      } finally { busy = false; }
    }

    status();
    const t0 = Date.now();
    while (Date.now() - t0 < 10 * 60 * 1000) {
      await step();
      const left = Object.keys(todo).filter(k => !(k === 'st' && tries.st >= 3));
      if (!left.length) break;
      await sleep(400);
    }
    await del(KEY);
    status();
  }

  (async () => {
    const onAdding = /\/adding/.test(location.pathname);
    // 1) link z aplikacji: https://www.olx.pl/#ogloszenia=<id> → zapamiętaj (przetrwa logowanie) i idź do formularza
    const h = location.hash.match(/ogloszenia=([a-f0-9-]{36})/);
    if (h) {
      await set(KEY, JSON.stringify({ id: h[1], ts: Date.now() }));
      history.replaceState(null, '', location.pathname + location.search);
      await waitFor(() => document.body, 10000);
      note('mam ogłoszenie z aplikacji, otwieram formularz OLX…');
      setTimeout(() => location.assign(location.origin + '/adding/'), 600);
      return;
    }
    let raw = await get(KEY);
    await waitFor(() => document.body, 10000);
    if (!raw) {
      if (onAdding) { note('skrypt działa, ale nie ma ogłoszenia do wpisania. W aplikacji Ogłoszenia dotknij „Wystaw na OLX”, potem „Otwórz OLX”.'); setTimeout(() => box && box.remove(), 8000); }
      return;
    }
    let p; try { p = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { await del(KEY); return; }
    if (!p || !p.id || Date.now() - (p.ts || 0) > 60 * 60 * 1000) { await del(KEY); return; } // starsze niż godzina: nie ruszaj
    if (!onAdding) {
      // np. po zalogowaniu OLX wrócił na stronę główną: przejdź do formularza (raz)
      if (!p.redirected) {
        p.redirected = true; await set(KEY, JSON.stringify(p));
        note('mam ogłoszenie z aplikacji, przechodzę do formularza OLX…');
        setTimeout(() => location.assign(location.origin + '/adding/'), 800);
      } else note('mam ogłoszenie z aplikacji. Zaloguj się, jeśli trzeba, potem otwórz „Dodaj ogłoszenie”, a pola wypełnią się same.');
      return;
    }
    note('pobieram ogłoszenie z aplikacji…');
    let ad;
    try { ad = await pobierz(p.id); }
    catch (err) { note('nie udało się pobrać ogłoszenia: ' + err.message + '. Wróć do aplikacji i dotknij „Wystaw na OLX” jeszcze raz.', false); await del(KEY); return; }
    fill(ad).catch(err => note('błąd: ' + (err && err.message || err), false));
  })();
})();
