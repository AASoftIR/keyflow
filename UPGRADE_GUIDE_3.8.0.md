# Upgrade from 3.7

1. Export a Data Vault backup before replacing your source or installing a new binary. Preserve your existing application profile and wallet configuration. API credentials are not part of vault export.
2. Replace source using the `keyflow/` project root, including hidden `.github` files. Build with the existing Node 22 / Rust Tauri 2.12 Linux workflow. No new JavaScript runtime dependency was introduced.
3. Run `npm install` and `npm run check`. With Python Playwright and Chromium installed, run `npm run test:arena:browser` (`CHROMIUM` can override the executable; default `/usr/bin/chromium`). Run the previous highlight and typing browser regressions.
4. Launch a locally built AppImage. Open Arena; test daily Velocity in English and Persian, create a custom challenge, share and import its code, finish and time out separate runs, export a result card, close and reopen, verify history. Check normal practice has not consumed the challenge passage. Check AI generation with your own provider key and edit an existing draft to confirm separate identity.
5. Test long Persian passages and narrow, maximized and restored windows with the frame probe. Record input p95 and frame stalls rather than assuming performance improvements.
6. Follow `docs/PUBLIC_BETA_3.8.0.md` before publication. No files have been deployed by this source update.
