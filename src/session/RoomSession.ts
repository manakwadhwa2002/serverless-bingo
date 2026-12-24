import { TIMING } from '../config';
import { Card, completedLines, completionIndex, GridSize, isValidCard, maxNumber, randomCard, suggestNumber } from '../engine/card';
import { cardCommitFor, combineSeeds, commitFor, commitSetHash, deriveRound, DerivedRound, RoundSettings, tieBreak } from '../engine/fairness';
import { hexToBytes, sha256Hex } from '../engine/hash';
import { Envelope, MAX_PLAYERS, Message, MIN_PLAYERS, parseEnvelope, PROTOCOL_VERSION, RosterPlayer, rosterHash } from '../engine/protocol';
import { HashRng } from '../engine/rng';
import { Cut, deriveTurns, ownerOf, TurnState } from '../engine/turns';
import type { Transport } from '../net/transport';

export type RoundPhase = 'committing' | 'revealing' | 'countdown' | 'playing' | 'finished' | 'aborted';

type RosterMsg = Extract<Message, { t: 'roster' }>;
type GameMsg = Extract<Message, { t: 'call' | 'skip' | 'bingo' | 'resign' }>;

export interface PeerInfo {
  pk: string;
  name: string;
  lastSeen: number;
  left: boolean;
  joinedAt: number;
  /** Signed timestamp of the latest hello/leave, to order presence updates. */
  presenceTs: number;
}

export interface RoundResult {
  /** The single winner, or null if nobody could win (everyone else left, etc.). */
  winner: string | null;
  reason: 'single' | 'caller' | 'random' | 'lastStanding' | 'none';
  /** Everyone whose card completed on the winning cut. */
  tied: string[];
  /** Index into the cut sequence of the winning cut, and who cut it. */
  index: number;
  caller: string | null;
  n: number | null;
}

export interface RoundState {
  round: number;
  players: RosterPlayer[];
  settings: RoundSettings;
  removed: string[];
  rh: string;
  rosterAt: number;
  /** commits[pk] = "seedCommit:cardCommit" */
  commits: Record<string, string>;
  reveals: Record<string, string>;
  ch?: string;
  commitsDoneAt?: number;
  derived?: DerivedRound;
  /** Local time the first turn opens. */
  startAt?: number;
  // ---- game (turn-based) state, all derived from signed messages
  calls: Record<number, Record<number, number>>;
  skips: Record<number, number>;
  /** Players who resigned or were disqualified. */
  out: Set<string>;
  disqualified: Set<string>;
  claims: Record<string, number[]>;
  validClaims: Record<string, number>;
  firstValidClaimAt?: number;
  slotOpenedAt: Record<number, number>;
  turns?: TurnState;
  pendingGame: { sender: string; msg: GameMsg }[];
  finished?: RoundResult;
  aborted?: { reason: string; blame: string[]; tentative?: boolean };
  heldReveals: { sender: string; msg: Extract<Message, { t: 'reveal' }> }[];
  warnings: string[];
}

/** Per-round secrets (seed, card, salt) persisted so an app restart can still reveal/claim. */
export interface SeedStore {
  get(round: number): string | undefined;
  set(round: number, value: string): void;
}

interface MySecrets {
  seed: string;
  salt: string;
  /** Row-major grid. While arranging, 0 = an empty box; once ready it's a full permutation of 1..n². */
  cells: number[];
  ready: boolean;
}

/** A grid being filled in: right length, each number 1..n² at most once, 0 for empty boxes. */
function isDraftCard(size: GridSize, cells: unknown): cells is number[] {
  if (!Array.isArray(cells) || cells.length !== maxNumber(size)) return false;
  const seen = new Set<number>();
  for (const n of cells) {
    if (n === 0) continue;
    if (!Number.isInteger(n) || n < 1 || n > maxNumber(size) || seen.has(n)) return false;
    seen.add(n);
  }
  return true;
}

export interface SessionOptions {
  transport: Transport;
  roomId: string;
  hostPk: string;
  name: string;
  newSeedHex: () => string;
  now?: () => number;
  seeds?: SeedStore;
  /** Practice mode allows a host to start alone (bots join via the same protocol). */
  minPlayers?: number;
  /** Lock in the (random or stored) card immediately when a round starts: bots and tests. */
  autoReady?: boolean;
}

export interface SessionView {
  me: string;
  isHost: boolean;
  hostPk: string;
  hostOnline: boolean;
  /** Time since this session connected (used to decide when "host not found" is final). */
  msSinceOpen: number;
  /** The host's latest presence message is a "leave": they closed the game. */
  hostLeft: boolean;
  /** The host runs an app version this client can't talk to. */
  versionMismatch: boolean;
  peers: PeerInfo[];
  round?: RoundState;
  phase: RoundPhase | 'lobby';
  inRound: boolean;
  myCard?: Card;
  myReady: boolean;
  msToAutoReady: number;
  msToStart: number;
  /** Numbers cut so far, in order. */
  cuts: Cut[];
  cutSet: ReadonlySet<number>;
  turnOrder: string[];
  currentCaller: string | null;
  myTurn: boolean;
  msLeftInTurn: number;
  myLines: number[][];
  result?: RoundResult;
  relays: { connected: number; total: number; synced?: boolean };
  /** Set when the host was caught cheating; the room is over. */
  hostCheated: string | null;
  banned: string[];
  redeals: number;
  notices: string[];
  nameOf: (pk: string) => string;
}

