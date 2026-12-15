# KeyFlow Next 4.1.2 — deterministic interface line metrics

Based on the complete 4.1.1 source. Fixes the Reading Studio browser regression in CI, which stopped before the native build/upload stages. The reported desktop passage top was 431.59375 px, above the unchanged 410 px maximum.

A local Chromium experiment using the actual app modules reproduced exactly 431.59375 px when the interface font was forced to Noto Sans Arabic (with the original passage typography unchanged). The header was 95.59375 px high and the metrics row 88 px high. Explicit line-height rules for header, controls, and metric values/labels bring those dimensions to 79.734375 and 57.609375 px, and the passage top to 385.34375 px. This demonstrates a matching reproduction, not inspection of the remote runner's font selection.

The existing 4.1.1 notice placement remains intact. All controls, passage font configuration, typing engine, user data schema, dependencies, native build settings, and Serv00 deployment policy are retained. The release version is advanced to 4.1.2 in package.json, Cargo.toml and tauri.conf.json.

The Reading Studio browser suite now explicitly runs with Noto Sans Arabic as the UI font in addition to the default font environment, with both normal and restricted Persian passage pools. Desktop <410 px and compact <460 px thresholds are unchanged. All four cases passed locally: desktop 385.34375 px and compact 439.21875 px; active typing index, caret geometry, typography controls, profiles, and external AI batch exchange were checked by the existing suite. The browser harness uses mocked native services and storage. The full npm run check suite passed locally. Remote CI, native AppImage compilation and actual Serv00 upload have not been performed for this version.
