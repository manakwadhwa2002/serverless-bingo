---
name: verify
description: Run the full verification suite for an Expo / React Native (+ web) project - typecheck, unit/simulation tests, web export, optional live-network smoke test. Use before committing or declaring any change done.
---
Project-specific commands come from the **Project facts** section of `AGENTS.md`; the defaults below apply when a fact is missing.

Run from the repo root, in order, and stop at the first failure:
1. Typecheck — `npx tsc --noEmit`.
2. Tests — the project's test script (default `npm test`).
3. Web export, if the app targets web — the project's web build script (default `npx expo export -p web`). Confirm `dist/index.html` exists and that its script/asset URLs start with the configured base path (`expo.experiments.baseUrl` in app.json, if set).
4. Optional live smoke test, if the project defines one (needs real network; in a sandboxed agent session WebSockets may be blocked — run it unsandboxed).

Report each step's result with the relevant output lines. Never claim a step passed without running it.
