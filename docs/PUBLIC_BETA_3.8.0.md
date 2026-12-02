# Public beta release gate

The intended first audience is Linux English/Persian typists. Arena and ordinary practice should be usable without AI credentials. Do not market local challenge scores as verified online leaderboards or claim multilingual speech support on systems without voices.

## Required before publication
- [ ] Owner chooses a repository license and confirms rights to all bundled assets, text and third-party dependencies. The source does not yet include a project-wide license; dependency notices are not a substitute. Do not assume the project is open-source licensed by default.
- [ ] Generate dependency lockfiles from a clean known-good build and review/pin the resolved dependencies; audit dependency advisories. The inherited workflow currently generates lockfiles at build time. Verify code and dependency provenance.
- [ ] Build clean AppImage in GitHub Actions. Check artifact SHA256 and actual launch on supported Linux systems. Test KDE X11 and Wayland, WebKitGTK, GPU drivers, scaling, and minimum supported viewport. Run a 10-minute long-text session. Report input p95, frame p95 and stall counts on reference hardware, not simulated performance claims.
- [ ] Test real IndexedDB durability after application exit and crash; backup/restore existing profile, unfinished AI passages and Arena results; test disabled storage and full disk.
- [ ] Exercise real AI accounts (valid/invalid key, quota exhaustion, timeout, empty reasoning, cancellation, custom endpoint). Check wallet persistence and avoid logging secrets. AI prompts and personalization may be sent to the chosen provider; provider terms/privacy apply. Keep offline features usable if AI fails.
- [ ] Review privacy notice and consent for optional provider use; confirm no secrets, personal data or deployment tokens in Git history. Share codes include the chosen passage and title; export cards include metrics. Users choose what to share.
- [ ] Check accessibility (keyboard focus, reduced motion, contrast, font scaling, Persian shaping), voice fallback, first-run navigation, and actual upgrade from 3.7.
- [ ] Prepare installation instructions, reproducible bug report template, screenshots, support channel, and clear beta limitations. Publish only after release owner approves; signing/distribution policy is not yet configured.

## Distribution
The existing Serv00 deployment remains opt-in via repository secrets; without a token the build skips that upload. Public forks do not need the owner's deployment credentials. GitHub artifact storage quotas are not bypassed. Download/distribute the verified AppImage and checksum using the owner's selected release mechanism; no automatic GitHub public release is created here.
