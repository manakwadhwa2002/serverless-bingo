---
name: deploy-github-pages
description: Publish an Expo web export (or any static build in dist/) to GitHub Pages via the gh-pages branch. Use when the user asks to deploy or update the live web version.
---
Inputs (from `AGENTS.md` → Project facts, else derive): repo owner/name (`git remote get-url origin`), public URL `https://<owner>.github.io/<repo>/`, web build script.

1. Run the `verify` skill first; never deploy a failing build.
2. Base path: a project site is served under `/<repo>/`, so app.json needs `expo.experiments.baseUrl: "/<repo>"`. Check it matches the repo name.
3. Build the web export. For a single-page app, also copy `dist/index.html` to `dist/404.html` (deep-link fallback) and create an empty `dist/.nojekyll` (keeps `_expo/` folders). Use a post-build script if the project has one.
4. Deploy: `npx gh-pages -d dist --dotfiles` (or the project's deploy script). Pushing needs the user's git credentials; in a sandboxed session run it unsandboxed.
5. One-time GitHub settings (only the user can do this without a token): Settings → Pages → Source: "Deploy from a branch", `gh-pages` / root. **Private repos need a paid plan for Pages** — otherwise make the repo public.
6. Verify: `curl -sI <public URL>` returns 200 (first deploy can take 1–3 min).

Report the URL and whether it's live; if step 5 is pending, say exactly what the user must click.
