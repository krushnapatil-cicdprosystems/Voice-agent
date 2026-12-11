# Implementation progress

Updated: 2026-12-11

The attached implementation plan is a proposed specification, not evidence of tested behavior. This file records only work and checks actually performed.

## Detailed checklist

### Phase 1 — Project initialization — production builds verified
- [x] Inspect workspace and plan; workspace initially contains three annual-report PDFs and no application source/configuration.
- [x] Establish monorepo folders, React/Vite and Express entry points, ignore rules, environment template and project documentation.
- [x] Install workspace dependencies and generate package-lock.json.
- [ ] Add container and CI configuration.
- [x] Validate both production builds.

### Phase 2 — Database configuration — validated on local Supabase
- [x] Add initial Supabase/PostgreSQL schema for reports, pages, sections, tables, images, chunks, provenance, jobs, conversations, citations and query logs using a CLI-generated timestamped migration.
- [x] Add pgvector and full-text/metadata indexes, RLS, private server-role grants and a server-side private-bucket provisioner.
- [x] Apply the migration to a configured Supabase instance and verify schema, RLS, grants and Storage buckets.
- [x] Add and run database and private Storage integration checks.

### Phase 3 — PDF ingestion — local text and table index validated
- [x] Implement immutable SHA-256-addressed report storage and duplicate detection.
- [x] Implement page extraction, separate physical pages and nullable printed-page candidates, tables, section signals, failure records and resumable JSON checkpoints.
- [x] Implement structure-aware text chunking with source metadata.
- [x] Add an artifact coverage/provenance validator and validate all supplied PDFs.
- [x] Add selective OCR with rendered page artifacts and line coordinates.
- [ ] Validate PyMuPDF/Docling and multimodal figure extraction.
- [x] Load all extracted pages, embed chunks and validate local Supabase provenance.
- [ ] Visually verify printed labels and table extraction against original pages.

### Phase 4 — Retrieval and API
- [x] Vector and full-text retrieval with per-report RRF.
- [x] Case-insensitive literal lookup over whitespace-normalized page text.
- [ ] Parent context expansion and broader punctuation normalization.
- [x] Express chat and PDF routes with request validation, operator authentication and rate limits.
- [ ] Per-user access policies, session history and SSE.
- [x] Dynamic, strictly validated AI tool registry and bounded orchestration.

### Phase 5 — Evidence and multimodal answering
- [x] Physical page and extracted table tools, deterministic inline decimal calculations, citation validation and evidence abstention.
- [x] Integrate OCR search, direct scan reads, independent image transcription and table row checks.
- [ ] Section navigation, chart semantics and verified table calculations.
- [x] Report-year selection, missing-year flags and private PDF links with physical page fragments.
- [ ] Validate cross-year periods, reporting basis, restatements and conflicting figures.

### Phase 6 — Frontend
- [x] Responsive chat, report and basis selection, in-tab history, clickable citations and PDF source viewer.
- [x] Browser smoke tests with live report data at desktop and phone viewport sizes.
- [ ] Upload and version management, persistent user history, streaming, structured table and chart views.

### Phase 7 — Evaluation and deployment
- [ ] Verified benchmark, unit/integration/security/e2e evaluation.
- [ ] Docker/Nginx/CI deployment, health checks, backups and operational documentation.

## Technical decisions

- Keep ingestion as a worker separate from the public API.
- Keep original documents immutable and address files by content hash.
- Track printed labels as nullable metadata; never infer them with a fixed page offset.
- Keep report files out of Git; the sample PDFs in the workspace are treated as private inputs.
- Use a portable `pdfplumber` fallback when PyMuPDF is unavailable, while retaining PyMuPDF as the planned primary extractor. Optional Docling enriches structure; missing optional packages are reported rather than silently claimed as processed.
- Use Supabase PostgreSQL with pgvector and full-text search, and keep privileged credentials server-side.

## Validation record

