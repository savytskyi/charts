# Release review

The local candidate records the source's AGPL-3.0-only terms. The proposed MIT
release needs an explicit license grant covering the extracted originals and
all additions, including any rights affected by employer, contractor, vendor,
or upstream terms. Review the Chart engine lineage and prior ownership record
in Research's historical chart publication audit. Keep the third-party
notices and inspect the exact tarball before authorizing distribution.

Run `npm ci`, `npm test`, `npm run build:gallery` and `npm pack --dry-run`.
Install the resulting tarball into an independent React app and review the
browser behavior, package manifest, integrity and the asset list. The Release
workflow can prepare a review artifact. Its publication job requires a tagged
version, the explicit publish input, a manifest cleared for distribution and
approval through the `charts-public-release` environment.

For a public release, configure the GitHub environment with required
reviewers and authorize `release.yml` as the npm trusted publisher. Confirm
how the scoped package will be established if npm has no package settings for
it yet. Set the legal license and publish metadata only after the owner
approves. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Private Research deployment needs the exact approved package served through an
authorized registry and a clean production build. Keep the previous Research
release and its bundled frontend so the deployment can roll back atomically.
