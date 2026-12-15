# KeyFlow Next 4.1.1 — Reading Studio CI/layout hotfix

## Reported failure
The supplied 4.1.0 GitHub Actions log failed in `tests/run-v41-reading-browser.py`: initial passage top was 446.59375 px, above the fixed 410 px desktop maximum. Font family, color, text-node shape and caret alignment checks preceding it passed. The workflow stopped before packaging and Serv00.

## Reproduction and correction
A deterministic scarce-content fixture keeps one original Persian level-3 passage (`fa-09`) while retaining the actual scheduler and English/German content. In local Chromium this reproduced the same assertion in 4.1.0 (438.59375 px), compared with 396.59375 px for an ordinary selection. The CI log alone does not prove the exact selected notice, but this establishes a real data-dependent layout defect.

Availability/replay/content-health notices are now rendered immediately below the passage, in an accessible status group referenced by the passage region. Desktop top spacing is slightly tighter. The original 410 px desktop and 460 px compact assertions remain unchanged; font readiness is awaited before measuring. No notices, features, or prior tests removed. The new short-pool invocation is added to the CI browser test step and uses the unmodified scheduler.

The patch release version is consistent across npm, Cargo and Tauri. The native HTTP user agent derives its version from Cargo. The older explicit version allowlist now includes 4.1.1. No dependencies or Serv00 deployment policy changed.

## Verification scope
See the packaged-source checks and browser reports in the companion verification files. Native AppImage compilation, remote CI and authenticated Serv00 uploads are not verified in this local environment. No public release or repository push performed.

## Upgrade
Replace the contents of the existing repo with the contents of `keyflow/` including `.github/`, preserving existing repository history and secrets. Use the same build workflow. Keep a Data Vault backup. A successful push to main/master runs the existing verified Serv00 upload stage; no GitHub artifact storage is introduced.