- Plan PDF: text extracted from all 16 pages.
- Runtime inspection: Python `pdfplumber` and `pypdf` are available in the bundled runtime; PyMuPDF, Docling, and pytest are absent. Supabase CLI 2.109.1 initialized the local project and generated the migration. Docker Desktop now runs with its WSL disk on D:.
- Ingestion: all three supplied reports processed with `pdfplumber_fallback`; 1,405/1,405 physical pages produced page artifacts, with zero page-level exceptions, 3,910 text/table chunks, and 33 empty-text pages flagged for visual review. Artifact validator reports `valid: true` with no provenance or coverage errors.
- Printed-page mapping: geometry-based isolated candidates recorded for 1,329 pages. These are not visually verified and must not yet be treated as citation-ready. Unknown labels remain null.
- Automated tests: `python -m unittest discover -s ingestion/tests -v` — 8 passed; `node --test tests/unit/*.test.mjs` — 3 passed. `python -m ingestion.validate_artifacts` — valid across all three report artifacts.
- Live database checks are tracked in the local validation section below. Selective OCR and line verification are recorded in the multimodal section below.

## Known limitations / blockers

- Hosted provider checks require credentials. Local embeddings run through Ollama.
- The initial fallback lacks Docling layout semantics. Selective OCR now runs separately from that initial extraction.
- Page labels are geometric candidates, not visually verified citations. Three detected tables have been spot-checked against rendered source pages.
- Both workspace builds passed after npm installed 449 packages. Vite emitted frontend/dist and TypeScript emitted backend/dist.
- No benchmark has been curated or scored. No accuracy, citation, latency or production-readiness target is claimed.



## Local validation

- Docker Desktop moved its WSL data disk to D:\DockerDesktopData\DockerDesktopWSL. Docker Engine 29.4.1 responded after the restart.
- Both production builds passed. The root npm test suite passed all three checks.
- On 2026-12-11 the local database reported migration 20261210144349 in its migration history.
- Live SQL checks passed for all 12 application tables. RLS was enabled, browser roles lacked SELECT, and service_role had SELECT. A probe row remained invisible to anon and authenticated even with temporary SELECT grants. The transaction was rolled back.
- Both annual-reports and report-images were provisioned as private. For each bucket, the service role uploaded and downloaded matching bytes, anonymous download was denied, the public URL failed, and the probe object was removed.
- Reproduce these checks with tests/integration/verify-local.ps1 against the running local stack.


### Hybrid retrieval validated locally

- Applied local migration 20261211063224. Indexing uses Nomic embeddings from a localhost-only Ollama container. The stored model digest identifies the vector space. The default hosted OpenAI model has not been exercised.
- The loader links each chunk through chunk_sources to its source page and stores original PDFs in the private annual-reports bucket. The integration suite downloaded all three originals and verified their SHA-256 hashes.

| Year | Pages | Embedded chunks | Excerpt page (rank) | Topic page (rank) |
| --- | ---: | ---: | --- | --- |
| 2022-23 | 478 | 1,393 | 160 (1) | 20 (3) |
| 2023-24 | 454 | 996 | 152 (1) | 20 (1) |
| 2024-25 | 473 | 1,521 | 158 (2) | 40 (1) |

The live PowerShell test command in README passed. All 1,405 page texts and 3,910 chunk source links were compared with extraction artifacts, including printed candidates and bounding boxes. Independent full-text and vector probes, RRF score checks, single-report scope and three results per year in a combined search passed. RRF uses 20 candidates per branch per report and k=60.

The initial test incorrectly required both branches to return every excerpt. For 2024-25 page 158, lexical rank 1 recovered the source while semantic search missed it in the first 20. The corrected test checks the fused result and exercises both branches separately. These probes cover a small sample. The 200-question evaluation remains outstanding.

Local nomic-embed-text produces 768-dimensional vectors padded with zeros to 1,536 for cosine similarity. The search client checks the active model digest. Original extraction limitations persist, including 33 pages with no text. Retrieval is available via the local operator command. Chat now uses the same retrieval service. See the evidence checks below.

## Local tool calling and evidence checks (2026-12-11)

### Implementation and decisions

