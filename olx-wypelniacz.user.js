// ==UserScript==
// @name         Ogłoszenia → OLX (wypełniacz)
// @namespace    https://bibilibak.github.io/ogloszenia/
// @version      2.2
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
  const VER = '2.2';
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

  // raport do serwera: budowa formularza BEZ wpisanych wartości (tylko nazwy pól, etykiety, przyciski)
  function wyslij(id, dane) {
    const url = SERWER + '/diag/' + id, body = JSON.stringify(dane);
    const xhr = typeof GM !== 'undefined' && GM.xmlHttpRequest ? GM.xmlHttpRequest : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    try {
      if (xhr) xhr({ method: 'POST', url, data: body, headers: { 'Content-Type': 'text/plain' } });
      else fetch(url, { method: 'POST', body }).catch(() => {});
    } catch (e) {}
  }
  function budowa() {
    const sel = 'input,textarea,select,button,label,[role],[data-testid],[data-cy],[contenteditable="true"],h1,h2,h3,li';
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (out.length > 450) break;
      if (el.closest('footer,header,[data-testid="partner-logos-strip"]')) continue;
      const r = { tag: el.tagName.toLowerCase() };
      for (const a of ['id', 'name', 'type', 'role', 'data-testid', 'data-cy', 'data-nx-name', 'placeholder', 'aria-label', 'for', 'aria-expanded', 'aria-checked', 'aria-pressed', 'aria-selected', 'readonly'])
        if (el.hasAttribute(a)) r[a] = String(el.getAttribute(a)).slice(0, 60);
      if (/^(input|textarea)$/i.test(el.tagName)) { if (el.type !== 'file') r.len = (el.value || '').length; }
      else { const t = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' '); if (t && t.length < 80) r.text = t; }
      r.vis = !!(el.offsetParent || el.getClientRects().length);
      out.push(r);
    }
    return out;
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

  const widac = el => !!(el && (el.offsetParent || el.getClientRects().length));
  const txt = el => (el.innerText || el.textContent || '').trim();
  const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  // „prawdziwe” dotknięcie: część komponentów OLX reaguje na pointerdown/mousedown, a nie na samo click
  function tap(el) {
    const o = { bubbles: true, cancelable: true, view: window };
    try { el.dispatchEvent(new PointerEvent('pointerdown', o)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mousedown', o));
    try { el.dispatchEvent(new PointerEvent('pointerup', o)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
  }
  // React słucha focusin; na iPhonie focus() bez dotknięcia palcem bywa ignorowane, więc wtedy wysyłamy zdarzenie sami
  function focusReact(el) {
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
    if (document.activeElement !== el) el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  }
  // krótki opis budowy fragmentu strony (do raportu), bez wpisanych wartości
  function snap(root, max = 60) {
    const out = [];
    for (const el of root.querySelectorAll('*')) {
      if (out.length >= max) break;
      if (/^(svg|path|g|use|circle|rect)$/i.test(el.tagName)) continue;
      const r = { tag: el.tagName.toLowerCase() };
      for (const a of ['id', 'role', 'data-testid', 'data-cy', 'data-nx-name', 'aria-selected', 'aria-label', 'tabindex'])
        if (el.hasAttribute(a)) r[a] = String(el.getAttribute(a)).slice(0, 50);
      if (!el.children.length) { const t = txt(el); if (t && t.length < 50) r.text = t; }
      r.vis = widac(el);
      out.push(r);
    }
    return out;
  }

  /* ----- Stan ----- */
  function stateWrap() {
    const w = $('[data-cy="parameters.state"]');
    if (w) return w;
    const lab = [...document.querySelectorAll('label,legend,p,span,h3,h4')].find(l => /^stan\*?$/i.test(txt(l)) && widac(l));
    return lab ? (lab.closest('[data-testid],fieldset,div') || lab.parentElement) : null;
  }
  const stateInput = wrap => wrap.querySelector('input[role="combobox"]') || wrap.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
  const stateToggle = wrap => wrap.querySelector('button[aria-expanded],button[data-referenceinput-open],[data-testid="dropdown-head-button"],[data-testid="dropdown-expand-button"]');
  function stateIsSet(wrap, word) {
    const w = norm(word), inp = stateInput(wrap);
    if (inp && norm(inp.value).startsWith(w)) return true;
    const head = wrap.querySelector('[data-testid="dropdown-head"],[data-testid="dropdown-head-input"]');
    if (head && norm(txt(head) || head.value).startsWith(w)) return true;
    return !!wrap.querySelector('[aria-checked="true"],[aria-pressed="true"],[aria-selected="true"],input:checked') && norm(txt(wrap)).includes(w);
  }
  const stateIsOpen = wrap => {
    const b = stateToggle(wrap);
    return !!(wrap.querySelector('.n-referenceinput--open-true') || (b && b.getAttribute('aria-expanded') === 'true'));
  };
  function listRoots(wrap) {
    const r = [...document.querySelectorAll('[data-nx-name="DropdownContainer"],[role="listbox"],[role="menu"],[role="menubar"],[role="dialog"],[data-testid="dropdown-list"]')].filter(widac);
    r.push(wrap);
    return r;
  }
  function findOption(wrap, word, wszedzie) {
    const w = norm(word);
    const lab = wrap.querySelector('label');
    const ok = el => widac(el) && !/^(INPUT|TEXTAREA|SELECT|LABEL|SCRIPT|STYLE)$/.test(el.tagName) && !(lab && lab.contains(el)) && !(box && box.contains(el)) && !el.closest('textarea,[data-testid="description-widget"],[data-testid="title-field-wrapper"]') && norm(txt(el)) === w;
    const roots = listRoots(wrap);
    if (wszedzie) roots.push(document.body);
    for (const root of roots) {
      const c = [...root.querySelectorAll('*')].filter(ok);
      const leaf = c.find(el => !c.some(o => o !== el && el.contains(o)));
      if (leaf) return leaf.closest('[role="option"],[role="menuitem"],[role="radio"],[role="menuitemradio"],[data-testid="dropdown-item"],li,button,label') || leaf;
    }
    return null;
  }
  let listaPodglad = null;
  async function chooseState(word) {
    const wrap = stateWrap();
    if (!wrap || !word) return false;
    if (stateIsSet(wrap, word)) return true;
    let opt = findOption(wrap, word, false);
    if (!opt) {
      // otwórz listę RAZ: najpierw focus w polu (tak otwiera OLX), dopiero gdy nic, strzałka
      const inp = stateInput(wrap), btn = stateToggle(wrap);
      if (inp && !stateIsOpen(wrap)) { focusReact(inp); await sleep(500); }
      if (!stateIsOpen(wrap) && !findOption(wrap, word, false) && btn) { tap(btn); await sleep(500); }
      if (!stateIsOpen(wrap) && !findOption(wrap, word, false) && inp) { tap(inp); await sleep(500); }
      opt = await waitFor(() => findOption(wrap, word, false), 2500) || findOption(wrap, word, stateIsOpen(wrap));
    }
    if (!opt) {
      const roots = listRoots(wrap).filter(r => r !== wrap);
      listaPodglad = { otwarta: stateIsOpen(wrap), listy: roots.slice(0, 3).map(r => snap(r)), pole: snap(wrap, 30) };
      const btn = stateToggle(wrap);
      if (stateIsOpen(wrap) && btn) tap(btn); // zamknij listę, żeby nie zasłaniała formularza
      return false;
    }
    tap(opt);
    if (await waitFor(() => stateIsSet(wrap, word), 2000)) return true;
    // zapas: klawiatura (strzałka w dół + Enter na podświetlonej opcji)
    opt.focus && opt.focus();
    opt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if (await waitFor(() => stateIsSet(wrap, word), 1500)) return true;
    listaPodglad = { kliknieto: snap(opt.parentElement || opt, 20), pole: snap(wrap, 30) };
    return false;
  }

  /* ----- Opis ----- */
  // Na komputerze jest zwykłe pole #description. Na telefonie OLX pokazuje pole „#description_passive”
  // (tylko do odczytu); po dotknięciu otwiera okno z prawdziwym polem #posting-description-text i przyciskiem „Gotowe”.
  function descField() {
    return $('textarea#description') || $('textarea#description_passive') || $('[data-testid="posting-description-text-area"]')
      || [...document.querySelectorAll('textarea')].find(t => widac(t) && /^opis/i.test(txt(t.closest('[data-testid],div')?.querySelector('label') || t)));
  }
  const descModal = () => $('textarea#posting-description-text') || $('textarea[data-cy="posting-description-text"]');
  function descCount() {
    let n = -1;
    for (const c of document.querySelectorAll('[data-testid="chars-info"]')) { const m = txt(c).match(/(\d+)\s*\/\s*\d{3,}/); if (m) n = Math.max(n, +m[1]); }
    return n; // -1 = brak licznika
  }
  const descOk = (f, d) => { const n = descCount(); return n >= 0 ? n >= Math.min(d.trim().length, 40) : (f && f.value === d); };
  async function fillDesc(d) {
    const f = descField();
    if (!f) return false;
    if (descOk(f, d) && f.value === d) return true;
    const passive = f.readOnly || /_passive$/.test(f.id);
    if (!passive) {
      typeInto(f, d);
      return !!(await waitFor(() => descOk(f, d), 1500));
    }
    let m = descModal();
    if (!m) { focusReact(f); m = await waitFor(descModal, 2500); }
    if (!m) { tap(f); m = await waitFor(descModal, 2500); }
    if (!m) throw new Error('nie otwiera się okno opisu');
    typeInto(m, d);
    await sleep(300);
    const done = $('[data-cy="posting-description-done"]') || [...document.querySelectorAll('button')].find(b => /^\s*gotowe\s*$/i.test(b.textContent) && widac(b));
    if (done) tap(done);
    await waitFor(() => !descModal(), 2000);
    return !!(await waitFor(() => descOk(descField(), d), 1500));
  }

  // Każde pole wypełniamy, gdy pojawi się na ekranie. Dzięki temu działa i na komputerze
  // (wszystko na jednym ekranie), i na telefonie (formularz w kilku krokach).
  async function fill(ad, id) {
    const photos = (ad.photos || []).slice(0, 8);
    const todo = { t: 'tytuł', ph: photos.length ? 'zdjęcia' : null, price: ad.price ? 'cena' : null, d: ad.d ? 'opis' : null, st: ad.cond ? 'stan' : null };
    Object.keys(todo).forEach(k => { if (!todo[k]) delete todo[k]; });
    const seen = {}, tries = { st: 0, d: 0 }, done = [], bledy = [];
    let raporty = 0, ostatni = '', tRap = 0;
    const raport = (powod) => {
      if (!id || raporty >= 15) return;
      const b = budowa(), sig = JSON.stringify([b, listaPodglad, done]);
      if (sig === ostatni && powod !== 'koniec') return;
      ostatni = sig; raporty++;
      wyslij(id, { ver: VER, powod, url: location.href, ua: navigator.userAgent, czas: new Date().toISOString(), zrobione: done, czeka: Object.values(todo), bledy, opisLicznik: descCount(), lista: listaPodglad, budowa: b });
    };
    let nextClicked = false, busy = false;
    const ready = (k, el) => { if (!el) { delete seen[k]; return false; } seen[k] = seen[k] || Date.now(); return Date.now() - seen[k] > 600; };
    const finish = k => { done.push(todo[k]); delete todo[k]; };
    const status = () => note(Object.keys(todo).length
      ? 'wypełnione: ' + (done.join(', ') || 'nic') + '. Czekam na: ' + Object.values(todo).join(', ') + ' — przejdź dalej w formularzu, jeśli trzeba.' + (bledy.length ? ' Błędy: ' + bledy.slice(-3).join('; ') : '') + ' [v' + VER + ']'
      : 'wypełnione. Sprawdź kategorię, którą zaproponował OLX, i pozostałe pola, potem kliknij „Dodaj ogłoszenie”.' +
        ((ad.photos || []).length > 8 ? ' OLX przyjmuje 8 zdjęć, wgrałem pierwsze 8.' : ''), Object.keys(todo).length ? undefined : true);

    const pole = async (nazwa, fn) => { try { await fn(); } catch (e) { const m = nazwa + ': ' + (e && e.message || e); if (!bledy.includes(m)) { bledy.push(m); status(); } } };
    async function step() {
      if (busy) return; busy = true;
      try {
        const title = $('input#title');
        await pole('tytuł', async () => {
          if (todo.t && ready('t', title)) { if (title.value !== ad.t) typeInto(title, ad.t); finish('t'); status(); }
        });
        // pierwszy ekran OLX: sam tytuł → klikamy „Dalej” (nigdy „Dodaj ogłoszenie”)
        await pole('dalej', async () => {
          if (!nextClicked && title && title.value === ad.t && !descField() && !$('input[data-testid="attach-photos-input"]')) {
            const btn = [...document.querySelectorAll('button')].find(x => /^\s*dalej\s*$/i.test(x.textContent));
            if (btn) { nextClicked = true; await sleep(300); btn.click(); }
          }
        });
        await pole('zdjęcia', async () => {
          const inp = $('input[data-testid="attach-photos-input"]') || $('input[type="file"][accept*="image"]');
          if (todo.ph && ready('ph', inp)) {
            const dt = new DataTransfer();
            photos.forEach((u, i) => dt.items.add(dataUrlToFile(u, `zdjecie-${String(i + 1).padStart(2, '0')}.jpg`)));
            inp.files = dt.files;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            finish('ph'); status();
          }
        });
        await pole('cena', async () => {
          const sell = $('[data-testid="select-price"]'), price = $('input[data-testid="price-input"]');
          if (todo.price && (ready('sell', sell) || ready('price', price))) {
            if (!price && sell) sell.click();
            const pr = price || await waitFor(() => $('input[data-testid="price-input"]'), 3000);
            if (pr) { typeInto(pr, String(ad.price)); finish('price'); status(); }
          }
        });
        await pole('opis', async () => {
          const desc = descField();
          if (todo.d && tries.d < 4 && ready('d', desc)) {
            tries.d++;
            if (await fillDesc(ad.d)) { finish('d'); status(); }
            else if (tries.d >= 4) { todo.d = 'opis (wklej sam z aplikacji)'; status(); }
          }
        });
        await pole('stan', async () => {
          const stw = stateWrap();
          if (todo.st && tries.st < 5 && ready('st', stw) && !descModal()) {
            tries.st++;
            if (await chooseState(ad.cond)) { finish('st'); status(); }
            else if (tries.st >= 5) { todo.st = 'stan („' + ad.cond + '” — wybierz sam)'; status(); }
          }
        });
        if (Object.keys(todo).length && Date.now() - tRap > 4000) { tRap = Date.now(); raport('czekam'); }
      } finally { busy = false; }
    }

    status();
    const t0 = Date.now();
    while (Date.now() - t0 < 20 * 60 * 1000) {
      await step();
      const left = Object.keys(todo).filter(k => !(k === 'st' && tries.st >= 5) && !(k === 'd' && tries.d >= 4));
      if (!left.length) break;
      await sleep(400);
    }
    if (Object.keys(todo).length || bledy.length) raport('koniec');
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
    fill(ad, p.id).catch(err => note('błąd: ' + (err && err.message || err), false));
  })();
})();
