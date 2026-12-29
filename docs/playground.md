# Playground hosting

The playground for https://charts.savytskyi.com/ is a static site. Build it with
Node.js 22.12 or newer (CI uses 24).

```sh
npm ci && npm run build:gallery
```

Serve `dist-gallery/` at the domain root. No Node process or rewrite rule is
needed because examples use URL fragments. The npm package is a separate build
in `dist/` and does not include the site.

- Serve `.wasm` files as `application/wasm`.
- Files in `/assets/` have content hashes. Send
  `Cache-Control: public, max-age=31536000, immutable`.
- Send `Cache-Control: no-cache` for `index.html`, `favicon.svg` and
  `social-preview.png` so browsers revalidate them.
- Keep the previous `/assets/` files for a while after a deploy. Open pages load
  example code on demand and may still request them.

For nginx, with its standard `mime.types` (1.21.0 or newer includes WASM):

```nginx
server {
  server_name charts.savytskyi.com;
  root /srv/charts/dist-gallery;

  location / {
    add_header Cache-Control "no-cache";
    try_files $uri $uri/ =404;
  }
  location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }
}
```

Copy buttons need HTTPS or localhost. The canonical URL and link preview in
`index.html` are fixed to the production domain.

After an npm release, run `bash scripts/test-pack.sh <published tarball>` and
update `PUBLISHED` in `src/gallery/examples.ts`.

Run `npm run screenshots -- social-preview` after changing the linked example,
then rebuild. `bash scripts/test-pack.sh` checks the built site and runs every
example from the packed npm tarball.
