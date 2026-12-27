# Contributing to `vcdpa-drop`

Thank you for helping make Virginia privacy rights practical and private!

## Licensing Rules

- Code contributions are licensed under the **MIT License**.
- **Do not commit third-party non-commercial datasets** (such as `CC BY-NC-SA` broker directories) into this repository. Users import those files directly into their browser via the client-side CSV/JSON importer.
- Sample fixtures in `fixtures/` must use **synthetic data** and `.example` domains only.

## Architecture Principles

- **100% client-side, zero runtime dependencies:** Everything lives in `index.html`, `styles.css`, and `app.js` at the repository root — no backend, no build step, no external CDNs.
- **Strict CSP:** Keep `default-src 'none'`, `connect-src 'none'`, and `script-src 'self'` intact (no inline `<script>` tags or `on*=` attributes).

## Commit & PR Guidelines

- **Conventional Commits:** Use [Conventional Commits](https://www.conventionalcommits.org/) for all commit messages and pull request titles (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`, with optional scopes such as `feat(tracker):`, `fix(extension):`, or `docs(extension):`).
- **Thematic PRs:** Keep each pull request focused on a single theme or feature so changes are easy to review and revert. Direct pushes to `main` are disabled; PRs require passing `unit` and `e2e` checks.

## Running Tests

Requires Node 18+ (zero `npm` packages needed):

```bash
node --check app.js && node --test tests/*.test.mjs
```

## Updating Docs Screenshots & Walkthrough

Whenever UI changes affect the Generator, Tracker, Directory, or Imports views, regenerate `docs/screenshot-generator.png`, `docs/screenshot-tracker.png`, and `docs/walkthrough.gif` (requires Playwright Chrome and `ffmpeg`):

```bash
npm run docs:media
```
