import { TIMING } from '../config';
import { Card } from '../engine/card';
import { combineSeeds, commitFor, commitSetHash, deriveRound, DerivedRound, RoundSettings } from '../engine/fairness';
import { sha256Hex } from '../engine/hash';
import { isComplete } from '../engine/patterns';
import { Envelope, MAX_PLAYERS, Message, MIN_PLAYERS, parseEnvelope, PROTOCOL_VERSION, RosterPlayer, rosterHash } from '../engine/protocol';
import type { Transport } from '../net/transport';

export type RoundPhase = 'committing' | 'revealing' | 'countdown' | 'playing' | 'finished' | 'aborted';

type RosterMsg = Extract<Message, { t: 'roster' }>;

export interface PeerInfo {
  pk: string;
  name: string;
  lastSeen: number;
  left: boolean;
  joinedAt: number;
  /** Signed timestamp of the latest hello/leave, to order presence updates. */
  presenceTs: number;
}

export interface RoundState {
  round: number;
  players: RosterPlayer[];
  settings: RoundSettings;
  removed: string[];
  rh: string;
  rosterAt: number;
  rosterTs: number;
  commits: Record<string, string>;
  reveals: Record<string, string>;
  revealTs: Record<string, number>;
  ch?: string;
  commitsDoneAt?: number;
  derived?: DerivedRound;
  startAt?: number;
  finished?: { reason: 'claim' | 'auto'; claimedBy: string[]; atIndex: number };
  aborted?: { reason: string; blame: string[]; tentative?: boolean };
  falseClaims: string[];
  pendingClaims: { pk: string; i: number }[];
  heldReveals: { sender: string; msg: Extract<Message, { t: 'reveal' }>; ts: number }[];
  warnings: string[];
}

export interface SeedStore {
  get(round: number): string | undefined;
  set(round: number, seedHex: string): void;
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
}

export interface SessionView {
  me: string;
  isHost: boolean;
  hostPk: string;
  hostOnline: boolean;
  peers: PeerInfo[];
  round?: RoundState;
  phase: RoundPhase | 'lobby';
  inRound: boolean;
  myCard?: Card;
  calledCount: number;
  called: number[];
  msToNextCall: number;
  msToStart: number;
  winners: string[];
  relays: { connected: number; total: number };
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

