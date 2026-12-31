# Contributing

Open an issue or pull request with a minimal synthetic example. For rendering changes, include a screenshot or reproduction in the gallery.

After `npm ci`, run the same frontend checks as CI on Windows (Node.js 22.12.0) and Linux (Node.js 24).

```sh
npm run typecheck
npm test
npm run build:gallery
```

For browser coverage, run these additional commands in Bash on macOS or Linux. The script installs the npm tarball in a temporary React app and tests it in Chromium, including every playground example. It also checks the gallery when `dist-gallery/index.html` exists, so rebuild the gallery after edits.

```sh
npx playwright install chromium
bash scripts/test-pack.sh
```

See the [engine build guide](chart-engine/README.md) for Rust changes and the [release guide](docs/release.md) for package verification.

Read [AGENTS.md](AGENTS.md) for what belongs in this repository and what belongs in the applications that use it.

## Contribution licensing

By submitting original work for inclusion in this project, you confirm that you have the necessary rights to submit it and agree to license your contribution under the [MIT License](LICENSE).

You retain ownership of your original contribution.

Anyone, including MOVA.IO d.o.o., may use, modify, distribute, sublicense and incorporate contributions into commercial and proprietary products under the MIT License, including hosted services, unrelated applications and client projects. The applicable copyright and permission notices must be preserved as required by the MIT License.

Identify any third-party material in your contribution and provide its source, applicable license and required notices.
