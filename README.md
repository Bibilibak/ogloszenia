# Ogłoszenia

Aplikacja na telefon: zdjęcia → opis i cena (wbudowane AI Gemini, a zapasowo własny czat: ChatGPT, Gemini albo Claude) → ogłoszenie na F/O/V/A.

## AI

- Aplikacja pyta Gemini przez serwer pośredniczący (Cloudflare Worker, kod w `worker.js`), adres: `https://ogloszenia.ibibilibak.workers.dev`.
- Klucz Gemini (`GEMINI_KEY`) i kod dostępu dla grupy (`KOD`) są sekretami w ustawieniach Workera, nie w tym repo.
- Darmowy plan Gemini: opisy i wyceny ze zdjęć działają, obróbka zdjęć przez Gemini nie (limit 0).

## Białe tło okładki

Wycinanie tła robi się w telefonie biblioteką [@imgly/background-removal](https://github.com/imgly/background-removal-js) (licencja AGPL-3.0; kod tej aplikacji jest publiczny w tym repo).
Lista przedmiotów i zdjęcia zapisują się w przeglądarce telefonu.

## Powrót do starej wersji

- Stara wersja z wbudowanym Claude działa dalej jako artefakt na claude.ai (nie była zmieniana).
- Jej kod: `wersja-claude-artefakt.html`.
- Ta wersja GitHub: każdy stan ma tag w git, np. `git checkout v1 -- index.html`.
