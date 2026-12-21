# Release review

Charts is released under MIT with the third-party terms in `licenses/`.
Research is licensed under AGPL-3.0-only. Rebuild generated WASM and bindings
with the pinned Rust toolchain and wasm-bindgen when the Rust source or its
workspace metadata changes.

The **Prepare Charts release** workflow runs the package tests, builds the
gallery, installs the exact packed tarball in a fresh React app, runs the
browser smoke test, and saves the tarball and `pack.json`. Review the tarball
contents and SHA-512 integrity from that report before authorizing a release.
The separate **Check Charts** workflow also checks the Rust workspace and
regenerates WASM.

Repacking after a second clean npm build must produce the same bytes. The
workflow tests the resulting tarball in a fresh React installation before
uploading it. Use the existing `v0.1.0` tag and registry artifact to look up
the first release.

## Subsequent releases

1. Develop and test locally, then merge Charts changes into `main`.
2. Commit the new package version and create a matching `v<version>` tag.
3. Run **Prepare Charts release** on that tag with **stage** disabled and
   review the exact tarball. Run it again with **stage** enabled and supply
   the reviewed SHA-512 integrity from `pack.json`. The stage job checks
   the rebuilt tarball against that integrity before sending it to npm.
   Approve the staged version with npm 2FA.
4. Check registry integrity against the reviewed artifact, publish the GitHub
   release on the same tag, then update and verify pinned consumer lockfiles.

The first publish must exist before registering the npm trusted publisher.
Create the GitHub environment `charts-public-release` with required reviewers
and allow version tags to deploy to it. On npm, register the
`savytskyi/charts` GitHub trusted publisher for `release.yml` and that
environment with staged publishing permission only. Use npm CLI 11.15.0 or
later from an authenticated maintainer account.

```sh
npm trust github @savytskyi/charts --repo savytskyi/charts --file release.yml --env charts-public-release --allow-stage-publish --registry https://registry.npmjs.org
```

Register when the next version is ready. A new trusted publisher configuration
expires after two days without a successful publication. The workflow uses
GitHub OIDC for staging. Once it works, configure npm to require 2FA and
disallow publishing tokens.

[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) ·
[npm staged publishing](https://docs.npmjs.com/staged-publishing/)
