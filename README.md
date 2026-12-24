# Linyu Studio

Official studio website for [Linyu Studio](https://github.com/airongrong): local-first developer tools, interactive 3D web utilities, and automated visual/video workflows.

This repository is a static site. GitHub Pages can serve `index.html`, `styles.css`, and `app.js` from the repository root with no build step.

## Local preview

```sh
python3 -m http.server 8080
```

Then open [http://localhost:8080](http://localhost:8080).

## Enable GitHub Pages

1. Push this repository to `main`.
2. Open **Settings → Pages**.
3. Set **Source** to **GitHub Actions**.
4. The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys on every push to `main`.
5. After the workflow succeeds, the site is available at [https://airongrong.github.io](https://airongrong.github.io).

If Pages is still set to deploy from a branch, switch the source to GitHub Actions so the workflow can publish.

## Bind a custom domain later

1. Add a `CNAME` file at the repository root whose only contents are the hostname, for example `www.example.com`.
2. In **Settings → Pages**, enter the same custom domain and enable **Enforce HTTPS** after DNS is verified.
3. Point DNS at GitHub Pages:
   - Apex domain: `A` records to GitHub Pages addresses, or an `ALIAS`/`ANAME` if your DNS provider supports it.
   - `www` or another subdomain: a `CNAME` record to `airongrong.github.io`.
4. Wait for DNS to propagate, then confirm the custom domain in Pages settings.

Do not commit a `CNAME` file until the domain is ready. GitHub Pages uses that file as the live hostname.

## Contents

- `index.html` — studio homepage, product suite, LogLoom sandbox, and AI roadmap
- `styles.css` — layout and visual system
- `app.js` — navigation and the in-browser LogLoom sanitization sandbox
- `.nojekyll` — tells GitHub Pages to skip Jekyll processing
