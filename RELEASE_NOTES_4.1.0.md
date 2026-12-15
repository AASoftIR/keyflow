# KeyFlow Next 4.1.0 — Reading Studio

Base: exact `KeyFlow-Next-4.0.0-Liquid-Workspace-Source-Final.zip`. No files removed. Native application dependencies and Serv00 upload/receipt validation are unchanged. This is a source release, not an installed binary.

## Persian readability

- The 4.0 default `fontFamily('fa', 'System')` preferred Noto Naskh Arabic; an installed calligraphic face or fallback could render a poor training surface. 4.1 defaults to Vazirmatn, Noto Sans Arabic, Noto Sans Arabic UI, DejaVu Sans, Tahoma, Arial and system sans-serif. Naskh and user-imported fonts remain explicit choices. We cannot identify the precise face selected on the user's KDE machine from its screenshot alone.
- Bright default text (#e1e7ee), regular weight, natural shaping/ligatures and adjustable line spacing. Persian remains a single text node. The existing content-relative marker engine is retained, with explicit remeasurement on typography/disclosure changes. No font binaries or remote font assets are distributed. Install suitable fonts locally or import a licensed personal font.
- Practice > Aa · Text appearance: switch typeface, size and compact/balanced/airy line spacing without restarting the session. Restore readable text explicitly resets the selected language's font and spacing, passage scale and custom text color; it leaves history, timer and other settings intact.

## New reading workspace and features

- Compact header, quick actions, uncluttered metrics, unified next-key/last-error dock, grouped context strip, completion rail, and collapsible Options and Training details. Original IDs and handlers remain; controls have been relocated rather than removed. The user can still access all old settings, Arena, Lab, queue, AI and history routes.
- **Word Lens:** current word, upcoming word (wide layout), word number, and in-word progress calculated from grapheme-based boundaries. No split Persian letters, no new per-character DOM elements.
- **Saved practice setups:** save, overwrite by name, apply and delete up to twelve local profiles containing language, difficulty, exercise mode, length, timer, accuracy lock, accuracy goal and look-ahead. Applying intentionally starts a new passage; confirmation protects an active run. Arena fixed rules cannot be replaced by a saved setup. Included in existing safe-settings Data Vault export.
- **External batch exchange:** AI Studio builds a 1–10 passage JSON prompt for an external AI. Import the response into a durable, independently validated batch workspace; another import fills only pending/failed slots. Existing ready/saved drafts stay unchanged, and no internal API requests or provider substitutions are performed. Review each text before saving. Existing API-based batch mode is unchanged. Wrong language and duplicates are checked using existing validation. One active workspace at a time; discard it explicitly before switching between external and connected modes.

## Design decisions and limits

Revisited Liquid Glass docs, llms.txt, reference repository and prompts.chat. Retained the dependency-free local lens and the quiet/ultra/reduced-motion paths; new compact disclosures and restrained control feedback are compatible with those modes. The upstream React/WebGL2 stack is not embedded, and no claim of full live refraction is made. No animation or refraction is applied to the typing text. New interface labels remain mostly English, matching the previous partial localization.

## Verification

`npm run check`, new unit tests, Chromium reading workspace (mock persistence/native bridge), 3-language full practice plus Stats/Library mock browser test, and existing Arena browser test passed. The browser report records Noto Sans Arabic Regular as the actual platform font on this test host, one text node, current-index preservation, focus preservation, stable mistake-panel height, and a maximum measured alignment deviation of 0.016 CSS px in the live typography/resize test. The external import UI test returned 3/3 valid items after retrying only one, with attempts [1,2,1]. Screenshots are of the real loaded modules, not generated designs.

Not tested: native EndeavourOS/KDE WebKitGTK appearance and performance, installed fonts on user machine, live API credentials, real IndexedDB restart persistence in the new UI test, native Rust/AppImage compilation, remote CI and live Serv00 deployment. No publication or GitHub push performed. This version keeps automatic Serv00 upload on successful pushes and verifies the server receipt.
