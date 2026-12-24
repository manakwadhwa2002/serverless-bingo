---
name: deploy-web
description: Build the web app and publish it to GitHub Pages (gh-pages branch) at https://manakwadhwa2002.github.io/serverless-bingo/. Use when the user asks to deploy or update the live web version.
---
1. Run the run-tests skill first; do not deploy a failing build.
2. `npm run build:web` (expo export -p web; base path from app.json `experiments.baseUrl`). It also copies `dist/index.html` to `dist/404.html` and adds `.nojekyll`.
3. `npm run deploy:web` (uses the `gh-pages` package to push `dist/` to the `gh-pages` branch).
4. In the GitHub repo settings, Pages source must be "Deploy from a branch: gh-pages / root" (one-time).
5. Verify with `curl -sI https://manakwadhwa2002.github.io/serverless-bingo/` (may take 1–2 min).
If the repo name or GitHub user changes, update `experiments.baseUrl` in app.json and `PUBLIC_WEB_URL` in src/config.ts.