- [x] Added authenticated POST /api/chat and GET /api/reports/:id/pdf. The server limits available years to configured document UUIDs and refuses missing or ambiguous versions. The service key stays on the server.
- [x] Connected Ollama qwen3:4b locally. Native tool mode exhausted the response budget without issuing a call in the initial trial. The default uses JSON schemas generated from the tool registry and validates each call with Zod. The model selects hybrid search, literal search, page, table or calculation tools. Limits include five planning turns, ten total tool calls, three searches and a 240-second request signal.
- [x] Ranked search excerpts by question terms and adjacent phrases. The model selects source sentence IDs for search results or exact excerpts for direct page reads. The server checks normalized text, page constraints and requested basis labels and constructs the response and citations. Unverified printed page labels remain null.
- [x] Added decimal.js arithmetic for sum, difference, ratio, growth, percentage points and comparison. Changes use current minus previous and ratios use current divided by previous. Growth uses two decimal places and requires a positive baseline. Unit conversion happens before arithmetic. Inline candidates let the model select amounts by ID after an initial trial failed to transcribe values. Operand checks require adjacent labels and units and reject ambiguous values, duplicates and incompatible currencies.
- [x] Added local HTTP integration tests and deterministic unit checks. Test fixtures supply prompts and expected terms only to the tests. The application has no report-specific answer catalogue.

### Remaining limits

- Exact quotation proves presence in extracted text. It cannot establish semantic relevance, accurate column order or correct visual extraction. The search trial exposed interleaved columns and extra excerpts can still include them. Responses flag extraction uncertainty. Image-only pages require OCR or vision.
- Inline operands require recognizable labels and explicit units. The model still chooses operands and their order. Complex table headings, fiscal periods, currency inference, standalone versus consolidated context and restatements need further checks. Reporting-basis filtering currently requires explicit labels in the excerpts. No audited financial accuracy claim.
- Local model inference is slow. One early run took about 11 seconds for planning and 35 seconds for selection. No performance target has been validated. Native Ollama tools, hosted models and concurrent users remain unverified.
- Operator credentials grant access to the configured reports. Keep them out of the browser. Frontend integration, user sessions, finer access controls, streaming and a representative accuracy benchmark remain open.

### Validation results (2026-12-11)

- `npm test` compiled the TypeScript backend and passed 9/9 unit tests. Cases include malformed calls, bounded execution, decimal arithmetic, numeric fragments, unsupported sources, invalid operand IDs, missing years, basis and page mismatches, wrong operations and table provenance. The latter scope and table checks use synthetic fixtures.
- `./backend/local-retrieval.ps1 -Action chat-test` passed 5/5 live cases with local Supabase and Ollama. The suite also checked missing authentication (401), malformed input (400) and an unavailable year (insufficient evidence).
- Direct page questions passed for 2022–23 physical page 20 (SAF partner), 2023–24 page 20 (racing fuel) and 2024–25 page 40 (risk policy). The authenticated private PDF downloads matched the three ingestion SHA-256 hashes.
- The 2022–23 page 32 calculation used read_pdf_page and calculate. Its total matched a separate BigInt sum parsed from the extraction artifact. The 2023–24 search without a page hint used search_documents and returned the requested category. After the initial failed search, phrase ranking recovered the complete sentence. A secondary excerpt still contained mixed columns.
- Each live citation was checked for document identity, excerpt presence in that physical page artifact, answer marker and PDF fragment. These smoke tests do not measure general answer quality or validate every page visually.
- The independent retrieval regression (`./backend/local-retrieval.ps1 -Action test`) passed for all three reports. It checked indexed pages, chunks and vectors, recovered topic evidence at ranks 1, 1 and 3 for 2023–24, 2024–25 and 2022–23 respectively, and returned three results per report for the combined query.


## Frontend and source viewer (2026-12-11)

### Implementation