const RATE_WINDOW_MS = 10000;
const RATE_MAX = 60;
const MAX_PEERS = 64;
const EMPTY_SET: ReadonlySet<number> = new Set();

export class RoomSession {
  readonly me: string;
  readonly roomId: string;
  readonly hostPk: string;
  private name: string;
  private transport: Transport;
  private now: () => number;
  private newSeedHex: () => string;
  private seeds: SeedStore;
  private minPlayers: number;
  private autoReady: boolean;

  peers = new Map<string, PeerInfo>();
  rounds = new Map<number, RoundState>();
  currentRound = 0;
  private bufferedRosters: { msg: RosterMsg; at: number }[] = [];
  private buffered = new Map<number, { sender: string; msg: Message }[]>();
  private rate = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private unsub: () => void;
  private lastHello = -Infinity;
  private lastRebroadcast = -Infinity;
  private lastHostAction = -Infinity;
  private closed = false;
  private kicked = new Set<string>();
  private secrets = new Map<number, MySecrets>();
  private outbox = new Map<number, Map<string, Message>>();
  private skipSent = new Set<string>();
  /** Players caught cheating or stalling after secrets were sealed. Out for the rest of the room. */
  banned = new Set<string>();
  hostCheated: string | null = null;
  /** Set when the host's messages can't be parsed: different app versions. */
  versionMismatch = false;
  redeals = 0;
  notices: string[] = [];
  private lastPrune = 0;
  lastSettings: RoundSettings | null = null;
  /** Player cap the host chose for the first game; "Play again" reuses it. */
  lastCap: number = MAX_PLAYERS;
  private openedAt: number;

  constructor(opts: SessionOptions) {
    this.transport = opts.transport;
    this.me = opts.transport.selfPk;
    this.roomId = opts.roomId;
    this.hostPk = opts.hostPk;
    this.name = opts.name;
    this.now = opts.now ?? Date.now;
    this.newSeedHex = opts.newSeedHex;
    const mem = new Map<number, string>();
    this.seeds = opts.seeds ?? { get: (r) => mem.get(r), set: (r, s) => void mem.set(r, s) };
    this.minPlayers = opts.minPlayers ?? MIN_PLAYERS;
    this.autoReady = !!opts.autoReady;
    this.openedAt = this.now();
    this.unsub = this.transport.subscribe((sender, raw, ts) => this.receive(sender, raw, ts));
    this.sendHello();
  }