  peers = new Map<string, PeerInfo>();
  rounds = new Map<number, RoundState>();
  currentRound = 0;
  private bufferedRosters: { msg: RosterMsg; at: number; ts: number }[] = [];
  private buffered = new Map<number, { sender: string; msg: Message; ts: number }[]>();
  private rate = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private unsub: () => void;
  private lastHello = -Infinity;
  private lastRebroadcast = -Infinity;
  private lastHostAction = -Infinity;
  private closed = false;
  private kicked = new Set<string>();
  /** Players caught cheating or stalling after secrets were sealed. Out for the rest of the room. */
  banned = new Set<string>();
  hostCheated: string | null = null;
  redeals = 0;
  notices: string[] = [];
  private lastPrune = 0;
  lastSettings: RoundSettings | null = null;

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
    if (!msg) return;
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
        }
        break;
      case 'roster':
        this.onRoster(sender, msg, now, tsMs);
        break;
      default:
        this.onRoundMessage(sender, msg, tsMs);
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

  private onRoster(sender: string, msg: RosterMsg, now: number, ts: number) {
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
    this.bufferedRosters.push({ msg, at: now, ts });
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
   * Otherwise the new roster waits; an in-progress game always runs to its result.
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
        this.abortRound(cur, 'Re-dealt because a player stopped responding during the shuffle.', missing);
      }
      this.startRound(next.msg, next.at, next.ts);
    }
  }

  private canReplace(cur: RoundState): boolean {
    if (cur.finished || cur.aborted) return true;
    const phase = this.phaseOf(cur);
    if (phase === 'committing') return true;
    if (phase === 'revealing') return cur.reveals[this.hostPk] !== undefined;
    return false;
  }

  private startRound(msg: RosterMsg, at: number, ts: number) {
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
      rosterTs: Math.min(ts, at),
      commits: {},
      reveals: {},
      revealTs: {},
      falseClaims: [],
      pendingClaims: [],
      heldReveals: [],
      warnings: [],
    };
    this.rounds.set(msg.round, rs);
    this.currentRound = msg.round;
    this.lastSettings = msg.settings;
    for (const old of this.rounds.keys()) if (old < msg.round - 3) this.rounds.delete(old);
    if (this.isMember(rs, this.me)) {
      let seed = this.seeds.get(msg.round);
      if (!seed) {
        seed = this.newSeedHex();
        this.seeds.set(msg.round, seed);
      }
      this.send({ t: 'commit', round: rs.round, rh: rs.rh, c: commitFor(seed, this.me, this.roomId, rs.round) }, `commit:${rs.round}`);
    }
    const queued = this.buffered.get(msg.round) ?? [];
    this.buffered.delete(msg.round);
    for (const q of queued) this.onRoundMessage(q.sender, q.msg, q.ts);
    for (const r of [...this.buffered.keys()]) if (r < msg.round) this.buffered.delete(r);
  }

  private isMember(rs: RoundState, pk: string) {
    return rs.players.some((p) => p.pk === pk);
  }

  private onRoundMessage(sender: string, msg: Message, ts: number) {
    if (!('round' in msg)) return;
    const rs = this.rounds.get(msg.round);
    if (!rs) {
      if (msg.round > this.currentRound) {
        const q = this.buffered.get(msg.round) ?? [];
        if (q.length < 50 && this.buffered.size < 5) {
          q.push({ sender, msg, ts });
          this.buffered.set(msg.round, q);
        }
      }
      return;
    }
    if (!this.isMember(rs, sender)) return;
    if (rs.aborted && !(rs.aborted.tentative && msg.t === 'commit')) return;
    if (msg.t === 'commit') this.onCommit(rs, sender, msg);
    else if (msg.t === 'reveal') this.onReveal(rs, sender, msg, ts);
    else if (msg.t === 'claim') this.onClaim(rs, sender, msg.i);
  }

  private onCommit(rs: RoundState, sender: string, msg: Extract<Message, { t: 'commit' }>) {
    if (msg.rh !== rs.rh) {
      rs.warnings.push(`${this.nameOf(sender)} saw a different line-up.`);
      return;
    }
    const prev = rs.commits[sender];
    if (prev !== undefined) {
      if (prev !== msg.c && !rs.derived) {
        this.abortRound(rs, `${this.nameOf(sender)} tried to change their secret mid-round.`, [sender]);
      }
      return;
    }
    if (rs.ch) return; // commit set already sealed
    rs.commits[sender] = msg.c;
    if (rs.players.every((p) => rs.commits[p.pk] !== undefined)) {
      rs.ch = commitSetHash(rs.commits);
      rs.commitsDoneAt = this.now();
      // My own commit may have come back from relays after an app restart: only reveal if it is ours.
      const seed = this.seeds.get(rs.round);
      if (seed && this.isMember(rs, this.me) && commitFor(seed, this.me, this.roomId, rs.round) === rs.commits[this.me]) {
        this.send({ t: 'reveal', round: rs.round, ch: rs.ch, s: seed }, `reveal:${rs.round}`);
      }
      for (const b of rs.heldReveals.splice(0)) this.onReveal(rs, b.sender, b.msg, b.ts);
    }
  }

  private onReveal(rs: RoundState, sender: string, msg: Extract<Message, { t: 'reveal' }>, ts: number) {
    if (!rs.ch) {
      // Reveal arrived before we saw every commit: hold it.
      if (rs.heldReveals.length < 20) rs.heldReveals.push({ sender, msg, ts });
      return;
    }
    if (rs.reveals[sender] !== undefined || rs.derived) return;
    if (msg.ch !== rs.ch) {
      // The sender saw a different commit set. Unless we catch someone else equivocating (which then
      // replaces this blame), the sender is the one who lied about it.
      this.abortRound(rs, `${this.nameOf(sender)} reported different secrets than everyone else. Round cancelled.`, [sender], true);
      return;
    }
    if (commitFor(msg.s, sender, this.roomId, rs.round) !== rs.commits[sender]) {
      this.abortRound(rs, `${this.nameOf(sender)} revealed a secret that doesn't match their commitment.`, [sender]);
      return;
    }
    rs.reveals[sender] = msg.s;
    rs.revealTs[sender] = ts;
    if (rs.players.every((p) => rs.reveals[p.pk] !== undefined)) {
      const combined = combineSeeds(rs.reveals, this.roomId, rs.round);
      rs.derived = deriveRound(combined, rs.settings, rs.players.map((p) => p.pk));
      // Shared start time: from the last (signed) reveal timestamp, clamped so nobody can delay
      // the game by claiming a future time or skip the countdown with a time before the roster.
      const now = this.now();
      const lastTs = Math.max(...Object.values(rs.revealTs));
      const base = Math.max(rs.rosterTs, Math.min(lastTs, now));
      rs.startAt = base + TIMING.startDelayMs;
      const q = rs.pendingClaims.splice(0);
      for (const c of q) this.onClaim(rs, c.pk, c.i);
    }
  }

  private onClaim(rs: RoundState, sender: string, i: number) {
    if (rs.finished) return;
    if (!rs.derived) {
      if (rs.pendingClaims.length < 20) rs.pendingClaims.push({ pk: sender, i });
      return;
    }
    if (i >= rs.derived.order.length || i < rs.derived.completion[sender]) {
      if (!rs.falseClaims.includes(sender)) rs.falseClaims.push(sender);
      return;
    }
    const idx = this.calledCount(rs) - 1;
    if (i > idx + TIMING.claimSkewCalls) {
      if (!rs.pendingClaims.some((c) => c.pk === sender && c.i === i) && rs.pendingClaims.length < 20)
        rs.pendingClaims.push({ pk: sender, i });
      return;
    }
    this.finish(rs, 'claim', [sender], Math.max(idx, rs.derived.winIndex));
  }

  private finish(rs: RoundState, reason: 'claim' | 'auto', claimedBy: string[], atIndex: number) {
    if (rs.finished || !rs.derived) return;
    rs.finished = { reason, claimedBy, atIndex };
    this.applyBufferedRosters();
  }

  // ---------------------------------------------------------------- time

  calledCount(rs: RoundState | undefined, now = this.now()): number {
    if (!rs?.derived || rs.startAt === undefined) return 0;
    if (now < rs.startAt) return 0;
    const n = Math.floor((now - rs.startAt) / rs.settings.callMs) + 1;
    const cap = rs.finished ? rs.finished.atIndex + 1 : rs.derived.order.length;
    return Math.min(n, cap, rs.derived.order.length);
  }

  /** Drive timers. Call ~4x per second. */
  tick() {
    if (this.closed) return;
    const now = this.now();
    if (now - this.lastHello >= TIMING.helloEveryMs) this.sendHello();
    const rs = this.rounds.get(this.currentRound);
    if (rs && !rs.finished && !rs.aborted) {
      const phase = this.phaseOf(rs);
      if ((phase === 'committing' || phase === 'revealing') && now - this.lastRebroadcast >= TIMING.rebroadcastEveryMs) {
        this.lastRebroadcast = now;
        this.rebroadcast(rs);
      }
      if (rs.derived) {
        const idx = this.calledCount(rs, now) - 1;
        const pending = rs.pendingClaims.splice(0);
        for (const c of pending) this.onClaim(rs, c.pk, c.i);
        if (!rs.finished && idx >= Math.min(rs.derived.winIndex + TIMING.autoEndAfterCalls, rs.derived.order.length - 1)) {
          this.finish(rs, 'auto', [], idx);
        }
      }
      if (this.isHost) this.hostTimeouts(rs, now);
      else if (
        this.phaseOf(rs, now) === 'revealing' &&
        rs.reveals[this.hostPk] === undefined &&
        now - (rs.commitsDoneAt ?? now) > TIMING.revealTimeoutMs + 15000
      ) {
        this.abortRound(rs, 'The host stopped responding during the shuffle.', [this.hostPk]);
      }
    }
    if (this.isHost && rs?.aborted && now - this.lastHostAction > 3000) this.hostRecover(rs);
    if (now - this.lastPrune > 30000) this.prunePeers(now, false);
    this.applyBufferedRosters();
    this.changed();
  }

  private rebroadcast(rs: RoundState) {
    if (this.isHost) {
      this.send({ t: 'roster', round: rs.round, players: rs.players, settings: rs.settings, removed: rs.removed }, `roster`);
    }
    const seed = this.seeds.get(rs.round);
    if (!seed || !this.isMember(rs, this.me)) return;
    const c = commitFor(seed, this.me, this.roomId, rs.round);
    if (rs.commits[this.me] === undefined || rs.commits[this.me] === c) {
      this.send({ t: 'commit', round: rs.round, rh: rs.rh, c }, `commit:${rs.round}`);
    }
    if (rs.ch && rs.commits[this.me] === c) this.send({ t: 'reveal', round: rs.round, ch: rs.ch, s: seed }, `reveal:${rs.round}`);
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

  /** Lobby line-up the host would start with: host first, then by join time, max 5. */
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
    const players = this.lineup(cap).map((p) => ({ pk: p.pk, name: p.pk === this.me ? this.name : p.name }));
    this.lastHostAction = this.now();
    this.publishRoster(players, settings, []);
    return true;
  }

  /** Returns true if the claim was valid and broadcast. Invalid claims are never sent. */
  claimBingo(): boolean {
    const rs = this.rounds.get(this.currentRound);
    if (!rs?.derived || rs.finished || !this.isMember(rs, this.me)) return false;
    const n = this.calledCount(rs);
    const called = new Set(rs.derived.order.slice(0, n));
    if (!isComplete(rs.derived.cards[this.me], called, rs.settings.pattern)) return false;
    this.send({ t: 'claim', round: rs.round, i: n - 1 }, `claim:${rs.round}`);
    return true;
  }

  /** Announces departure; resolves once the message reached a relay (or timed out). */
  leave(): Promise<void> {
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
    for (const r of [this.rounds.get(this.currentRound)]) {
      const p = r?.players.find((x) => x.pk === pk);
      if (p) return p.name;
    }
    return this.peers.get(pk)?.name ?? 'Player ' + pk.slice(0, 4);
  };

  view(): SessionView {
    const now = this.now();
    const rs = this.rounds.get(this.currentRound);
    const calledCount = this.calledCount(rs, now);
    const host = this.peers.get(this.hostPk);
    const playing = rs ? this.phaseOf(rs, now) : 'lobby';
    let msToNextCall = 0;
    let msToStart = 0;
    if (rs?.startAt !== undefined) {
      if (now < rs.startAt) msToStart = rs.startAt - now;
      else msToNextCall = rs.settings.callMs - ((now - rs.startAt) % rs.settings.callMs);
    }
    return {
      me: this.me,
      isHost: this.isHost,
      hostPk: this.hostPk,
      hostOnline: this.isHost || (!!host && !host.left && now - host.lastSeen < TIMING.offlineAfterMs),
      peers: this.onlinePeers(now),
      round: rs,
      phase: playing,
      inRound: !!rs && this.isMember(rs, this.me),
      myCard: rs?.derived?.cards[this.me],
      calledCount,
      called: rs?.derived ? rs.derived.order.slice(0, calledCount) : [],
      msToNextCall,
      msToStart,
      winners: rs?.finished && rs.derived ? rs.derived.winners : [],
      relays: this.transport.status(),
      hostCheated: this.hostCheated,
      banned: [...this.banned],
      redeals: this.redeals,
      notices: this.notices.slice(-3),
      nameOf: this.nameOf,
    };
  }
}
