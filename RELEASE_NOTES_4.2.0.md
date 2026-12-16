# KeyFlow Next 4.2.0 — Library & Delivery

Baseline: complete 4.1.2 font-metrics hotfix source from this conversation. No schema, credential-storage, typing engine or existing practice mode changes; version metadata updated consistently. No prior source file removed.

## Application
- Correct malformed external AI batch slot mapping: a missing text is a failure in its own position, not a shift of subsequent valid texts. Reimport fills only incomplete positions. Existing valid/saved drafts are untouched.
- History-dependent Library filters are disabled until actual history is ready, instead of calling all texts unused while history is loading. Detailed history no longer shows fabricated zero values while loading. Late deletion does not redraw a different route. German imports use their actual selected layout, and German cards show DE.
- New: sort Library by title, shortest, last practiced or least completed. Default order unchanged. History sorts activate after the query completes.
- New: completed-passage filter, distinct from any practice attempt. Never practiced is explicitly scoped to recent available history; the existing 2,000-session history limit remains visible.
- New: export validated AI drafts to portable JSON. Includes text only after the user chooses Export; no provider settings, API credentials, diagnostics or keypress history. Invalid drafts excluded.
- Responsive Library toolbar, pager, batch action row and draft editor. No new renderer, effects or dependencies added to practice.

## Delivery
See docs/CIRCLECI_4.2.0.md. Existing GitHub Actions workflow byte-for-byte unchanged. No remote changes, builds or publications were performed while preparing this release.