  get isHost() {
    return this.me === this.hostPk;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const l of this.listeners) l();
  }

  private send(m: Message, replaceKey: string): Promise<void> {
    if (this.closed) return Promise.resolve();
    const env: Envelope = { v: PROTOCOL_VERSION, room: this.roomId, m };
    return this.transport.publish(env, replaceKey);
  }

  /** Send a round message and remember it for periodic re-broadcast. */
  private sendGame(m: Message & { round: number }, replaceKey: string) {
    let box = this.outbox.get(m.round);
    if (!box) this.outbox.set(m.round, (box = new Map()));
    box.set(replaceKey, m);
    return this.send(m, replaceKey);
  }

  private sendHello() {
    this.lastHello = this.now();
    this.send({ t: 'hello', name: this.name }, 'presence');
  }

  // ---------------------------------------------------------------- inbound

  /** Every inbound message goes through here. Nothing from the network is trusted. */
  receive(sender: string, raw: unknown, ts?: number) {
    if (this.closed) return;
    const now = this.now();
    const tsMs = typeof ts === 'number' && Number.isFinite(ts) ? Math.min(ts, now) : now;
    const msg = parseEnvelope(raw, this.roomId);
    if (!msg) {
      // A message for this room from the host that we can't understand means the host runs a newer
      // (or older) version of the app: tell the player instead of silently waiting forever.
      const e = raw as any;
      if (sender === this.hostPk && e && typeof e === 'object' && e.room === this.roomId && !this.versionMismatch) {
        this.versionMismatch = true;
        this.changed();
      }
      return;
    }
    // Stale history (old rounds replayed by relays) is dropped without counting toward rate limits.
    if ('round' in msg && msg.round < this.currentRound - 1) return;
    if (sender !== this.me && !this.allow(sender, now)) return;
    const peer = this.peers.get(sender);
    if (peer) peer.lastSeen = Math.max(peer.lastSeen, tsMs);
    switch (msg.t) {
      case 'hello':
        if (!peer) {
          if (this.peers.size >= MAX_PEERS) this.prunePeers(now, true);
          if (this.peers.size >= MAX_PEERS) return;
          // Seat order uses *local* arrival time: a backdated signature can't jump the queue.
          this.peers.set(sender, { pk: sender, name: msg.name, lastSeen: tsMs, left: false, joinedAt: now, presenceTs: tsMs });
        } else {
          peer.name = msg.name;
          if (tsMs >= peer.presenceTs) {
            peer.presenceTs = tsMs;
            peer.left = false;
          }
        }
        break;
      case 'leave':
        // Ignore a replayed old "leave" that predates the player's latest hello.
        if (peer && tsMs >= peer.presenceTs) {
          peer.presenceTs = tsMs;
          peer.left = true;
        } else if (!peer && sender === this.hostPk) {
          // The host's "leave" replaces their last heartbeat on relays, so a guest opening the link later
          // may only ever see the leave: remember it, so the guest is told the host has left.
          this.peers.set(sender, { pk: sender, name: 'The host', lastSeen: tsMs, left: true, joinedAt: now, presenceTs: tsMs });
        }
        break;
      case 'roster':
        this.onRoster(sender, msg, now);
        break;
      default:
        this.onRoundMessage(sender, msg);
    }
    this.changed();
  }

  private allow(sender: string, now: number): boolean {
    const list = (this.rate.get(sender) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    if (list.length >= RATE_MAX) {
      this.rate.set(sender, list);
      return false;
    }
    list.push(now);
    this.rate.set(sender, list);
    return true;
  }

  private onRoster(sender: string, msg: RosterMsg, now: number) {
    if (sender !== this.hostPk) return; // only the host named in the invite may set rosters
    if (this.hostCheated) return;
    if (!msg.players.some((p) => p.pk === this.hostPk)) return; // host always plays
    if (msg.round < this.currentRound) return;
    const rh = rosterHash(msg, this.roomId, sha256Hex);
    if (msg.round === this.currentRound) {
      const cur = this.rounds.get(msg.round)!;
      if (rh !== cur.rh && !cur.derived && !cur.aborted) {
        this.abortRound(cur, 'The host sent two different line-ups for the same round.', [this.hostPk]);
      }
      return;
    }
    const buffered = this.bufferedRosters.find((b) => b.msg.round === msg.round);
    if (buffered) {
      if (rosterHash(buffered.msg, this.roomId, sha256Hex) !== rh) {
        this.bufferedRosters = this.bufferedRosters.filter((b) => b !== buffered);
        this.markHostCheated('The host sent two different line-ups for the same round.');
      }
      return;
    }
    this.bufferedRosters.push({ msg, at: now });
    this.bufferedRosters.sort((a, b) => a.msg.round - b.msg.round);
    this.applyBufferedRosters();
  }

  /**
   * Aborting after secrets were sealed is the only way to "re-roll" a round, so every such abort
   * must name someone, and that someone loses their seat for the rest of this room. If the host
   * is to blame, the room ends for good — a host must never get a second deal.
   */
  private abortRound(rs: RoundState, reason: string, blame: string[], tentative = false) {
    if (rs.derived || rs.finished) return;
    if (rs.aborted && !rs.aborted.tentative) return;
    rs.aborted = { reason, blame, tentative };
    if (!rs.ch) return; // nothing was sealed yet; nobody could have learned anything
    this.redeals++;
    for (const pk of blame) this.banned.add(pk);
    if (blame.includes(this.hostPk)) this.markHostCheated(reason);
  }

  private markHostCheated(reason: string) {
    if (this.hostCheated) return;
    this.hostCheated = reason;
    this.bufferedRosters = [];
  }

  /**
   * A new round may only replace the current one when that cannot be used to escape a result:
   * - any time before the seed is known by anyone (committing), or
   * - while revealing, only once the host itself has revealed (so the host can't peek & abort), or
   * - after the current round has finished / aborted.
   * Otherwise the new roster waits; a game in progress always runs to its result.
   */
  private applyBufferedRosters() {
    while (this.bufferedRosters.length) {
      const next = this.bufferedRosters[0];
      const cur = this.rounds.get(this.currentRound);
      if (cur && !this.canReplace(cur)) return;
      this.bufferedRosters.shift();
      if (cur && !cur.derived && !cur.aborted && !cur.finished) {
        // Blame is computed from what *we* saw, never from the host's say-so.
        const missing = cur.players
          .filter((p) => (cur.ch ? cur.reveals[p.pk] === undefined : cur.commits[p.pk] === undefined))
          .map((p) => p.pk);
        this.abortRound(cur, 'Re-dealt because a player stopped responding.', missing);
      }
      this.startRound(next.msg, next.at);
    }
  }

  private canReplace(cur: RoundState): boolean {
    if (cur.finished || cur.aborted) return true;
    const phase = this.phaseOf(cur);
    if (phase === 'committing') return true;
    if (phase === 'revealing') return cur.reveals[this.hostPk] !== undefined;
    return false;
  }

  private loadSecrets(round: number, size: GridSize): MySecrets {
    const cached = this.secrets.get(round);
    if (cached) return cached;
    let s: MySecrets | null = null;
    try {
      const raw = this.seeds.get(round);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed.seed === 'string' && (parsed.ready ? isValidCard(size, parsed.cells) : isDraftCard(size, parsed.cells))) s = parsed;
    } catch {}
    if (!s) {
      // The player fills the grid themselves: start with every box empty.
      s = { seed: this.newSeedHex(), salt: this.newSeedHex(), cells: new Array(maxNumber(size)).fill(0), ready: false };
      this.seeds.set(round, JSON.stringify(s));
    }
    this.secrets.set(round, s);
    return s;
  }

  private saveSecrets(round: number, s: MySecrets) {
    this.secrets.set(round, s);
    this.seeds.set(round, JSON.stringify(s));
  }

  private startRound(msg: RosterMsg, at: number) {
    const readmitted = msg.players.filter((p) => this.banned.has(p.pk));
    if (readmitted.length) {
      this.notices.push(`Host re-admitted ${readmitted.map((p) => p.name).join(', ')}, who was removed for cheating or stalling.`);
    }
    const rs: RoundState = {
      round: msg.round,
      players: msg.players,
      settings: msg.settings,
      removed: msg.removed,
      rh: rosterHash(msg, this.roomId, sha256Hex),
      rosterAt: at,
      commits: {},
      reveals: {},
      calls: {},
      skips: {},
      out: new Set(),
      disqualified: new Set(),
      claims: {},
      validClaims: {},
      slotOpenedAt: {},
      pendingGame: [],
      heldReveals: [],
      warnings: [],
    };
    this.rounds.set(msg.round, rs);
    this.currentRound = msg.round;
    this.lastSettings = msg.settings;
    for (const old of this.rounds.keys()) if (old < msg.round - 3) this.rounds.delete(old);
    for (const old of this.outbox.keys()) if (old < msg.round - 1) this.outbox.delete(old);
    if (this.isMember(rs, this.me)) {
      const s = this.loadSecrets(msg.round, msg.settings.size);
      if (s.ready) this.sendCommit(rs, s); // resumed after an app restart
    }
    if (this.autoReady && this.isMember(rs, this.me)) this.ready();
    const queued = this.buffered.get(msg.round) ?? [];
    this.buffered.delete(msg.round);
    for (const q of queued) this.onRoundMessage(q.sender, q.msg);
    for (const r of [...this.buffered.keys()]) if (r < msg.round) this.buffered.delete(r);
  }

  private sendCommit(rs: RoundState, s: MySecrets) {
    this.sendGame(
      {
        t: 'commit',
        round: rs.round,
        rh: rs.rh,
        c: commitFor(s.seed, this.me, this.roomId, rs.round),
        cc: cardCommitFor(s.cells, s.salt, this.me, this.roomId, rs.round),
      },
      `commit:${rs.round}`,
    );
  }

  private isMember(rs: RoundState, pk: string) {
    return rs.players.some((p) => p.pk === pk);
  }

  private onRoundMessage(sender: string, msg: Message) {
    if (!('round' in msg)) return;
    const rs = this.rounds.get(msg.round);
    if (!rs) {
      if (msg.round > this.currentRound) {
        const q = this.buffered.get(msg.round) ?? [];
        if (q.length < 80 && this.buffered.size < 5) {
          q.push({ sender, msg });
          this.buffered.set(msg.round, q);
        }
      }
      return;
    }
    if (!this.isMember(rs, sender)) return;
    if (rs.aborted && !(rs.aborted.tentative && msg.t === 'commit')) return;
    switch (msg.t) {
      case 'commit':
        return this.onCommit(rs, sender, msg);
      case 'reveal':
        return this.onReveal(rs, sender, msg);
      case 'call':
      case 'skip':
      case 'bingo':
      case 'resign':
        if (rs.finished) return;
        if (!rs.derived) {
          if (rs.pendingGame.length < 200) rs.pendingGame.push({ sender, msg });
          return;
        }
        this.onGame(rs, sender, msg);
        this.recompute(rs);
    }
  }

  private onCommit(rs: RoundState, sender: string, msg: Extract<Message, { t: 'commit' }>) {
    if (msg.rh !== rs.rh) {
      rs.warnings.push(`${this.nameOf(sender)} saw a different line-up.`);
      return;
    }
    const value = `${msg.c}:${msg.cc}`;
    const prev = rs.commits[sender];
    if (prev !== undefined) {
      if (prev !== value && !rs.derived) {
        this.abortRound(rs, `${this.nameOf(sender)} tried to change their secret mid-round.`, [sender]);
      }
      return;
    }
    if (rs.ch) return; // commit set already sealed
    rs.commits[sender] = value;
    if (rs.players.every((p) => rs.commits[p.pk] !== undefined)) {
      rs.ch = commitSetHash(rs.commits);
      rs.commitsDoneAt = this.now();
      this.maybeReveal(rs);
      for (const b of rs.heldReveals.splice(0)) this.onReveal(rs, b.sender, b.msg);
    }
  }

  /** Reveal my seed only if the sealed commit set contains exactly my commitment. */
  private maybeReveal(rs: RoundState) {
    if (!rs.ch || !this.isMember(rs, this.me)) return;
    const s = this.secrets.get(rs.round);
    if (!s) return;
    const mine = `${commitFor(s.seed, this.me, this.roomId, rs.round)}:${cardCommitFor(s.cells, s.salt, this.me, this.roomId, rs.round)}`;
    if (rs.commits[this.me] === mine) this.sendGame({ t: 'reveal', round: rs.round, ch: rs.ch, s: s.seed }, `reveal:${rs.round}`);
  }

  private onReveal(rs: RoundState, sender: string, msg: Extract<Message, { t: 'reveal' }>) {
    if (!rs.ch) {
      if (rs.heldReveals.length < 20) rs.heldReveals.push({ sender, msg });
      return;
    }
    if (rs.reveals[sender] !== undefined || rs.derived) return;
    if (msg.ch !== rs.ch) {
      // The sender saw a different commit set. Unless we catch someone else equivocating (which then
      // replaces this blame), the sender is the one who lied about it.
      this.abortRound(rs, `${this.nameOf(sender)} reported different secrets than everyone else. Round cancelled.`, [sender], true);
      return;
    }
    if (commitFor(msg.s, sender, this.roomId, rs.round) !== rs.commits[sender].split(':')[0]) {
      this.abortRound(rs, `${this.nameOf(sender)} revealed a secret that doesn't match their commitment.`, [sender]);
      return;
    }
    rs.reveals[sender] = msg.s;
    if (rs.players.every((p) => rs.reveals[p.pk] !== undefined)) {
      rs.derived = deriveRound(combineSeeds(rs.reveals, this.roomId, rs.round), rs.players.map((p) => p.pk));
      rs.startAt = this.now() + TIMING.firstTurnDelayMs;
      for (const g of rs.pendingGame.splice(0)) this.onGame(rs, g.sender, g.msg);
      this.recompute(rs);
    }
  }

  // ---------------------------------------------------------------- turn-based game

  private onGame(rs: RoundState, sender: string, msg: GameMsg) {
    const order = rs.derived!.order;
    switch (msg.t) {
      case 'call': {
        if (ownerOf(order, msg.slot) !== sender) return; // only the slot's owner may cut
        if (msg.n > maxNumber(rs.settings.size)) return;
        const attempts = (rs.calls[msg.slot] ??= {});
        const prev = attempts[msg.v];
        if (prev === undefined) attempts[msg.v] = msg.n;
        else if (prev !== msg.n) {
          // Two different numbers for the same turn = trying to show different games to different
          // players. Keep a deterministic choice and disqualify the sender.
          attempts[msg.v] = Math.min(prev, msg.n);
          if (!rs.disqualified.has(sender)) {
            rs.disqualified.add(sender);
            rs.out.add(sender);
            rs.warnings.push(`${this.nameOf(sender)} sent conflicting cuts and was disqualified.`);
          }
        }
        return;
      }
      case 'skip':
        if (ownerOf(order, msg.slot) === sender) return;
        if (rs.skips[msg.slot] === undefined) rs.skips[msg.slot] = this.now();
        return;
      case 'resign':
        if (!rs.out.has(sender)) {
          rs.out.add(sender);
          if (sender !== this.me) rs.warnings.push(`${this.nameOf(sender)} left the game.`);
        }
        return;
      case 'bingo': {
        if (rs.claims[sender] || rs.disqualified.has(sender)) return;
        if (!isValidCard(rs.settings.size, msg.cells)) return;
        const cc = rs.commits[sender]?.split(':')[1];
        if (cardCommitFor(msg.cells, msg.salt, sender, this.roomId, rs.round) !== cc) {
          rs.warnings.push(`${this.nameOf(sender)} claimed BINGO with a card that doesn't match the one they locked in.`);
          rs.disqualified.add(sender);
          rs.out.add(sender);
          return;
        }
        rs.claims[sender] = msg.cells;
        return;
      }
    }
  }

  /** Recompute the cut sequence and claim validity from everything received so far. */
  private recompute(rs: RoundState) {
    if (!rs.derived || rs.finished) return;
    const now = this.now();
    const graceMs = rs.settings.callMs + TIMING.skipGraceMs;
    const turns = deriveTurns({
      order: rs.derived.order,
      maxN: maxNumber(rs.settings.size),
      calls: rs.calls,
      out: rs.out,
      skipArmed: (slot) => {
        const skipAt = rs.skips[slot];
        const opened = rs.slotOpenedAt[slot];
        return skipAt !== undefined && opened !== undefined && now - opened >= graceMs;
      },
    });
    rs.turns = turns;
    if (turns.slot >= 0 && rs.slotOpenedAt[turns.slot] === undefined) rs.slotOpenedAt[turns.slot] = Math.max(now, rs.startAt ?? now);
    const seq = turns.sequence.map((c) => c.n);
    rs.validClaims = {};
    for (const [pk, cells] of Object.entries(rs.claims)) {
      if (rs.disqualified.has(pk)) continue;
      const idx = completionIndex({ size: rs.settings.size, cells }, seq);
      if (idx >= 0) rs.validClaims[pk] = idx;
    }
    if (Object.keys(rs.validClaims).length && rs.firstValidClaimAt === undefined) rs.firstValidClaimAt = now;
    this.maybeFinish(rs, now);
  }

  private maybeFinish(rs: RoundState, now: number) {
    if (rs.finished || !rs.derived || !rs.turns) return;
    const valid = rs.validClaims;
    const claimants = Object.keys(valid);
    if (claimants.length && rs.firstValidClaimAt !== undefined && now - rs.firstValidClaimAt >= TIMING.claimGraceMs) {
      const minIdx = Math.min(...claimants.map((pk) => valid[pk]));
      const tied = claimants.filter((pk) => valid[pk] === minIdx).sort();
      const cut = rs.turns.sequence[minIdx];
      let winner: string;
      let reason: RoundResult['reason'];
      if (tied.length === 1) {
        winner = tied[0];
        reason = 'single';
      } else if (tied.includes(cut.by)) {
        winner = cut.by; // the player who cut the deciding number wins a tie
        reason = 'caller';
      } else {
        winner = tieBreak(rs.derived.seedHex, cut.slot, tied);
        reason = 'random';
      }
      return this.finish(rs, { winner, reason, tied, index: minIdx, caller: cut.by, n: cut.n });
    }
    if (claimants.length) return;
    const active = rs.derived.order.filter((pk) => !rs.out.has(pk));
    if (active.length <= 1 && (rs.startAt ?? 0) <= now) {
      return this.finish(rs, { winner: active[0] ?? null, reason: active.length ? 'lastStanding' : 'none', tied: [], index: -1, caller: null, n: null });
    }
  }

  private finish(rs: RoundState, result: RoundResult) {
    if (rs.finished) return;
    rs.finished = result;
    this.applyBufferedRosters();
  }

  // ---------------------------------------------------------------- time

  /** Drive timers and honest auto-play. Call ~4x per second. */
  tick() {
    if (this.closed) return;
    const now = this.now();
    if (now - this.lastHello >= TIMING.helloEveryMs) this.sendHello();
    const rs = this.rounds.get(this.currentRound);
    if (rs && !rs.finished && !rs.aborted) {
      const phase = this.phaseOf(rs);
      if (now - this.lastRebroadcast >= TIMING.rebroadcastEveryMs) {
        this.lastRebroadcast = now;
        this.rebroadcast(rs);
      }
      if (phase === 'committing' && this.isMember(rs, this.me)) {
        const s = this.secrets.get(rs.round);
        if (s && !s.ready && now - rs.rosterAt >= TIMING.arrangeMs) this.ready();
      }
      if (rs.derived) {
        this.recompute(rs);
        this.autoPlay(rs, now);
      }
      if (this.isHost) this.hostTimeouts(rs, now);
      else if (phase === 'revealing' && rs.reveals[this.hostPk] === undefined && now - (rs.commitsDoneAt ?? now) > TIMING.revealTimeoutMs + 15000) {
        this.abortRound(rs, 'The host stopped responding during the shuffle.', [this.hostPk]);
      }
    }
    if (this.isHost && rs?.aborted && now - this.lastHostAction > 3000) this.hostRecover(rs);
    if (now - this.lastPrune > 30000) this.prunePeers(now, false);
    this.applyBufferedRosters();
    this.changed();
  }

  /** What an honest client does on its own: claim BINGO, play on timeout, skip a silent player. */
  private autoPlay(rs: RoundState, now: number) {
    if (rs.finished || !rs.turns || !this.isMember(rs, this.me) || rs.out.has(this.me)) return;
    const s = this.secrets.get(rs.round);
    if (!s) return;
    const seq = rs.turns.sequence.map((c) => c.n);
    if (!rs.claims[this.me] && completionIndex({ size: rs.settings.size, cells: s.cells }, seq) >= 0) {
      this.sendGame({ t: 'bingo', round: rs.round, cells: s.cells, salt: s.salt }, `bingo:${rs.round}`);
    }
    if (rs.firstValidClaimAt !== undefined) return; // game is being decided; no more cuts
    const { slot, caller } = rs.turns;
    if (slot < 0 || !caller) return;
    const opened = rs.slotOpenedAt[slot] ?? now;
    if (now < (rs.startAt ?? 0)) return;
    if (caller === this.me && now - opened >= rs.settings.callMs) {
      const n = suggestNumber({ size: rs.settings.size, cells: s.cells }, new Set(seq));
      if (n !== null) this.callNumber(n);
      return;
    }
    if (caller !== this.me) {
      // The next active player skips a silent caller first; players further round the table step in
      // a little later in case the next player is offline too, so a game can never freeze.
      const k = this.activeDistance(rs, slot);
      if (k > 0 && now - opened >= rs.settings.callMs + TIMING.skipGraceMs + (k - 1) * 5000) {
        const key = `${rs.round}:${slot}`;
        if (!this.skipSent.has(key)) {
          this.skipSent.add(key);
          this.sendGame({ t: 'skip', round: rs.round, slot }, `skip:${rs.round}:${slot}`);
          this.onGame(rs, this.me, { t: 'skip', round: rs.round, slot });
        }
      }
    }
  }

  /** How many active players after the slot's owner I sit (1 = next), or 0 if I'm not active. */
  private activeDistance(rs: RoundState, slot: number): number {
    const order = rs.derived!.order;
    let k = 0;
    for (let i = 1; i < order.length; i++) {
      const pk = ownerOf(order, slot + i);
      if (rs.out.has(pk)) continue;
      k++;
      if (pk === this.me) return k;
    }
    return 0;
  }

  private rebroadcast(rs: RoundState) {
    if (this.isHost && !rs.derived) {
      this.send({ t: 'roster', round: rs.round, players: rs.players, settings: rs.settings, removed: rs.removed }, `roster`);
    }
    const box = this.outbox.get(rs.round);
    if (!box) return;
    // Keep setup messages and the most recent game messages flowing; older cuts are already settled.
    const entries = [...box.entries()];
    const recent = entries.filter(([k]) => !k.startsWith('call:')).concat(entries.filter(([k]) => k.startsWith('call:')).slice(-4));
    for (const [key, m] of recent) {
      if (m.t === 'commit' && rs.ch) continue;
      if (m.t === 'reveal' && rs.derived) continue;
      this.send(m, key);
    }
  }

  /** Host drops players who stopped responding during setup, then starts a fresh round. */
  private hostTimeouts(rs: RoundState, now: number) {
    if (now - this.lastHostAction < 3000) return;
    const phase = this.phaseOf(rs);
    let missing: string[] = [];
    if (phase === 'committing') {
      const leftNow = rs.players.filter((p) => this.peers.get(p.pk)?.left && rs.commits[p.pk] === undefined).map((p) => p.pk);
      if (now - rs.rosterAt > TIMING.commitTimeoutMs) missing = rs.players.filter((p) => rs.commits[p.pk] === undefined).map((p) => p.pk);
      else missing = leftNow;
    } else if (phase === 'revealing' && rs.reveals[this.me] !== undefined) {
      const leftNow = rs.players.filter((p) => this.peers.get(p.pk)?.left && rs.reveals[p.pk] === undefined).map((p) => p.pk);
      if (now - (rs.commitsDoneAt ?? now) > TIMING.revealTimeoutMs) missing = rs.players.filter((p) => rs.reveals[p.pk] === undefined).map((p) => p.pk);
      else missing = leftNow;
    }
    missing = missing.filter((pk) => pk !== this.me);
    if (!missing.length) return;
    this.lastHostAction = now;
    const players = rs.players.filter((p) => !missing.includes(p.pk));
    if (players.length < this.minPlayers) {
      this.abortRound(rs, 'Not enough players responded. Back to the lobby.', missing);
      return;
    }
    this.publishRoster(players, rs.settings, missing);
  }

  private hostRecover(rs: RoundState) {
    this.lastHostAction = this.now();
    if (rs.aborted?.blame.includes(this.hostPk)) return;
    if (this.hostCheated) return;
    const players = rs.players.filter((p) => !rs.aborted!.blame.includes(p.pk) && !this.banned.has(p.pk) && !this.peers.get(p.pk)?.left);
    if (players.length >= this.minPlayers && rs.aborted!.blame.length > 0) this.publishRoster(players, rs.settings, rs.aborted!.blame);
  }

  private publishRoster(players: RosterPlayer[], settings: RoundSettings, removed: string[]) {
    const round = Math.max(this.currentRound, ...this.bufferedRosters.map((b) => b.msg.round)) + 1;
    this.send({ t: 'roster', round, players, settings, removed }, 'roster');
  }

  // ---------------------------------------------------------------- actions

  setName(name: string) {
    this.name = name;
    this.sendHello();
  }

  onlinePeers(now = this.now()): PeerInfo[] {
    return [...this.peers.values()]
      .filter((p) => p.pk === this.me || (!p.left && now - p.lastSeen < TIMING.offlineAfterMs))
      .sort((a, b) => (a.pk === this.hostPk ? -1 : b.pk === this.hostPk ? 1 : a.joinedAt - b.joinedAt));
  }

  /** Forget long-gone peers and stale rate-limit buckets so neither map grows without bound. */
  private prunePeers(now: number, aggressive: boolean) {
    this.lastPrune = now;
    const rs = this.rounds.get(this.currentRound);
    const limit = aggressive ? TIMING.offlineAfterMs : 120000;
    for (const [pk, p] of this.peers) {
      if (pk === this.me || pk === this.hostPk || (rs && this.isMember(rs, pk))) continue;
      if (now - p.lastSeen > limit || (aggressive && this.kicked.has(pk))) this.peers.delete(pk);
    }
    for (const [pk, list] of this.rate) if (!list.length || now - list[list.length - 1] > RATE_WINDOW_MS) this.rate.delete(pk);
  }

  /** Lobby line-up the host would start with: host first, then by join time. */
  lineup(cap: number = MAX_PLAYERS): PeerInfo[] {
    return this.onlinePeers().filter((p) => !this.kicked.has(p.pk) && !this.banned.has(p.pk)).slice(0, Math.min(cap, MAX_PLAYERS));
  }

  kick(pk: string) {
    if (this.isHost && pk !== this.me) this.kicked.add(pk);
    this.changed();
  }

  unkick(pk: string) {
    this.kicked.delete(pk);
    this.changed();
  }

  isKicked(pk: string) {
    return this.kicked.has(pk);
  }

  canStart(cap: number = MAX_PLAYERS): boolean {
    if (!this.isHost || this.hostCheated) return false;
    const rs = this.rounds.get(this.currentRound);
    if (rs && !rs.finished && !rs.aborted) return false;
    if (this.bufferedRosters.length) return false;
    return this.lineup(cap).length >= this.minPlayers;
  }

  startGame(settings: RoundSettings, cap: number = MAX_PLAYERS): boolean {
    if (!this.canStart(cap)) return false;
    this.lastCap = cap;
    const players = this.lineup(cap).map((p) => ({ pk: p.pk, name: p.pk === this.me ? this.name : p.name }));
    this.lastHostAction = this.now();
    this.publishRoster(players, settings, []);
    return true;
  }

  private draft(): { rs: RoundState; s: MySecrets } | null {
    const rs = this.rounds.get(this.currentRound);
    if (!rs || rs.aborted || rs.finished || rs.ch || !this.isMember(rs, this.me)) return null;
    const s = this.secrets.get(rs.round);
    if (!s || s.ready) return null;
    return { rs, s };
  }

  /** Card arranging (before locking in): tap a box to put the next number (1, 2, 3, ...) in it. */
  placeNext(cellIndex: number) {
    const d = this.draft();
    if (!d || cellIndex < 0 || cellIndex >= d.s.cells.length || d.s.cells[cellIndex] !== 0) return;
    const cells = d.s.cells.slice();
    cells[cellIndex] = Math.max(0, ...cells) + 1;
    this.saveSecrets(d.rs.round, { ...d.s, cells });
    this.changed();
  }

  /** Take back the last number placed. */
  undoPlace() {
    const d = this.draft();
    if (!d) return;
    const top = Math.max(0, ...d.s.cells);
    if (!top) return;
    this.saveSecrets(d.rs.round, { ...d.s, cells: d.s.cells.map((n) => (n === top ? 0 : n)) });
    this.changed();
  }

  clearCard() {
    const d = this.draft();
    if (!d) return;
    this.saveSecrets(d.rs.round, { ...d.s, cells: d.s.cells.map(() => 0) });
    this.changed();
  }

  /** Fill the remaining empty boxes with the remaining numbers, in random order. */
  fillRest() {
    const d = this.draft();
    if (!d) return;
    this.saveSecrets(d.rs.round, { ...d.s, cells: this.filled(d.rs.settings.size, d.s.cells) });
    this.changed();
  }

  private filled(size: GridSize, cells: number[]): number[] {
    const used = new Set(cells.filter((n) => n > 0));
    const rest = randomCard(size, new HashRng(hexToBytes(this.newSeedHex()), 'card')).cells.filter((n) => !used.has(n));
    return cells.map((n) => (n > 0 ? n : rest.shift()!));
  }

  /** Lock in my card: publishes only its commitment. Empty boxes (time ran out, bots) are filled randomly. */
  ready() {
    const d = this.draft();
    if (!d) return;
    const s = { ...d.s, cells: this.filled(d.rs.settings.size, d.s.cells), ready: true };
    this.saveSecrets(d.rs.round, s);
    this.sendCommit(d.rs, s);
    this.changed();
  }

  /** Cut a number on my turn. Returns false (and sends nothing) if it isn't allowed. */
  callNumber(n: number): boolean {
    const rs = this.rounds.get(this.currentRound);
    if (!rs?.derived || !rs.turns || rs.finished || rs.out.has(this.me) || rs.firstValidClaimAt !== undefined) return false;
    if (this.now() < (rs.startAt ?? 0)) return false;
    const { slot, caller, sequence } = rs.turns;
    if (caller !== this.me || slot < 0) return false;
    if (!Number.isInteger(n) || n < 1 || n > maxNumber(rs.settings.size) || sequence.some((c) => c.n === n)) return false;
    const attempts = rs.calls[slot] ?? {};
    const v = Object.keys(attempts).length ? Math.max(...Object.keys(attempts).map(Number)) + 1 : 0;
    const msg = { t: 'call' as const, round: rs.round, slot, v, n };
    this.sendGame(msg, `call:${rs.round}:${slot}:${v}`);
    // Apply locally at once (the relay echo is then a no-op) so the turn moves on immediately.
    this.onGame(rs, this.me, msg);
    this.recompute(rs);
    this.changed();
    return true;
  }

  /** A sensible number for me to cut now (auto-play, bots, hints). */
  suggest(): number | null {
    const rs = this.rounds.get(this.currentRound);
    const s = rs && this.secrets.get(rs.round);
    if (!rs || !s || !rs.turns) return null;
    return suggestNumber({ size: rs.settings.size, cells: s.cells }, new Set(rs.turns.sequence.map((c) => c.n)));
  }

  /** Announces departure (forfeiting a game in progress); resolves once sent or timed out. */
  leave(): Promise<void> {
    const rs = this.rounds.get(this.currentRound);
    if (rs?.derived && !rs.finished && this.isMember(rs, this.me)) this.send({ t: 'resign', round: rs.round }, `resign:${rs.round}`);
    const sent = this.send({ t: 'leave' }, 'presence');
    this.close();
    return sent;
  }

  reconnect() {
    this.transport.reconnect?.();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.unsub();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- view

  phaseOf(rs: RoundState, now = this.now()): RoundPhase {
    if (rs.aborted) return 'aborted';
    if (rs.finished) return 'finished';
    if (!rs.ch) return 'committing';
    if (!rs.derived) return 'revealing';
    if (rs.startAt !== undefined && now < rs.startAt) return 'countdown';
    return 'playing';
  }

  nameOf = (pk: string): string => {
    if (pk === this.me) return this.name;
    const p = this.rounds.get(this.currentRound)?.players.find((x) => x.pk === pk);
    if (p) return p.name;
    return this.peers.get(pk)?.name ?? 'Player ' + pk.slice(0, 4);
  };

  view(): SessionView {
    const now = this.now();
    const rs = this.rounds.get(this.currentRound);
    const host = this.peers.get(this.hostPk);
    const phase = rs ? this.phaseOf(rs, now) : 'lobby';
    const s = rs && this.isMember(rs, this.me) ? this.secrets.get(rs.round) : undefined;
    const myCard = s && rs ? { size: rs.settings.size, cells: s.cells } : undefined;
    const cuts = rs?.turns?.sequence ?? [];
    const cutSet = cuts.length ? new Set(cuts.map((c) => c.n)) : EMPTY_SET;
    const caller = rs?.turns?.caller ?? null;
    const opened = rs?.turns && rs.turns.slot >= 0 ? rs.slotOpenedAt[rs.turns.slot] : undefined;
    return {
      me: this.me,
      isHost: this.isHost,
      hostPk: this.hostPk,
      hostOnline: this.isHost || (!!host && !host.left && now - host.lastSeen < TIMING.offlineAfterMs),
      msSinceOpen: now - this.openedAt,
      hostLeft: !this.isHost && !!host?.left,
      versionMismatch: this.versionMismatch,
      peers: this.onlinePeers(now),
      round: rs,
      phase,
      inRound: !!rs && this.isMember(rs, this.me),
      myCard,
      myReady: !!s?.ready,
      msToAutoReady: rs && s && !s.ready ? Math.max(0, rs.rosterAt + TIMING.arrangeMs - now) : 0,
      msToStart: rs?.startAt !== undefined ? Math.max(0, rs.startAt - now) : 0,
      cuts,
      cutSet,
      turnOrder: rs?.derived?.order ?? [],
      currentCaller: phase === 'playing' ? caller : null,
      myTurn: phase === 'playing' && caller === this.me && rs?.firstValidClaimAt === undefined,
      msLeftInTurn: rs && opened !== undefined ? Math.max(0, opened + rs.settings.callMs - now) : 0,
      myLines: myCard ? completedLines(myCard, cutSet) : [],
      result: rs?.finished,
      relays: this.transport.status(),
      hostCheated: this.hostCheated,
      banned: [...this.banned],
      redeals: this.redeals,
      notices: this.notices.slice(-3),
      nameOf: this.nameOf,
    };
  }
}
