# Study Deck user guide

Study Deck turns your PDFs into a daily study plan, flashcards, quizzes and
short focus sessions. Your PDFs, cards and progress stay on this device.
AI is optional help. The main study tools work without AI and offline after
the app has loaded once.

Live app: https://study-deck-ivory.vercel.app

## The simple idea

1. Tell Study Deck what subjects you have and when each test is.
2. Add a PDF for each subject.
3. Study Deck makes a plan in 25-minute blocks around your busy times.
4. Each day, open **Today**, do the blocks, review due cards, tick blocks done.
5. Use **Quiz** and **Ask** when you want practice or help.
6. Export a backup now and then. Your data is on one device, so backup matters.

## Moving around the app

The section picker is the spinning card strip.

- Tap **Sections** to open it.
- Drag sideways to spin.
- The front card is the page you are on.
- Tap the front card, or release after dragging, to open that section.
- It collapses after opening so it does not cover the page.
- Scrolling the page also collapses it.
- On desktop, the top nav buttons work too.

Sections are: Today, Plan, Focus, Cards, Quiz, Library, Ask, Progress, Setup.

## First setup, one time

Go to **Setup**.

### Subjects and test dates

- Type a subject name, for example `Biology`.
- Pick the test date.
- Tap **Add**.
- Repeat for every subject.
- To change a name or date later, edit the box. It saves when you leave the box.
- The red **x** deletes that subject with its PDFs and cards on this device.
  Only tap it if you mean it.

A future test date matters. Without one, the plan has nothing to aim at.
If a test already passed, change the date to the next test.

### Daily time

- **Minutes per day:** honest amount. Start with 50 or 75, not fantasy 300.
  Study Deck makes 25-minute blocks, so 50 means about two blocks.
- **From / Until:** the window when study can happen, for example 16:00 to 21:00.
- Blocks are 25 minutes with 5-minute breaks.

### Busy times

Add school, work, football, church, anything that blocks time.

- Type activity name.
- Tick the days.
- Set start and end.
- Tap **Add**.
- Red **x** removes a busy time.

Example: School, Mon to Fri, 08:00 to 15:00. The plan will not put study
blocks inside school hours.

## Add your PDFs

Go to **Library**.

1. Pick the subject at the top.
2. Tap **Choose PDF** for one file, or **Choose several** for many.
3. If buttons act strange on Android, tap the plain file box below them.
4. Wait for the message saying it saved, with pages and sections.

What happens after import:

- Text is read in your browser.
- Original PDF is kept on this device.
- Text is split into sections using headings.
- Local flashcards are made automatically.
- Plan rebuilds using those sections.

Slide PDFs are handled properly now:
- Each slide becomes its own section, even sparse title-only slides.
- Bullets and columns are kept in reading order using slide geometry.
- Tables become readable rows plus searchable facts, for example
  "Mitochondria ATP yield is 36." Cards, quiz, search and Ask can use them.
- Image and diagram slides are sent to Gemini vision for reading (labels,
  captions, table cells inside images), up to 20 such slides per PDF.
  Progress shows during import and "Stop image reading" cancels that part.
  Typed text and tables are already saved locally if vision fails, is
  offline, or hits quota. Only those slide images go to Gemini; the PDF
  itself stays on this device.
- Very large PDFs over 40MB are refused. Split them first.

Good PDFs: lecture slides, typed notes, textbook chapters with real text.
Weak PDFs: scanned photos of every page. Vision can read up to 20 image
pages per PDF, the rest keep only their typed text (often none).

If Google Drive picker is greyed out: open the PDF in Google Drive app,
tap Share or Open in, choose Study Deck. This needs the app installed to
home screen. Shared PDFs land in your first subject, so check subject after.

Duplicate rule: same file name and page count in same subject is skipped.

### Buttons on each PDF

- **Make cards:** makes definition and fill-in cards from the text, no AI.
- **Fill-in blanks:** makes more cloze cards, where one word is blanked out.
- **AI cards:** asks AI for up to 12 cards from that PDF. Needs internet and
  a working AI key on the server. Review them, AI can be wrong.
