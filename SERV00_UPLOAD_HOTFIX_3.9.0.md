# KeyFlow 3.9.0 — Serv00 CI hotfix

The original 3.9 workflow skipped Serv00 on every push because its condition required a manual dispatch. Successful pushes to main/master now upload automatically. Manual dispatch defaults to upload, but permits an explicit build-only run. Pull requests and failed builds cannot deploy. The deployment step fails if the token, AppImage, or SHA256SUMS.txt is missing, if the checksum is invalid, or if curl reports failure. The existing endpoint, bearer-token secret, metadata and AppImage-only packaging are preserved. GitHub artifact storage and automatic GitHub releases are not used.

No application source, dependency versions, or application version number changed. Replace the repository with the contents of the keyflow directory (including hidden .github files), retain repository secrets, and push to main/master. The AppImage must be rebuilt because the earlier run retained no downloadable artifact. The destination server must be configured with the intended access controls.

Validation: npm run check and python3 tests/serv00-upload-smoke.py. The latter executes the real upload shell block against a local mock curl, not Serv00. Live upload and remote CI are not run by this hotfix.
