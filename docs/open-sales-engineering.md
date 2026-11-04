# Open Sales Engineering website

The organization landing page lives in
[`sites/open-sales-engineering/`](../sites/open-sales-engineering/).
It is a standalone HTML/CSS site, not a replacement for the React application
in `apps/web`. Its artwork, screenshot, fonts, and license notices are local.
There is no JavaScript, package install, build step, analytics, or third-party
request when loading the page.

## Preview

Open `sites/open-sales-engineering/index.html` directly in a browser, or serve
the folder with Python's standard-library server from the repository root:

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory sites/open-sales-engineering
```

Visit <http://127.0.0.1:8080>. Stop the server with Ctrl+C.
The application server, PostgreSQL, and npm are not needed to preview the site.

## Publish

Upload the **contents** of `sites/open-sales-engineering/` to any static host.
Keep `index.html`, `styles.css`, and the entire `assets/` directory together.
All asset paths are relative, so hosting at a domain root or a subpath works
without configuration. No hosting or GitHub repository visibility is changed
by this site.

Open Field Engineer's repository is currently private. The page explicitly
notes that its project and documentation links require GitHub access. Update
that notice if the repository becomes public.

## Content and assets

The page introduces the Open Sales Engineering organization and spotlights
Open Field Engineer. Project descriptions come from the
[project README](../README.md). The project sunflower, screenshot, and MIT notice
are preserved from repository revision
`0fc596f375a2ae94ec806206b132f4513bbecbd8`. The site bundles:

- `assets/open-sales-engineering.svg` is the organization's font-independent
  monogram, used for the wordmark and favicon. It is bundled locally and does
  not depend on a branding repository or a font being installed.
- `assets/sunflower.svg` is the project's original
  [`apps/web/public/sunflower.svg`](../apps/web/public/sunflower.svg).
- `assets/workbench.png` is the original
  [`003-overview.png`](ui-evidence/screenshots/003-overview.png)
  from the project's UI evidence. It shows a synthetic sample workspace, not
  real customer data. The image links to its full-size local copy.
- The MIT notice is retained in
  [`assets/LICENSE-open-field-engineer.txt`](../sites/open-sales-engineering/assets/LICENSE-open-field-engineer.txt).
- Bricolage Grotesque Bold and Instrument Sans Regular are bundled unmodified
  in `assets/fonts/`. Their SIL Open Font License notices are retained in
  [`assets/fonts/licenses/`](../sites/open-sales-engineering/assets/fonts/licenses/).
  Keep these notices with redistributed fonts.

Edit copy in `index.html` and the palette, typography, and responsive layout in
`styles.css`. Navigation, project links, and the full-size screenshot work
without JavaScript, including when opened as a local file.

## Checks

The existing repository Playwright tooling includes a focused regression suite:

```sh
npm run test:browser -- tests/browser/website.spec.ts
```

This optional development check requires the repository's locked dependencies
and Playwright Chromium, but adds no dependencies to the website itself. It does
not require an application build or PostgreSQL. It checks direct-file, static
root, and static-subpath rendering with JavaScript disabled, local assets and
links, bundled fonts and license notices, keyboard navigation, and layouts from
320 to 1440 pixels wide. Page loads must not make external requests.