- **Study guide:** opens readable text sections from that PDF.
- **Delete:** deletes PDF, its cards and its marks. Confirm first.

Tap Make cards once after import if you want more. Repeated taps only add
new questions, duplicates are skipped, but too many cards can bury you.
Your screenshot had 250 due cards. That is a lot. Do not keep generating
cards just because button exists. Review first, generate later.

## Today

**Today** is your home page each day.

- **Countdown:** days left to each test, or passed/TODAY.
- **Cards due:** flashcards ready for review now.
- **Review cards:** jumps to Cards.
- **Start focus:** jumps to Focus session setup.
- **Today blocks:** Morning, Afternoon, Evening study blocks with times.
- Tick a block checkbox when done. That saves progress and rebuilds plan.
- **Carried over:** missed blocks from past days, moved to free slots before
  the test if space exists. Tick when done, or tap **Focus** to start that
  block as a focus session.
- Warnings mean plan cannot fit everything. Add daily minutes, widen study
  window, remove busy time, or accept some sections will not fit.

Daily use: open Today, do first block, tick it, review due cards, repeat.

## Plan

**Plan** shows every day from today to your last test date.

Block types:

- **Learn:** read/study a new section.
- **Practice:** quiz yourself on a section already learned.
- **Review:** revisit weak or older sections and cards.
- **Test:** practice test near exam, then fix mistakes.
- **Setup:** placeholder, usually means subject has no PDF yet.

**Rebuild plan** recalculates after setup changes. It also rebuilds itself
when you tick blocks or change subjects, dates, busy times or daily minutes.

Plan logic in plain English: nearer tests and subjects with more unread
sections get more blocks. One block a day rotates subjects so one subject
does not starve the rest. Last day is practice test. Day before starts with
weak-topic review.

## Focus

**Focus** is a timed study session.

1. Pick subject, or leave Any due cards.
2. Set minutes. 25 is normal. Minimum 5.
3. Set quiz questions, 1 to 10.
4. Tap **Start session**.

Inside session:

- Timer counts down.
- **Pause / Resume** pauses timer.
- **Session notes:** jot what you learned. Saved with session when you finish.
- Due cards appear first. Tap **Show answer**, grade yourself honestly.
- After cards, quick quiz appears if questions exist.
- **Finish session** saves minutes, cards reviewed, quiz score and notes.
  If session came from a plan block, that block is marked done.

Focus works offline and without AI. Quiz inside Focus is local.

Important: timer reaching zero does not force-save. Tap Finish session.

## Cards

Cards are flashcards with spaced repetition. Spaced repetition means cards
you know come back later, cards you forget come back soon.

### Due queue

- **Due now:** review these today.
- **Overdue:** due more than a day ago. Do these first.
- **New:** never reviewed.
- **Saved for later:** not due yet. Leave them alone.

250 due does not mean do 250 in one sitting. Do 20 to 40 good reviews,
stop, come back later. Quality beats clearing number.

### Reviewing

1. Read question.
2. Say answer in your head before tapping.
3. Tap **Show answer**.
4. Grade honestly:
   - **Again:** you did not know it. Comes back in about 10 minutes, topic
     marked weak.
   - **Hard:** you barely got it. Shorter gap.
   - **Good:** normal correct. Gap grows.
   - **Easy:** too easy. Longer gap.
5. **Edit card** fixes bad question/answer.
6. **Delete** removes bad card.

Keyboard: Space shows answer, 1 Again, 2 Hard, 3 Good, 4 Easy.

### All cards

- Search box finds question, answer or topic text.
- Subject dropdown filters.
- **Shuffle review** picks one random matching card for quick practice.
  It does not change due dates.
- Delete in list removes that card.

### Add your own card

Type question, answer, pick subject, tap **Add card**. Your own cards are
often best because you write what teacher actually asks.

Good card: one fact, short answer.
Bad card: whole paragraph copied as answer.

## Quiz

**Quiz** is practice test.

