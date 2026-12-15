# KeyFlow Next 3.8.0 — Arena

## Product features
- Daily Arena: three reproducible UTC-date disciplines, in English and Persian, with original versioned content, strict typing, fixed deadlines and local scoring. Velocity 45 seconds / 95% accuracy; Precision 90 seconds / 99%; Endurance 120 seconds / 97%. Daily selection uses a finite corpus (20 original passages) and can repeat on later dates. No internet, API account or leaderboard required.
- Challenge Workshop: create, import and share a bounded portable challenge containing a title, passage and fixed rules. AI drafts can also be used to create a custom challenge. Codes are data, not executable instructions; custom challenge IDs are not signatures or authentication.
- Local records: retry previous attempts, compare scores, review results. Partial runs receive a coverage-weighted score without marking regular practice passages used or earning ordinary progression. Record lookup and passport use the most recent 1,000 stored sessions.
- Skill Passport: precision, pace, rhythm and endurance accuracy from up to 20 distinct reliable completed ordinary passages, with minimum three evidence samples per skill and a direct training action. Targets are app goals, not standardized professional certifications.
- Result card: export a standalone static SVG with metrics, challenge ID and explicit self-reported label; no original passage, keystroke sequence or credentials.

## Reliability / efficiency
- Changed AI content gets a new identity instead of reusing practice history. Captured generation options, route/cancellation checks and counted optional copyedit calls reduce stale updates and unexpected retries. Per-route model discovery and bounded fallback remain provider dependent.
- Avoid duplicate key-hint and word-position writes; coalesce checkpoint timer scheduling; rolling burst calculation avoids per-key array slicing. These are source-level reductions in work, not measured native latency gains.
- Session-save errors are reported instead of silently succeeding when storage is unavailable.
- Existing English/Persian engine, AI providers, time trials and privacy-oriented vault remain. New Arena sessions do not consume ordinary fresh passages.
- Linux workflow adds Arena browser smoke and skips Serv00 upload when no deployment token is configured (still uploads for configured repositories).

## Validation
`npm run check` passed, including nine new regressions. Actual Chromium modules exercised desktop/480 px Arena navigation, custom share/import, strict lock, complete race, static SVG download, simulated remount using mock IndexedDB, Persian RTL entry. Browser navigation policy prevents testing a genuine secure origin in this environment; native bridge, audio and persistence are mocked. Native Rust build, live API requests, real IndexedDB restart, actual Linux window frame pacing, and newly modified CI workflow execution remain unverified. No claim of bug-free behavior or stable-release readiness.
