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

After release approval, publish the verified commit and its
`v<package version>` tag. Bootstrap `0.1.0` from the directory containing the
reviewed tarball using an npm account with access to the `@savytskyi` scope
and interactive 2FA. This first version establishes the package for trusted
publishing.

```sh
npm login --registry https://registry.npmjs.org --auth-type=web
npm whoami --registry https://registry.npmjs.org
npm publish ./savytskyi-charts-0.1.0.tgz --access public --registry https://registry.npmjs.org --ignore-scripts
npm view @savytskyi/charts@0.1.0 dist.integrity --registry https://registry.npmjs.org
```

## Subsequent releases

1. Develop and test locally, then merge Charts changes into `main`.
2. Commit the new package version and create a matching `v<version>` tag.
3. Run **Prepare Charts release** on that tag with **stage** enabled. Verify
   the workflow artifact and approve the staged version with npm 2FA.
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
