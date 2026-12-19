// ==UserScript==
// @name         Ogłoszenia → OLX (wypełniacz)
// @namespace    https://bibilibak.github.io/ogloszenia/
// @version      1.1
// @description  Przycisk „Wystaw na OLX” w aplikacji Ogłoszenia otwiera OLX i sam wypełnia tytuł, zdjęcia, stan, cenę i opis. Ogłoszenia nie publikuje — „Dodaj ogłoszenie” klikasz sam.
// @match        https://bibilibak.github.io/ogloszenia/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://www.olx.pl/adding*
// @match        https://www.olx.pl/d/adding*
// @match        https://m.olx.pl/adding*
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
  const VER = '1.1';
  const set = (k, v) => (typeof GM !== 'undefined' && GM.setValue ? GM.setValue(k, v) : Promise.resolve(GM_setValue(k, v)));
  const get = k => (typeof GM !== 'undefined' && GM.getValue ? GM.getValue(k) : Promise.resolve(GM_getValue(k)));
  const del = k => (typeof GM !== 'undefined' && GM.deleteValue ? GM.deleteValue(k) : Promise.resolve(GM_deleteValue(k)));
  const openTab = u => (typeof GM !== 'undefined' && GM.openInTab ? GM.openInTab(u, false) : typeof GM_openInTab === 'function' ? GM_openInTab(u, false) : window.open(u, '_blank'));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- 1. Strona aplikacji: odbierz ogłoszenie i otwórz OLX ---------- */
  if (!/(^|\.)olx\.pl$/.test(location.hostname)) {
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
    const raw = await get(KEY);
    if (!raw) return;
    let ad; try { ad = JSON.parse(raw); } catch (e) { await del(KEY); return; }
    if (!ad || Date.now() - (ad.ts || 0) > 15 * 60 * 1000) { await del(KEY); return; } // stare dane: nie ruszaj
    await waitFor(() => document.body, 10000);
    fill(ad).catch(err => note('błąd: ' + (err && err.message || err), false));
  })();
})();