- [x] React, TypeScript, Tailwind and Zustand workspace with a collapsible sidebar, mobile drawer, selectable financial years, reporting basis, new chats, cancellation, retry and loading states. Questions go to POST /api/chat. Test questions and expected terms are confined to the test suite.
- [x] Added GET /api/reports and private cover routes scoped to allowed indexed documents. Generated the three optional thumbnails from hash-matched local originals with ingestion/covers.py.
- [x] Rendered answers as text with clickable citation markers associated with matching document IDs and report years. The lazy-loaded React-PDF viewer uses the bundled PDF.js worker, a physical page field, previous and next, zoom, a source excerpt and a return-to-citation control.
- [x] Added an opt-in loopback UI launcher using the compiled frontend and same-origin Express routes. It keeps the operator token and Supabase credentials on the server. Standalone API mode retains bearer authentication.
- [x] Documented setup and browser tests in README.md. The original plan file was no longer at the Downloads path during this phase. Work followed the previously reviewed plan checklist and current frontend request.

### Validation

- Production frontend build and TypeScript backend build passed. Root npm test passed 9/9 tests.
- Edge via Playwright at 1366 × 850 and 390 × 844 showed the local workspace with three covers. The control checks switched the report count and reporting basis, opened an original from a report card, jumped to physical page 3 and confirmed that a direct API request without same-origin metadata was rejected.
- The live browser tests submitted one question per year through the chat interface. Each checked the selected request year, absence of a browser bearer header, answer text, returned year and physical page, matching PDF response, rendered page canvas, next page and return to citation. The tests exercised zoom and verified three in-tab threads.

| Report | Tested question topic | Physical PDF page | Live browser result |
| --- | --- | ---: | --- |
| 2022–23 | SAF joint venture partner | 20 | Passed |
| 2023–24 | FIM racing fuel name | 20 | Passed at mobile width |
| 2024–25 | Risk management policy | 40 | Passed |

### Limits and follow-up

- This single-user mode trusts local processes. Browser request checks cannot authenticate users on a shared computer. Do not publish the local server. Authentication, per-user authorization and a deployment review remain necessary.
- Tab memory keeps up to 30 threads. Year-only financial corrections can refer to the immediately preceding question. The viewer downloads the entire PDF, renders one page at a time and shows the cited excerpt separately. Visual citations now have region highlights. Selectable PDF text remains pending. Printed page labels can differ from physical page numbers.
- The viewport tests used desktop Edge emulation. Physical phones, other browser engines, arbitrary questions and comprehensive accessibility remain unverified. Previous extraction, accuracy and inference latency limits still apply.
- npm audit --omit=dev reported two high-severity findings in the existing Zod/OpenAI dependency chain. The proposed automatic fix changes the Zod major version. Migration and validation of the schema conversion path remain open. No forced dependency upgrade was applied.


## Multimodal retrieval and evidence verification (2026-12-11)

### Completed work and decisions

- [x] Added ingestion/vision.py for batch OCR on pages without text and on-demand processing of one physical page. It checks the source SHA-256 and records page dimensions, OCR boxes, scores, the rendered image digest, table geometry, cell text, independent OCR readings and missing cells. Private JPEG and JSON artifacts live under ingestion/data/<hash>/vision. The original PDFs and extraction artifacts are unchanged.
- [x] Added scoped read_ocr, search_ocr, verify_visual and verify_table tools. Each result carries the report version, Supabase page identity, physical page, element and geometry. Empty page reads use OCR. Searches over cached OCR lines are lexical and separate from the existing hybrid chunk index. No new schema or service-role access from the browser.
- [x] Applied a 0.90 RapidOCR threshold for eligible lines. The default visual check requires agreement with independent offline Tesseract transcription on the rendered image. Case and whitespace are normalized while punctuation, signs and numeric boundaries remain significant. The answer displays OCR uncertainty. Disagreement can yield insufficient evidence.
- [x] For ruled tables, compare the PDF text in each detected cell to OCR inside its rectangle. Exclude incomplete or conflicting rows. Headers and units remain unconfirmed when header checks fail. The same matching rules apply to direct table tools on indexed reports. Extractive answers retain the detected grid order. Explicit numeric table indices refer to detected tables on a physical page. Financial arithmetic excludes OCR and table operands.
- [x] Added original PDF highlights for cited line and row coordinates. The initial live table response included other rows as well as the requested one. Added filtering for explicitly named cells and a single-row browser regression check.