1. Pick subject or All subjects.
2. Pick 5, 10 or 20 questions.
3. Leave **Build some questions from my notes too** ticked for more variety.
4. Tap **Start** for local quiz, no AI.
5. Tap an option. Correct answer highlights. Explanation shows.
6. Tap **Next** or **Finish**.
7. At end, **Retry wrong** repeats only missed questions.

Keyboard: 1 to 4 choose option, Enter goes next.

Local quiz questions come from cards and fill-in blanks from notes. Wrong
answers are saved and feed Progress weak topics.

**AI quiz** asks AI for 8 multiple-choice questions from PDF text. Needs
internet and working AI. Check explanations against notes. AI can invent
wrong options or wrong answer key, local quiz is safer.

If quiz says not enough cards or sentences: import PDF, tap Make cards,
then try again.

## Library and Study guide

Library is where PDFs live.

### Search your PDFs

In **Study guide (searchable text)**:

1. Type a phrase, for example `glycolysis`.
2. Tap **Search**.
3. Results show section title, page if known, matching snippets.
4. **Open section** opens full section text.

### Inside a section

- Read extracted text.
- Select text with finger/mouse, tap **Mark selected text** to highlight.
  Highlights save on device and show next time.
- **Bookmark** saves section shortcut at top of Library. Tap again to remove.
- **Make question from this** makes fill-in cards from that section.
- Bookmarks list has **Open** to jump back.

Extracted text may look messy if PDF layout is messy. That is PDF problem,
not your fault. Headings, tables and two-column pages extract worst.

## Ask

Ask has two tools.

### Explain / look up

Type question, for example `where does glycolysis occur?`

- **Search my notes:** local, no AI, no internet. Finds matching sentences
  from your PDFs. Best first step because answer comes from your material.
- **Explain with AI:** sends question and matching note text to AI server.
  Gives simple explanation. If AI fails, app falls back to note search results.

### Check my written answer

1. Put question in top box.
2. Type your answer in second box, or attach photo of handwritten answer.
3. **Check against my notes (no AI):** local keyword check. Shows about
  score out of 10, covered terms, missing terms, model sentences from notes.
  It is not a teacher mark. It only checks if key words appear.
4. **Check with AI / photo:** AI scores answer, says correct/missing/wrong,
  gives model answer. Photo checking needs Gemini vision and internet.

Use local check daily. Use AI check when answer is long or photo based.

## Progress

Progress shows:

- Plan blocks done out of total.
- Total cards.
- Quiz answers recorded.
- Weak topics under 70 percent, with accuracy bar.

Weak topics come from wrong quiz answers and Again card grades. If a topic
shows weak, go Library, open that section, read it, make your own cards,
then quiz again. Do not just stare at bar.

No weak topics yet usually means not enough quiz/card data, not perfection.

## Setup check-in

Setup has **Check-in for my agent** buttons for today's open block:

- **Missed today / Studied badly:** block stays undone and carries over.
- **Did well:** marks today's open block done.
- **Finished early:** reduces daily minutes by 25.
- **Need more time:** increases daily minutes by 25.

Use honestly. Planner can only help if inputs are true.

## Backup, restore, erase

Your data lives in this browser on this device. Clearing browser data,
losing phone, or using private mode can lose it. Backup is not optional.

In **Setup > Backup**:

- **Export JSON (with original PDFs):** downloads one backup file with
  settings, subjects, extracted text, cards, attempts, sessions, marks and
  original PDFs. Save it somewhere safe, Drive or Files.
- Import: tap file box, choose Study Deck `.json` backup. It replaces all
  data on device after confirmation. App saves snapshot first.
- **Undo last import:** restores snapshot from before last import.
- If you pick a PDF in backup box by mistake, app adds it to Library first
  subject instead of restoring. It tells you.
- **Erase all data:** wipes everything on device. Only after backup, or if
  you truly want fresh start.

Backup weekly, and before changing phone/browser. Big PDFs make big backup
files because originals are inside JSON.

## Offline and install

After first load, app shell, PDFs, cards, plan, focus, local quiz, search and
local answer check work offline. AI buttons need internet.

