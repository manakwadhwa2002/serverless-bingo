---
name: p2p-protocol-testing
description: Test a peer-to-peer / serverless multiplayer protocol - in-memory multi-peer simulations with honest and adversarial peers, plus live runs over real relays/networks and multi-client browser/device end-to-end tests. Use when changing networking, session/state-machine or fairness logic, or when a desync or cheating report comes in.
---
Where things live in this repo (transport, session, tests, smoke/e2e scripts) is listed in `AGENTS.md` → Project facts.

**1. Deterministic simulations (fast, every change)**
- Run every peer's state machine against an in-memory bus with a fake clock; the bus should support manual flush, reordering, duplication, per-recipient filtering (partitions/equivocation) and history replay (reconnects).
- Always assert *convergence*: all honest peers end in the same state (same seed/order/result).
- Cover: min/max player counts, reordered + duplicated delivery, a peer leaving mid-setup, a peer restarting and replaying history, late joiners.

**2. Adversarial cases (write the failing test first, then fix)**
- Impersonation / forged sender; replay across rooms/rounds; malformed or oversized payloads; spam (rate limits).
- Randomness manipulation: can any peer (incl. host or last revealer) bias or preview the outcome and then abort/redo? Every abort after secrets are sealed must have an attributable culprit with a cost.
- Equivocation: different messages to different peers.
- Claims/results: false, early, or "future" claims; cancelling a game in progress.
- Seat/lobby griefing: sybil identities, backdated timestamps.

**3. Live network**
- Run the project's smoke script (real peers over real relays) and report per-relay connectivity. Sandboxed agent sessions often block WebSockets — run unsandboxed.
- Multi-client e2e: drive ≥2 headless browsers (playwright-core with the system Chrome) and, if available, an Android device/emulator via adb, through create → join → play → result; assert every client shows the same result.

Report pass/fail counts with output; never mark something passing that you did not run.
