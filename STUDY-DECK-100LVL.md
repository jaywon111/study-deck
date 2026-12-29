# Study Deck — 100 Level Mastery

Live: https://study-deck-ivory.vercel.app

Preloaded from the user's Drive folders (slides + past questions) and named CHM/PHY/MTH/BIO links. No uploads needed.

## What's inside
- Today: mission loop (learn → timed CBT → cards), core courses, weak spots from your attempts
- 5.0 Plan: Harmattan curriculum GST 111, BIO 101/107, CHM 101/107, MTH 101, PHY 101/107, COS 101 = 16 units, course weights, weekly rhythm, semester phases, practical/GST/COS placeholders
- Courses: every extracted material readable inside the app, original Drive link kept
- CBT: 20 questions / 15 minutes, real past-question MCQs plus generated definition questions from slides, explanation + source after each answer
- Cards: definition flashcards from slides, shaky/know grading feeds weak spots
- Search: full-text across all extracted materials
- Progress, mastery and weak topics stored on-device (localStorage), PWA offline cache

## Pipeline
`inventory.json`/`files.json` Drive inventory · `extract.py` sandboxed text extraction · `ocr.py` RapidOCR for scanned/image files · `build_data.py` dedupe, course classification, flashcards, MCQ parsing → `app/public/data/*.json`

Unit split assumed to total 16 (GST 2, BIO 2+1, CHM 2+1, MTH 3, PHY 2+1, COS 2) — confirm against official course form.

## Performance fix + Android app (2026-12-29)
- Shell renders instantly: course index inlined in HTML, no blocking fetch, no infinite "Loading".
- Data split into `public/data/v2/<course>-{materials,cards,mcqs}.json`, loaded lazily per need
  (open course = materials only, CBT = MCQs only, cards = cards only; mixed core bundles prebuilt).
  Every load has a spinner, 25s timeout, and retry button. Search fetches courses in parallel.
- Service worker v2: network-first shell (fixes land immediately, old caches purged),
  stale-while-revalidate data. "Download all for offline" button caches everything (~1 MB compressed).
- Fixed slug case bug that emptied core courses/mixed CBT; curriculum units corrected
  (MTH 101 = 2, COS 101 = 3, total 16).
- Android APK: native WebView shell (`android/`), all data bundled in assets, fully offline,
  no INTERNET permission, external Drive links open in browser. Build: `android/build-apk.sh`
  (needs JDK 17 + Android build-tools/platform in `android/tools/`, not in git).
  Signing keystore `android/study-deck.keystore` stays local, never commit it.
  GitHub push is text-only, so the APK binary is delivered as a file, not via the repo/site.
