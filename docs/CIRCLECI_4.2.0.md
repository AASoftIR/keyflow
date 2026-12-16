# CircleCI 4.2.0: delivery and validation

## Build target and configuration
- `.circleci/config.yml` (2.1), native `ubuntu-2204:current` x86_64 machine executor, `large` resource class (check your plan/credits). The Ubuntu VM is the build baseline, not a new distro package. Only the existing EndeavourOS/Arch-compatible x86_64 AppImage target is packaged. No Windows/Android/deb/rpm target was added.
- Uses the existing `aasoft-delivery` context on `main` / `master`. The three delivery variables are read at run time: `SERV00_UPLOAD_URL`, `SERV00_UPLOAD_TOKEN`, `CI_RELEASE_GITHUB_TOKEN`. No embedded destination URL or token. Branch restriction intentionally protects delivery credentials; configure CircleCI context access restrictions as well.
- Node 22, native Tauri CLI 2.12.0, existing Rust exact-pinned stack, core checks, full existing GitHub browser test sequence plus new Library/AI test, existing AppImage runtime audit. `scripts/circleci/` contains all commands, not YAML heredocs. GitHub Actions untouched.

## Future run behavior
- Successful build stages exactly one AppImage and `SHA256SUMS.txt`. Both destinations receive these same files independently and concurrently, with 20-minute per-destination time bounds. Serv00 validates `ok`, returned repository, filename, bytes and SHA-256. GitHub uses the actual repository name, a unique `v4.2.0-circleci-<build>-<sha>` tag, a draft release, asset name/size checks, then a prerelease. It will not overwrite a published release. Failed delivery produces a visible warning and status for each destination, not a red build. A partially uploaded draft can remain on GitHub if its publication step fails. Whole-job cancellation/runtime limits still apply.
- `deliver=false` pipeline parameter disables successful delivery for a validation-only run. It does not disable failure diagnostics.
- Build failure: the complete build stdout/stderr is streamed to the console and a local file; the failure handler packages that file, selected host/tool diagnostics, available npm logs, exit code and run metadata, uploads compressed archive and checksum exclusively to Serv00. Context credentials are removed from the build subprocess and known secrets are redacted from diagnostics. No environment dump, no GitHub release logs, no CircleCI artifacts or workspace storage.
- Separate `collect-failure` job depends on failed/canceled/unauthorized/not_run build status. It queries CircleCI workflow jobs, v2 job details and v1.1 step metadata/output URLs, then packages all exposed output. If an existing `CIRCLE_TOKEN` is available it uses it; otherwise attempts public API access and reports unavailable private logs. No new token required by the build or added to context. API token is not forwarded to signed log URLs; signed URLs are omitted from persisted metadata. CircleCI may not expose private setup logs without API access, internal host/runner logs, logs lost before recording, config compilation failures before jobs exist, or output when the entire workflow is canceled or collector itself cannot start. Such coverage cannot be guaranteed. No real private API collection was tested.

## Validation before enabling cloud execution
From the extracted project root, with the official CLI available:

```sh
circleci config validate .circleci/config.yml
```

Local preparation had no CircleCI CLI (`command not found`) and DNS access to circleci.com/github.com failed. Therefore official validation and a cloud test of this exact source are NOT complete. The local YAML parse, script path/shape checks and mocked integration tests passed, but do not replace the CircleCI compiler. Once you choose to commit this source, a CircleCI cloud run with `deliver=false` can verify the native build without publishing successful output. No push, cloud trigger or publication was performed here.

## References
- https://circleci.com/docs/reference/configuration-reference/
- https://circleci.com/developer/machine/image/ubuntu-2204
- https://circleci.com/docs/guides/orchestrate/analyze-pipelines-during-an-incident/
- https://circleci.com/docs/guides/toolkit/how-to-use-the-circleci-local-cli/

The earlier MeshCenter pilot was consulted for machine/checkout/test organization, not copied verbatim: its artifact storage and additional platform targets do not apply to this project.