Install to home screen from browser menu for app-like use and PDF sharing.
Data is per browser. Chrome data and another browser data are separate.
Do not study in private/incognito mode, storage may vanish.

Tap storage persistence is requested by app, but browser can still clear
data under pressure. Backup still needed.

## AI vs local

Badge at top shows configured AI provider, for example `AI: AgentRouter` or
`AI: Gemini`. Badge means key exists on server. It does not prove that
provider answered last request. App tries AgentRouter first for text, then
Gemini fallback. Photo checks use Gemini.

AI helps with:

- AI cards from PDF.
- AI quiz.
- Explain with AI.
- Check written/photo answer.

Local, no AI:

- PDF import and text extraction.
- Plan and carried-over blocks.
- Make cards and fill-in blanks.
- Cards review and spaced repetition.
- Local quiz and retry wrong.
- Focus timer, notes, cards, quiz.
- Library search, guide, highlights, bookmarks.
- Search my notes.
- Check against my notes.
- Progress, backup, restore.

If AI says quota, rate limit, invalid key or providers failed, keep studying
locally. AI failure does not block plan, cards or quiz.

Privacy: PDFs stay on device for local tools. When you tap an AI button,
relevant extracted text, your question/answer, or photo is sent to server AI
provider. Do not send private documents through AI buttons if that matters.

## Recommended daily routine

Normal day, about 50 to 75 minutes:

1. Open **Today**. Check countdown and due cards.
2. Do first plan block in **Focus**, 25 minutes.
3. Tick block done, or finish focus session from block.
4. Review 20 to 40 due cards in **Cards**. Grade honestly.
5. Do second block if planned.
6. Take 10-question local **Quiz** for weakest subject.
7. Use **Ask > Search my notes** for anything quiz exposed.
8. Check **Progress** weak topics once, not ten times.
9. Stop. Tomorrow due cards will be fewer if you keep rhythm.

Exam in 2 days:

- Stop adding new PDFs unless essential.
- Cards due first, weak topics second.
- Quiz 20, retry wrong.
- Ask local check for written answers.
- Sleep. Tired brain grades Easy lies.

Exam tomorrow:

- Practice test, fix mistakes, review Again cards, read bookmarked sections.
- No giant new card generation. 250 new cards day before exam is panic, not study.

## Fix common problems

**Countdown says passed:** test date is past. Update subject date in Setup.

**No study days left:** all test dates passed or no future date. Add future date.

**Plan has placeholders:** subject has no PDF. Import PDF in Library, or
study manually and tick blocks.

**Warnings sections do not fit:** increase daily minutes, widen From/Until,
reduce busy times, move test date if wrong, or prioritise important sections.

**Cards due huge:** review in batches, delete bad cards, stop generating new
cards until due count falls. Again/Hard honestly, Easy only when truly easy.

**PDF no readable text:** fully scanned PDF and vision could not read it
(offline, quota, or over the 20 image-page cap). Re-import while online,
split the PDF, or add your own cards manually.

**AI button fails:** internet, quota, rate limit or invalid server key.
Use local tools. Badge alone does not prove provider works.

**Data missing:** wrong browser, private mode, cleared storage, or new device.
Restore latest JSON backup in Setup.

**Section picker covering page:** tap Sections to collapse, scroll page, or
open a section. Front card should match page showing.

## Limits to know

- One device/browser data store. No account sync.
- PDF extraction depends on PDF quality. Tables, scans and columns can break.
- Local cards are pattern-made. Some are weak. Edit or delete bad ones.
- Local answer check is keyword coverage, not understanding.
- AI can be wrong, rate-limited, or unavailable.
- Plan cannot create time. If minutes and free window are too small, warnings
  are telling truth.
- Backup file can be large with many PDFs.

## E2E test note

Tested with a small 3-page Biology PDF: import text extraction, sections,
local cards, cloze, plan, SRS grading, quiz, focus queue, search, local Ask
check, highlights/bookmarks data, progress stats, backup validate/roundtrip.
Live AI cards, quiz, explain and check answered through Gemini fallback while
AgentRouter returned invalid-key error. Local tools passed without AI.
