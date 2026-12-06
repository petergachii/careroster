# In-app document preview (1.2.4)

One viewer, `src/components/document-preview/document-preview.tsx`, is used wherever a stored file can be opened. Preview is the default action; Download stays available as a secondary action wherever it was before, under the same permissions.

## Where it's used

| Place | What |
|---|---|
| Employee profile → Documents, and My documents | Current documents and previous versions (`DocumentFileActions`) |
| Documents (expiry and compliance list) | Every row with a document on file |
| Imported documents (Migration Centre) | Shown on the employee's documents like any other |

Participants and houses don't store files yet. When they do, they use this component and the contract below; no other viewer should be added.

## Contract for a module that stores files

1. **A preview endpoint** (e.g. `GET /documents/<id>/preview`), answering `PreviewInfo` JSON (`lib/document-preview/load.ts`):
   - read the record **as the signed-in user** so RLS decides access, and answer 404 to anyone who can't see it;
   - record the view (`log_document_access` for employee documents);
   - create a short-lived signed link (5 minutes, inline) from the private bucket and return `{ url, expiresAt, fileName, mimeType, sizeBytes }` with `Cache-Control: no-store`;
   - `?refresh=1` renews an expired link without recording another view.
2. **The component**: `<DocumentPreview source={{ previewUrl, downloadUrl, title }} />`. Pass `downloadUrl` only where the person may download.

## How it works

- **Loading.** The browser fetches `PreviewInfo`, then reads the file straight from private storage with the signed link (no cookies, no referrer, not cached). Progress is real bytes. If storage says the link has expired, a new one is requested once.
- **Checks.** Before rendering, the first bytes must really be a PDF, PNG or JPG; a renamed file shows an error, not garbage.
- **PDFs** are rendered with PDF.js 6.5, self-hosted:
  - Pages are drawn only near the screen, and far-away pages free their memory. On a 300-page, 11.7 MB test file, 2–3 pages held pixels at any time.
  - Canvas resolution follows the screen (at most 2× and 16 MP a page).
  - A text layer makes text selectable and readable by screen readers.
- **Images** are shown from memory (an object URL that's released on close).
- **States:** loading (with %), opening, error with Try again (when retrying can help), signed out (Sign in), no access, empty file, password-protected, damaged, wrong type, and unsupported type (Download only).
- **Phone, tablet and desktop:** full screen on phones with a two-row toolbar and 44 px controls; a large dialog elsewhere. Keys: `+` / `-` zoom, `0` fit to width, Escape closes and returns focus.

## Viewer choice: PDF.js, not Adobe PDF Embed API

Adobe PDF Embed API was the initial candidate. Evaluated on 6 Dec 2026 against Adobe's current documentation:

| | Adobe PDF Embed API | PDF.js 6.5 (chosen) |
|---|---|---|
| Where the code runs | Adobe's script from Adobe's CDN, in CareRoster's pages | CareRoster's own origin (`/pdfjs/<version>/`) |
| Network calls | Validates the Client ID with Adobe's service and logs anonymous usage data to Adobe Analytics | None |
| Setup | A Client ID per domain (one domain each, so production, preview and local need separate IDs) | None |
| Content-Security-Policy | Must allow Adobe script, frame and connect origins | Unchanged; WebAssembly off, so no `wasm-unsafe-eval` |
| Offline / test environments | Blocked without a registered domain | Works everywhere, so it is testable in CI |
| Security record | Closed source | CVE-2024-4367 (code execution via fonts) fixed in 4.2.67; 6.x has no `eval` at all |

For police checks, WWCC and screening documents, running third-party code beside the file and depending on an outside service to display it was the deciding concern. PDF.js was also the only option that could be tested end to end here. If Adobe is wanted later, it would sit behind the same component (only `pdf-view.tsx` changes), with its Client ID per domain and CSP additions.

Hardening: no WebAssembly (`useWasm: false`; the JavaScript decoders are used), no XFA, no scripting (the sandbox isn't shipped), and images are capped at 64 megapixels. `scripts/copy-pdfjs-assets.mjs` copies the worker and data files per version, run before `dev` and `build`; they're cached for a year, and the folder is skipped by the session proxy.

## Audit

Each preview and download is recorded in `document_access_events` (who, which document, when, viewed or downloaded; repeats within a minute recorded once). Entries are append-only and readable with `audit.view`, and survive the document being deleted. People with `audit.view` see "Who opened it" under each document. Download links were not logged before 1.2.4.

## Tested

| What | Result |
|---|---|
| 300-page, 11.7 MB PDF | First page shown in 0.7–0.8 s; text layer; scroll to page 300; zoom 50–300%; 2–3 pages hold pixels |
| 2-page PDF, JPG (1600×1000), PNG | Shown and fitted to width at 390, 768 and 1280 px |
| Expired signed link | Renewed once without a second view being recorded; second expiry shows an error |
| Two tabs previewing different documents at once; open, close and reopen quickly | Each shows its own document; late responses from closed previews are ignored |
| Someone else's document, or an invalid ID | 404 from the endpoint; "doesn't exist or you don't have access" in the viewer |
| Signed out | Redirect to sign in (browser test) |
| Password-protected, damaged, renamed (HTML as .pdf), empty, unsupported type | Each shows its own message; Download where allowed |
| Accessibility | axe (WCAG 2.2 AA) found no violations in the open viewer at all three sizes |

Known limitations:
- PDF annotations, form fields and links aren't interactive; the page is shown as printed.
- There's no in-document search; the browser's find can't search across pages that aren't drawn.
- Files over 25 MB aren't previewed (the bucket allows 10 MB).