### Validation and scope

| Report | Empty pages processed | Pages with eligible OCR | Dual transcription sample | Table sample | Matched detected data rows |
| --- | ---: | ---: | --- | --- | ---: |
| 2022–23 | 11 | 10 | PDF 1 | PDF 159, grid 2 | 14 |
| 2023–24 | 11 | 11 | PDF 81 | PDF 60, grid 2 | 5 |
| 2024–25 | 11 | 11 | PDF 21 | PDF 54, grid 1 | 2 |

- All 33 originally empty pages produced artifacts. Physical page 3 of 2022–23 is a photograph with no eligible text. Inspection of the rendered page supported withholding a text answer.
- Three independent transcription checks passed using RapidOCR and Tesseract. Each test required a nonempty matched result with matching report and physical page. OCR search and direct page fallback ran against all three reports. Counts measure coverage, not character accuracy.
- Inspected one row in each original rendered grid and compared its values in the integration suite with the separate first-pass extraction. The 2022–23 grid covered the designation through tenure columns, leaving the adjacent serial number and name outside the detected region. The other two samples lacked fully matched headers. The counts above refer only to detected rows in these three tables.
- Frontend production build and backend TypeScript compilation passed. Backend unit checks passed 12/12 and Python ingestion tests passed 10/10. See README.md for reproduction commands.

### Operational findings and remaining limits

- Gemma 3 4B downloaded successfully but its first local image request did not complete. Docker and Supabase became unresponsive during that trial. Docker Desktop was restarted with approval and the model container resumed. The optional Ollama vision path remains unvalidated. The successful verification path uses independent OCR engines and the existing Qwen tool planner.
- Photo interpretation, nontextual chart series, inferred column meanings, cross-page tables and complex merged grids remain unsupported. Shared OCR failures are possible, especially on small type, irregular spacing and stylized headings. This is an English-language spot check, not an audited extraction benchmark.
- Local caches must remain trusted and private. The cache scan is intended for the local collection. Large installations need a background queue, a searchable OCR index and cache lifecycle controls. Missing pages require valid local Python dependencies and a matching local original. The existing production dependency audit findings remain open.

### Final live regression

- The final VISION_CASE=chat run passed all three reports. Qwen selected verify_table for each named-row question and the returned citation matched the requested report and physical page.
- The final Edge test passed both scenarios on 2022–23. The table check returned exactly one corroborated Chairman row on PDF page 159. The cover question used verify_visual and cited the independently matched title on physical page 1. Both highlights were visible in the PDF viewer. Screenshots are in the ignored test-results folder.


## Chat and statement-answer repair (2026-12-11)

- [x] Reproduced the conditions from the screenshots. All selected years previously remained in scope, OCR could outrank digital statements and greetings went through the report planner. A free-form greeting trial also exposed model commentary. The final implementation uses a local contextual welcome and a constrained reply field for common casual exchanges.
- [x] Validate consecutive financial years before retrieval, intersect explicit years with the selection and clarify invalid years. Accept a year correction for a supported preceding financial question. Route simple metrics to scoped statement rows. Check basis, year columns, statement end date, unit, signs and uniqueness. No amounts, page numbers or report answers are stored in the application logic.
- [x] Keep ordinary text queries away from arbitrary OCR selections. Block isolated numeric OCR fragments. An initial live page test produced no tool call, so explicit text-page requests now go straight to the page reader. Unscoped missing calls can fall back to hybrid retrieval.
- [x] Frontend build, backend build and 15/15 unit tests passed. The live Edge replay tested the screenshot sequence with all reports selected. The greeting took 261 ms and the first revenue lookup took 73 ms in that run. The invalid year prompt carried no citations. A year-only correction returned the requested profit figures. Thanks and a casual check-in returned conversational responses. These timings are observations from one local run.
- [x] Checked revenue and net profit against the statement rows for all three reports and both bases. The test verifies cited page artifacts and the current-period amount. The standalone revenue citation opened its original PDF. A consolidated-only FY shorthand query returned one citation.
- Remaining scope includes general conversational memory, additional statement layouts and unsupported complex financial queries. The direct statement path uses extracted text with structural checks. It makes no OCR corroboration claim. Model-generated replies still depend on Ollama availability and speed.
- [x] After the page-routing fix, the full live chat regression passed 5/5 cases covering three direct page questions, a verified calculation and hybrid search. The search case still includes a secondary mixed-column excerpt as previously documented.

