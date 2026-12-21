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

For later versions, register the `savytskyi/charts` GitHub trusted publisher
on npm with workflow `release.yml` and environment `charts-public-release`.
Create the GitHub environment with required reviewers. Register the trusted
publisher when the next version is ready. npm expires new configurations
after two days without a successful publish. Enable staged publishing with
npm CLI 11.15.0 or later from the authenticated maintainer account.

```sh
npm trust github @savytskyi/charts --repo savytskyi/charts --file release.yml --env charts-public-release --allow-stage-publish --registry https://registry.npmjs.org
```

Use the workflow's **stage** input on a matching version tag to submit the
verified tarball through OIDC. Approve the staged version with npm 2FA after
review. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) ·
[npm staged publishing](https://docs.npmjs.com/staged-publishing/)

Check that the public registry reports the reviewed integrity, then create
the GitHub release for the tag. Research can then install the exact package
and verify clean builds from its lockfile.
