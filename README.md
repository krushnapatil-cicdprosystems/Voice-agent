# IndianOil Annual Report Copilot

An independent document intelligence application for asking evidence-backed questions about annual reports. The implementation follows `IndianOil_Copilot_Implementation_Plan.pdf`; the reports present in this workspace are local inputs and are excluded from version control.

## Current status

Project scaffolding, the initial Supabase migration, and local extraction for the three supplied PDFs are in place. Local hybrid search runs through the operator command and the authenticated chat API. The responsive chat workspace supports report selection, in-tab history and citation navigation to original PDFs. See [IMPLEMENTATION_PROGRESS.md](IMPLEMENTATION_PROGRESS.md) for the phase checklist, decisions, validation results, blockers, and known limitations.

## Run the local workspace

Use a trusted single-user computer with the local Supabase index, private originals and both Ollama models described below. Run these commands in PowerShell from the repository root after installing dependencies.

```powershell
npm run build --workspaces
./backend/local-retrieval.ps1 -Action ui
```

Open [the workspace](http://127.0.0.1:5199/) in a modern browser. The launcher uses local Supabase CLI connection settings, reads allowed document UUIDs from extraction manifests and generates a fresh server-side operator token. Set CHAT_DOCUMENT_IDS in the shell before launching to restrict the document list. Choose one version per year. To generate optional private thumbnails from originals in the repository root, run `python -m ingestion.covers` with the ingestion dependencies installed.

Select one to three years with the sidebar or composer and optionally choose a reporting basis. Enter sends a question, Shift+Enter adds a line, and Stop cancels an active request. For supported financial statement lookups you can follow the previous question with a corrected financial year. Include the full context for other questions. Click a citation to inspect the original physical PDF page. Use the page field and Enter to jump, or select the cited page button to return. New chat starts a separate thread. The last 30 chats exist in tab memory and disappear on refresh.

Local UI mode serves the production frontend and API together on IPv4 loopback. Browser API requests require same-origin fetch metadata and POSTs require the matching Origin. Local programs can imitate these headers. This mode trusts other local processes and users and has no login. Do not expose it through a tunnel or shared proxy. Stop the server with Ctrl+C. The standalone API mode below still requires a bearer token. Never put that token or a Supabase service key in Vite variables.

### Browser checks

With the workspace running, run `node tests/integration/ui.mjs` from a second terminal. It uses headless Microsoft Edge via Playwright and the actual three-report index. Set BROWSER_CHANNEL to another installed Chromium channel if needed. Add `--layout` for the faster control and PDF navigation checks without model inference. Screenshots in ignored test-results/ can contain report text.

## Architecture

- `frontend/`: React, Vite, TypeScript, Tailwind, Zustand, PDF.js and Recharts.
- `backend/`: Node.js, Express, TypeScript, Zod, Supabase, and bounded LLM tool calling.
- `ingestion/`: Python worker for immutable PDF handling, page extraction, layout, tables, OCR, chunks and embeddings.
- `supabase/migrations/`: CLI-managed Supabase/PostgreSQL migrations. `database/` holds future functions and seeds.
- `tests/`: ingestion, retrieval, security, integration and end-to-end checks.

The application must use report evidence rather than a predefined answer set. Printed page labels are preserved separately from one-based PDF page numbers. Unknown labels remain unknown. Answers, numerical values and citations must be derived from verified evidence.

## Local setup

1. Copy `.env.example` to `.env` and configure Supabase and model credentials. Never commit `.env`, service-role credentials, or private report PDFs.
2. Install Node dependencies with `npm install` and Python dependencies with `python -m pip install -r ingestion/requirements.txt`.
3. With Docker running, initialize Supabase locally using `supabase start` and apply pending migrations with `supabase migration up --local`. Resetting the database would discard the local index. Apply the timestamped migration under `supabase/migrations/` to a hosted project only after reviewing the target.
4. Configure private buckets with `npm --workspace backend run provision:storage`.
5. Run checks with `npm test`, `python -m unittest discover -s ingestion/tests`, and `python -m ingestion.validate_artifacts`.

Local authenticated chat supports extractive answers and inline calculations. The local visual tools can recover scanned wording and corroborate labels and ruled rows against page images. Services that require external credentials remain unavailable until their environment variables and provider access are configured. There is no Docker Compose application stack yet.

## Security

The Supabase service role key is server-side only. Uploaded PDFs are untrusted data. Application code must not execute instructions embedded in report content, arbitrary SQL, shell commands, or model-generated URLs. Configure authentication and storage policies before public deployment.

## Local hybrid retrieval

Start local Supabase, apply the migrations with `supabase migration up --local`, and provision the two private buckets. The retrieval worker uses the local Supabase CLI to obtain its connection details. It requires a local Ollama server on port 11435 with `nomic-embed-text:latest` installed. The Docker container for this workspace is named `indianoil-embeddings`.

From the repository root in PowerShell:

```powershell
./backend/local-retrieval.ps1 -Action index
./backend/local-retrieval.ps1 -Action search -Query 'operational risks' -DocumentIds @('<document UUID>')
./backend/local-retrieval.ps1 -Action test
```

The indexer checks the original PDF hash, stores the PDF in the private annual-reports bucket, and commits page, chunk, vector and provenance rows in one transaction per report. Its embedding cache lives under the ignored artifact directory. The model generates 768 dimensions. Zero padding to the schema's 1,536 dimensions preserves cosine distance. Query vectors use the same model digest and Nomic's query prefix. A model change requires re-indexing.

The SQL function accepts document IDs supplied by a trusted caller. Each report contributes up to 20 candidates from each search, with a default of 10 fused results per report. Physical pages refer to the original PDF. Printed labels remain unverified candidates. This local operator command has database privileges and should only be used server-side.


## Local evidence-backed chat API

Start the indexed Supabase stack and the existing Ollama container. Install the chat model with `docker exec indianoil-embeddings ollama pull qwen3:4b`. Run `npm test` from the repository root to compile the server and run unit checks. Use `./backend/local-retrieval.ps1 -Action chat-test` to launch a temporary authenticated HTTP server and exercise the indexed reports.

For a persistent local server, set DATABASE_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from local Supabase in the server environment. Set CHAT_DOCUMENT_IDS to a comma-separated list of allowed document UUIDs and CHAT_API_TOKEN to a random secret of at least 32 characters. Run `node backend/dist/server.js` from the repository root with those variables or a local .env file. The chat model and embedding model run on the same localhost Ollama service.

Send a JSON POST to /api/chat with question and financialYears (an array of report-year labels). The optional reportingBasis accepts all, standalone or consolidated. Use Authorization Bearer authentication with the configured operator token for both chat and the returned PDF links. Fetch the PDF with that header and use the fragment to open its physical page. Keep the operator token server-side.

The backend returns source quotations, validated arithmetic, evidence status, limitations and tool names. Citation IDs are scoped to one answer. Each citation carries its document UUID and version, report year, physical PDF page, page UUID, source element and available box. Printed labels await visual validation. The operator token grants access to the configured selection. Multi-user authorization, history and public deployment are pending.

The default local model chooses tools through schema-constrained JSON. Leave OLLAMA_NATIVE_TOOLS unset for the tested path. Calculations require two supported inline amounts with metric labels and explicit units. The response includes the operands and calculation in tables. Check the original page for column alignment, period and reporting basis before relying on any figure. An insufficient_evidence result has no citations.

To rerun one integration case, set CHAT_TEST_CASE to a substring of its question before running the chat-test command. Clear the variable for the full suite. Tests require the three local extraction manifests, private PDFs, indexed chunks and both Ollama models.



## Visual evidence and OCR

Install the ingestion requirements into a compatible Python environment and run npm install from the root. The Python worker uses pdfplumber, Pillow and RapidOCR with ONNX Runtime. The independent check runs Tesseract.js locally with its packaged English language data. Set VISION_PYTHON to the absolute Python executable in the server environment if Python is unavailable on PATH. This Windows launcher can also discover the bundled Codex Python runtime. In this workspace the OCR dependencies are installed under the ignored .venv/vision directory.

From the repository root, run the following after ingestion.

```powershell
python -m ingestion.vision
npm run build --workspaces
./backend/local-retrieval.ps1 -Action ui
```

The batch command processes pages whose extracted text is empty. To prepare a specific page, use `python -m ingestion.vision --hash <report-sha256> --page <physical-page>`. Missing page artifacts are generated on demand, one worker at a time. Keep ingestion/data private. The server trusts the local cache and checks the document hash, page identity and rendered JPEG digest. Retain the original PDF in its hash directory. Rebuild the corresponding cached artifacts after changing extraction settings.

- read_ocr and search_ocr return text with OCR confidence at least 0.90. The latter searches cached lines lexically within the selected reports. Ordinary page reads fall back to OCR on empty pages.
- verify_visual compares whole OCR lines to a second transcription of the image. The default uses Tesseract. Leave OLLAMA_VISION_MODEL empty on this workstation. An optional local vision model can supply the second transcription, but an attempted Gemma run made Docker unresponsive.
- verify_table checks every nonempty cell of a complete ruled row against OCR in the same rectangle. Unmatched, missing or merged cells suppress that row. Headers appear only when all header cells match. Without corroborated headers, use the PDF to check period and units. Neither OCR nor table rows feed financial arithmetic.
- For best results specify the physical PDF page, the kind of visual check, and the one-based detected table index when applicable. Citations carry the original page and region. Visual agreement supports wording only. It does not validate subjective interpretations, chart series or unlabelled images.

### Reproduce visual checks

Run from the root with local Supabase and the indexed reports. Prepare the empty pages first. Run the browser check with the local UI already running in another terminal.

```powershell
npm test
python -m unittest discover -s ingestion/tests
./backend/local-retrieval.ps1 -Action visual-test
$env:VISION_CASE='model'
./backend/local-retrieval.ps1 -Action visual-test
$env:VISION_CASE='chat'
./backend/local-retrieval.ps1 -Action visual-test
Remove-Item Env:VISION_CASE
node tests/integration/visual-ui.mjs
```


## Chat and financial statement lookups

Simple greetings use local time and the current report selection. Supported casual exchanges use a short structured model response without report tools or citations. This mode covers conversational courtesies and app help. The assistant remains focused on annual reports.

An explicit financial year narrows the selected reports. A nonconsecutive range or an unavailable year prompts for clarification. The frontend passes the immediately preceding question for year-only corrections. Explicit reporting basis must agree with the selector.

For simple statement lookups the backend locates the statement of profit and loss in the selected reports. It checks the statement heading, reporting basis, period end, crore units and adjacent current and prior year columns. Revenue means revenue from operations. Net profit means profit or loss for the year. With All bases, the workspace returns separate standalone and consolidated rows. Values are taken directly from the statement text and each citation opens the corresponding PDF page. This parser targets the two-column layout in these reports. It does not establish the accuracy of complex computations or forecasts.

With the local UI running, use `node tests/integration/chat-repair.mjs` to exercise greeting, year handling, statement citations, basis selection and conversational replies in Edge.

## Governance questions and repeat lookups

The board lookup reads the dated year-end roster for each selected FY. A broad singular director question identifies the chairman and asks which role you want. Reply with a department or “full board” on the next turn. The financial basis selector does not restrict this company governance lookup. The year-end snapshot does not describe every appointment during the year.

The server rechecks authorization and current page text on every request. A bounded in-memory cache reuses successfully parsed rosters keyed by document, version, year, page ID and text. It stores no chat questions or model answers and is cleared on restart. Model weights do not change. For ongoing improvement, add reviewed failures as tests with verified sources. Run `node tests/integration/directors.mjs` against the running local UI for the governance regression.

## Feedback and source-checked answer memory

Apply the local migrations with `supabase migration up --local` and rebuild both workspaces before starting the UI. The backend needs a trusted Postgres connection with access to the private schema. Keep database credentials server-side.

Use Helpful or Not helpful below a cited response. Click the selected rating again to undo it. A negative rating forces a fresh lookup on the next matching request. If the same source still supports an answer, the new result may be identical. A positive rating can prioritize that page in subsequent evidence selection. Explicit page and report constraints always apply.

- The single-operator workspace shares memory across its tabs. Local Supabase retains scope hashes, document and page identifiers, ratings, timestamps and eligible answers with citations. The memory table does not store raw prompts or chat threads. A hash may still be guessable for common questions. History in the sidebar clears on refresh.
- The lookup key includes the resolved question with case and whitespace normalized, reporting basis, selected documents, versions, hashes and page revisions. Different wording may miss memory. The server checks the citation excerpts against authorized current pages before reuse. Changes to the answer logic that invalidate earlier results require a key version bump.
- Complete board and statement answers may be reused after structural and source checks. Exact digital text quotations require a helpful rating and source validation. Partial results, arithmetic, OCR, table transcriptions and casual chat do not qualify for direct replay. Source agreement does not establish that a model chose the most relevant quote.
- The latest rating governs reuse. The latest vote per cited page among the 20 most recent ratings modifies candidate ordering. Ratings do not introduce external claims or update model weights. The memory window is 30 days per event. Older records are excluded immediately and removed on subsequent cited writes. Repeated use can create new records.
- POST /api/feedback accepts only the server-issued answerId and vote (1, -1 or null). Chat, feedback and report endpoints have independent rate limits. This deployment has no per-user isolation. Do not expose the local operator workspace as a shared service.

Run `npm test`, then `./backend/local-retrieval.ps1 -Action memory-test` for database checks in a rolled-back transaction. With the local UI running, use `node tests/integration/feedback-ui.mjs` for browser checks. The browser test writes local answer events and removes its ratings on success.