## Director lookup and malformed year correction (2026-12-11)

- [x] Replaced generic keyword retrieval for supported director identity questions with a scoped year-end governance roster lookup. Verify date, roster structure, sequential numbering, count, distinct names and chairman. Clarify ambiguous roles and preserve the previous explicit year for one department or full-board follow-up. The financial basis selector does not exclude board pages.
- [x] Added bounded process-local reuse of parsed source data, keyed by report, version, year, page identity and text digest. Every request rechecks scope. No training on user prompts or unreviewed answers.
- [x] Detect oversized starting years and request confirmation before retrieval. Accept the corrected year for the preceding supported metric.
- [x] Backend build and 18/18 unit tests passed, including invalid rosters and cache invalidation. Edge replay passed the original question under both basis settings, a Finance follow-up, the page 155 link, typo clarification, corrected revenue and board listings for all three years.
- Limits include roles and layouts outside the recognized roster format, in-year role changes, and broader multi-turn references. Reuse improves consistency for validated board lookups only. Improving unrelated queries still requires evaluated retrieval or model changes.

## Feedback, verified answer memory and retrieval adaptation (2026-12-11)

### Completed

- [x] Created copilot_private.answer_events via migration 20261211113408. RLS is enabled. Local checks denied anonymous schema usage and authenticated browser reads. Local security advisors reported no issues. The local migration history matches the files.
- [x] Added server-issued answer IDs and authenticated POST /api/feedback with strict validation, document scope checks and one changeable rating per answer. Desktop and mobile controls support Helpful, Not helpful and undo. Uncited responses are excluded.
- [x] Scoped memory by resolved normalized question hash, reporting basis, authorized reports, versions, content hashes and page revisions. The server rechecks physical page, document and page IDs, year, version, citation marker and excerpt before reuse. Complete structured board and financial statement answers qualify automatically. Exact digital text responses additionally require a helpful rating. Partial, visual, OCR, calculation and casual responses cannot be replayed directly.
- [x] The most recent negative rating blocks replay until superseded or removed. Ratings adjust candidate passage order for repeated questions within the same scope. Each page receives a bounded adjustment from its latest rating among the last 20 rated events. Ratings cannot insert source text or override report access. A fresh lookup may confirm the original result.
- [x] Separated report, chat and feedback rate limits after a browser replay triggered HTTP 429. The rerun passed. README.md includes reproduction commands and retention details.

### Validation

- Both workspace builds passed. Root unit suite passed 21/21.
- Local database integration passed independently for FY 2022–23, 2023–24 and 2024–25. Tested statement and board reuse, rejection of a deliberately mismatched citation, repeat voting, negative feedback, reversal, unauthorized scope, source revision invalidation and actual passage ranking changes using database ratings. All fixture changes rolled back.
- Headless Edge exercised desktop and 390-pixel mobile layouts. Verified negative feedback forced the statement reader, undo restored reuse, and a helpful FY 2023–24 page quotation survived reload and returned with zero retrieval rounds after source checks. Browser test events remain subject to normal expiry. Final database check showed zero active test ratings.

### Limits and decisions

- This is retrieval adaptation in one trusted operator workspace. No model weights were changed. Ratings are shared locally. Per-user access boundaries, abuse controls for public deployment and reviewed correction workflows remain open.
- Raw questions and chat threads are excluded from the table. Eligible answer text, citations, hashes and event metadata persist. Events expire from consideration after 30 days and are pruned on later cited writes. No background deletion job is installed.
- The tests establish reuse, invalidation and changes in ranking. They do not establish an accuracy gain on an unseen benchmark. Paraphrases may miss memory. Correct source attribution cannot establish semantic relevance by itself.
