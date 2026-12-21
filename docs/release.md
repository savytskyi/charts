# Release review

The candidate carries AGPL-3.0-only terms and has `private: true`. Record the
rightsholder grant for the original Charts source before applying MIT.
Preserve the third-party terms in `licenses/`. Research remains AGPL-3.0-only.
A change to the Rust workspace license metadata changes the WASM source stamp.
Rebuild with the pinned Rust toolchain and wasm-bindgen, then check the
generated bindings and WASM before creating the release candidate.

The **Prepare Charts release** workflow runs the package tests, builds the
gallery, installs the exact packed tarball in a fresh React app, runs the
browser smoke test, and saves the tarball and `pack.json`. Review the tarball
contents and SHA-512 integrity from that report before authorizing a release.
The separate **Check Charts** workflow also checks the Rust workspace and
regenerates WASM.

After license clearance and release approval, mark the manifest publishable,
tag the verified commit `v<package version>`, and prepare the artifact on
that tag. The npm registry currently has no `@savytskyi/charts` package.
Bootstrap `0.1.0` using an authenticated npm account with access to the
`@savytskyi` scope and interactive 2FA. Publish the exact reviewed tarball
with `npm publish ./savytskyi-charts-0.1.0.tgz --access public --registry https://registry.npmjs.org --ignore-scripts`.
This first version establishes the package for trusted publishing.

For later versions, register the `savytskyi/charts` GitHub trusted publisher
on npm with workflow `release.yml` and environment `charts-public-release`.
Allow staged publishing and set up required reviewers for that environment.
Use the workflow's **stage** input on a matching version tag to submit the
verified tarball through OIDC. Approve the staged version with npm 2FA after
review. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) ·
[npm staged publishing](https://docs.npmjs.com/staged-publishing/)

Check that the public registry reports the reviewed integrity, then create
the GitHub release for the tag. Research can then install the exact package
and verify clean builds from its lockfile.
