import { describe, expect, it } from 'vitest';
import { MemoryBus } from '../src/net/memoryTransport';
import { RoomSession, SeedStore, SessionView } from '../src/session/RoomSession';
import { commitFor } from '../src/engine/fairness';
import { parseEnvelope } from '../src/engine/protocol';
import { completionIndex } from '../src/engine/card';
import { TIMING } from '../src/config';
import type { RoundSettings } from '../src/engine/fairness';

const ROOM = 'testroom12345678';
const SETTINGS: RoundSettings = { size: 5, callMs: 7000 };
const pkOf = (i: number) => (i + 1).toString(16).repeat(64).slice(0, 64);
const V = 2;

let seedCounter = 0;
const newSeed = () => (++seedCounter).toString(16).padStart(64, '0');

interface Net {
  bus: MemoryBus;
  clock: { t: number };
  peers: RoomSession[];
  stores: SeedStore[];
  history: { from: string; payload: any }[];
}

function makeNet(n: number, autoReady = true): Net {
  const bus = new MemoryBus();
  bus.manual = true;
  const clock = { t: 1_000_000 };
  const history: Net['history'] = [];
  const orig = bus.broadcast.bind(bus);
  bus.broadcast = (from, payload) => {
    history.push({ from, payload });
    orig(from, payload);
  };
  const peers: RoomSession[] = [];
  const stores: SeedStore[] = [];
  for (let i = 0; i < n; i++) {
    const mem = new Map<number, string>();
    const store: SeedStore = { get: (r) => mem.get(r), set: (r, s) => void mem.set(r, s) };
    stores.push(store);
    peers.push(
      new RoomSession({ transport: bus.join(pkOf(i)), roomId: ROOM, hostPk: pkOf(0), name: `P${i}`, newSeedHex: newSeed, now: () => clock.t, seeds: store, autoReady }),
    );
  }
  bus.flush();
  return { bus, clock, peers, stores, history };
}

type Picker = (p: RoomSession, v: SessionView) => number | null;
/** Honest players: lock in at once, cut a random uncut number on their turn. */
const randomPick: Picker = (p, v) => {
  const left = v.myCard!.cells.filter((n) => !v.cutSet.has(n));
  return left.length ? left[(seedCounter++ * 7919) % left.length] : null;
};

function run(net: Net, ms: number, opts: { shuffle?: boolean; duplicate?: boolean; each?: () => void; play?: Picker | false; players?: RoomSession[] } = {}) {
  let r = 7;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = opts.play === undefined ? randomPick : opts.play;
  for (let t = 0; t < ms; t += 250) {
    net.clock.t += 250;
    for (const p of net.peers) p.tick();
    if (pick)
      for (const p of opts.players ?? net.peers) {
        const v = p.view();
        if (v.phase === 'committing' && v.inRound && !v.myReady) p.ready();
        if (v.myTurn) {
          const n = pick(p, v);
          if (n !== null) p.callNumber(n);
        }
      }
    opts.each?.();
    net.bus.flush({ shuffle: opts.shuffle ? rnd : undefined, duplicate: opts.duplicate });
  }
}

const GAME_MS = 400_000;

function expectConsistentFinish(peers: RoomSession[]) {
  const views = peers.map((p) => p.view());
  for (const v of views) expect(v.phase).toBe('finished');
  const r0 = views[0].round!;
  for (const v of views) {
    expect(v.round!.round).toBe(r0.round);
    expect(v.round!.derived!.seedHex).toBe(r0.derived!.seedHex);
    expect(v.round!.derived!.order).toEqual(r0.derived!.order);
    expect(v.result).toEqual(views[0].result);
    expect(v.cuts.slice(0, views[0].result!.index + 1)).toEqual(views[0].cuts.slice(0, views[0].result!.index + 1));
  }
  const res = views[0].result!;
  if (res.winner && res.index >= 0) {
    // the winner's revealed card really completes on the winning cut, and nobody completed earlier
    const seq = views[0].cuts.map((c) => c.n);
    expect(completionIndex({ size: r0.settings.size, cells: r0.claims[res.winner] }, seq)).toBe(res.index);
    for (const [pk, cells] of Object.entries(r0.claims)) {
      const i = completionIndex({ size: r0.settings.size, cells }, seq);
      if (i >= 0) expect(i).toBeGreaterThanOrEqual(res.index);
    }
    // turns strictly alternate in the derived order
    const order = r0.derived!.order;
    views[0].cuts.forEach((c) => expect(c.by).toBe(order[c.slot % order.length]));
  }
  return views;
}

const cardStore = (store: SeedStore, round: number, cells: number[]) =>
  store.set(round, JSON.stringify({ seed: newSeed(), salt: newSeed(), cells, ready: false }));

describe('honest games', () => {
  for (const n of [2, 3, 4, 5]) {
    it(`${n} players reach the same result`, () => {
      const net = makeNet(n);
      expect(net.peers[0].lineup().length).toBe(n);
      expect(net.peers[0].startGame(SETTINGS)).toBe(true);
      run(net, GAME_MS);
      const views = expectConsistentFinish(net.peers);
      expect(views[0].result!.winner).not.toBeNull();
      expect(views[0].cuts.length).toBeGreaterThanOrEqual(13); // 5 lines need >= 13 cuts
    });
  }

  it('survives reordered and duplicated delivery', () => {
    const net = makeNet(4);
    net.peers[0].startGame({ size: 4, callMs: 7000 });
    run(net, GAME_MS, { shuffle: true, duplicate: true });
    expectConsistentFinish(net.peers);
  });

  it('a cut is shown on every phone right away', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, 1000, { play: false, each: () => net.peers.forEach((p) => p.view().phase === 'committing' && !p.view().myReady && p.ready()) });
    run(net, TIMING.firstTurnDelayMs + 500, { play: false });
    const caller = net.peers.find((p) => p.view().myTurn)!;
    expect(caller).toBeDefined();
    const others = net.peers.filter((p) => p !== caller);
    for (const o of others) expect(o.callNumber(1)).toBe(false); // not their turn
    expect(caller.callNumber(7)).toBe(true);
    expect(caller.callNumber(8)).toBe(false); // one cut per turn
    net.bus.flush();
    for (const p of net.peers) expect(p.view().cuts.map((c) => c.n)).toEqual([7]);
    const next = net.peers.find((p) => p.view().myTurn)!;
    expect(next).not.toBe(caller);
    expect(next.callNumber(7)).toBe(false); // already cut
  });

  it('a player who does not pick in time gets a number cut for them', () => {
    const net = makeNet(2);
    net.peers[0].startGame(SETTINGS);
    run(net, GAME_MS, { play: false, each: () => net.peers.forEach((p) => p.view().phase === 'committing' && !p.view().myReady && p.ready()) });
    expectConsistentFinish(net.peers);
  });

  it('cards auto-lock after the arranging time', () => {
    const net = makeNet(2, false);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.arrangeMs + 2000, { play: false });
    for (const p of net.peers) expect(p.view().myReady).toBe(true);
    expect(net.peers[0].view().phase).not.toBe('committing');
  });

  it('arranging: grid starts empty; taps fill 1..n² in order; undo/clear; locked after Ready', () => {
    const net = makeNet(2, false);
    net.peers[0].startGame({ size: 3, callMs: 7000 });
    net.bus.flush();
    const p = net.peers[1];
    expect(p.view().myCard!.cells).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    p.placeNext(4);
    p.placeNext(0);
    p.placeNext(0); // already filled: ignored
    p.placeNext(8);
    expect(p.view().myCard!.cells).toEqual([2, 0, 0, 0, 1, 0, 0, 0, 3]);
    p.undoPlace();
    expect(p.view().myCard!.cells).toEqual([2, 0, 0, 0, 1, 0, 0, 0, 0]);
    for (const i of [1, 2, 3, 5, 6, 7, 8]) p.placeNext(i);
    expect(p.view().myCard!.cells).toEqual([2, 3, 4, 5, 1, 6, 7, 8, 9]);
    p.clearCard();
    expect(p.view().myCard!.cells.every((n) => n === 0)).toBe(true);
    for (let i = 0; i < 9; i++) p.placeNext(i);
    p.ready();
    const locked = p.view().myCard!.cells.slice();
    expect(locked).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    p.undoPlace();
    p.clearCard();
    p.placeNext(0);
    expect(p.view().myCard!.cells).toEqual(locked);
  });

  it('a half-filled grid is completed automatically when time runs out', () => {
    const net = makeNet(2, false);
    net.peers[0].startGame({ size: 3, callMs: 7000 });
    net.bus.flush();
    const p = net.peers[1];
    p.placeNext(0);
    p.placeNext(1);
    net.peers[0].ready();
    run(net, TIMING.arrangeMs + 1000, { play: false });
    const cells = p.view().myCard!.cells;
    expect(p.view().myReady).toBe(true);
    expect(cells.slice(0, 2)).toEqual([1, 2]);
    expect([...cells].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('a partly filled grid survives an app restart', () => {
    const net = makeNet(2, false);
    net.peers[0].startGame({ size: 3, callMs: 7000 });
    net.bus.flush();
    const old = net.peers[1];
    old.placeNext(3);
    old.placeNext(7);
    old.close();
    net.bus.leave(old.me);
    const fresh = new RoomSession({ transport: net.bus.join(old.me), roomId: ROOM, hostPk: pkOf(0), name: 'P1', newSeedHex: newSeed, now: () => net.clock.t, seeds: net.stores[1] });
    for (const h of net.history) net.bus.sendTo(h.from, old.me, h.payload);
    expect(fresh.view().myCard!.cells).toEqual([0, 0, 0, 1, 0, 0, 0, 2, 0]);
  });

  it('host can start another round; late joiner joins the next round only', () => {
    const net = makeNet(2);
    net.peers[0].startGame(SETTINGS);
    run(net, 5000);
    const late = new RoomSession({ transport: net.bus.join(pkOf(9)), roomId: ROOM, hostPk: pkOf(0), name: 'Late', newSeedHex: newSeed, now: () => net.clock.t });
    net.peers.push(late);
    run(net, GAME_MS);
    expect(late.view().inRound).toBe(false);
    expect(net.peers[0].canStart()).toBe(true);
    net.peers[0].startGame(SETTINGS);
    run(net, GAME_MS);
    expect(late.view().inRound).toBe(true);
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.round).toBe(2);
  });

  it('caps the line-up at 5 players', () => {
    const net = makeNet(7);
    expect(net.peers[0].lineup().length).toBe(5);
    net.peers[0].startGame(SETTINGS);
    run(net, GAME_MS);
    expect(net.peers.filter((p) => p.view().inRound).length).toBe(5);
    expectConsistentFinish(net.peers.slice(0, 5));
  });

  it('a player who restarts the app mid-game resumes with the same card from storage', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    let cutsAtRestart = 0;
    run(net, TIMING.firstTurnDelayMs + 15000);
    const old = net.peers[2];
    const card = old.view().myCard!.cells.slice();
    cutsAtRestart = old.view().cuts.length;
    old.close();
    net.bus.leave(old.me);
    const fresh = new RoomSession({ transport: net.bus.join(old.me), roomId: ROOM, hostPk: pkOf(0), name: 'P2', newSeedHex: newSeed, now: () => net.clock.t, seeds: net.stores[2] });
    for (const h of net.history) net.bus.sendTo(h.from, old.me, h.payload);
    net.peers[2] = fresh;
    expect(fresh.view().myCard!.cells).toEqual(card);
    expect(fresh.view().cuts.length).toBe(cutsAtRestart);
    run(net, GAME_MS);
    expectConsistentFinish(net.peers);
  });
});

describe('ties', () => {
  // Identity grid 1..25: cutting 1,2,3,... completes rows 1-4 then column 1 + anti-diagonal on the 21st cut.
  const ident = [...Array(25)].map((_, i) => i + 1);
  // A grid that is still short of 5 lines after 1..21 are cut (22-25 sit on the main diagonal).
  const late = [...Array(25)].fill(0);
  [0, 6, 12, 18].forEach((pos, k) => (late[pos] = 22 + k));
  let next = 1;
  for (let i = 0; i < 25; i++) if (!late[i]) late[i] = next++;
  const inOrder: Picker = (_p, v) => {
    for (let n = 1; n <= 25; n++) if (!v.cutSet.has(n)) return n;
    return null;
  };

  it('caller wins a tie they are part of; otherwise a fair random pick among the tied players', () => {
    const seen = new Set<string>();
    for (let attempt = 0; attempt < 15 && seen.size < 2; attempt++) {
      const net = makeNet(3);
      cardStore(net.stores[0], 1, late);
      cardStore(net.stores[1], 1, ident);
      cardStore(net.stores[2], 1, ident);
      net.peers[0].startGame(SETTINGS);
      run(net, GAME_MS, { play: inOrder });
      const [v] = expectConsistentFinish(net.peers);
      const r = v.result!;
      expect(r.index).toBe(20);
      expect(r.n).toBe(21);
      expect([...r.tied].sort()).toEqual([net.peers[1].me, net.peers[2].me].sort());
      if (r.tied.includes(r.caller!)) {
        expect(r.reason).toBe('caller');
        expect(r.winner).toBe(r.caller);
      } else {
        expect(r.reason).toBe('random');
        expect(r.tied).toContain(r.winner);
      }
      seen.add(r.reason);
    }
    expect(seen).toEqual(new Set(['caller', 'random']));
  });

  it('a single completer wins outright, even if someone else cut the number', () => {
    const net = makeNet(2);
    cardStore(net.stores[0], 1, late);
    cardStore(net.stores[1], 1, ident);
    net.peers[0].startGame(SETTINGS);
    run(net, GAME_MS, { play: inOrder });
    const [v] = expectConsistentFinish(net.peers);
    expect(v.result!.winner).toBe(net.peers[1].me);
    expect(v.result!.reason).toBe('single');
  });
});

describe('adversarial peers', () => {
  it('a player who withholds their reveal is removed; the rest play a fresh round', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    net.bus.filter = (from, _to, p) => !(from === cheater && p.m.t === 'reveal');
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.revealTimeoutMs + GAME_MS);
    const honest = net.peers.slice(0, 2);
    const views = expectConsistentFinish(honest);
    expect(views[0].round!.round).toBe(2);
    expect(views[0].round!.players.map((p) => p.pk)).not.toContain(cheater);
    expect(views[0].round!.removed).toContain(cheater);
  });

  it('a player who leaves during setup is dropped quickly', () => {
    const net = makeNet(3);
    net.bus.filter = (from, _to, p) => !(from === net.peers[2].me && p.m.t === 'commit');
    net.peers[0].startGame(SETTINGS);
    run(net, 1000);
    net.peers[2].leave();
    run(net, 6000);
    expect(net.peers[0].currentRound).toBe(2);
  });

  it('a reveal that does not match the commitment aborts and the host restarts without the cheater', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    net.bus.filter = (from, _to, p) => !(from === cheater && p.m.t === 'reveal');
    net.peers[0].startGame(SETTINGS);
    run(net, 3000);
    const rs = net.peers[0].view().round!;
    expect(rs.ch).toBeDefined();
    net.bus.filter = () => true;
    net.bus.broadcast(cheater, { v: V, room: ROOM, m: { t: 'reveal', round: 1, ch: rs.ch, s: 'f'.repeat(64) } });
    net.bus.flush();
    expect(net.peers[0].rounds.get(1)!.aborted?.blame).toEqual([cheater]);
    net.peers.pop()!.close();
    run(net, GAME_MS);
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.players.map((p) => p.pk)).not.toContain(cheater);
  });

  it('equivocating commits (different secret to different peers) are detected', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    const [a, b] = net.peers;
    net.bus.filter = (from) => from !== cheater;
    net.peers[0].startGame(SETTINGS);
    net.bus.flush();
    const rh = a.view().round!.rh;
    const s1 = 'a'.repeat(64);
    const s2 = 'b'.repeat(64);
    net.bus.sendTo(cheater, a.me, { v: V, room: ROOM, m: { t: 'commit', round: 1, rh, c: commitFor(s1, cheater, ROOM, 1), cc: 'c'.repeat(64) } });
    net.bus.sendTo(cheater, b.me, { v: V, room: ROOM, m: { t: 'commit', round: 1, rh, c: commitFor(s2, cheater, ROOM, 1), cc: 'c'.repeat(64) } });
    net.bus.flush();
    expect(a.view().round!.ch).not.toBe(b.view().round!.ch);
    run(net, 1000);
    // reveals from a and b carry different commit-set hashes -> both abort, nobody plays a forked game
    expect(a.rounds.get(1)!.aborted).toBeDefined();
    expect(b.rounds.get(1)!.aborted).toBeDefined();
    expect(a.rounds.get(1)!.derived).toBeUndefined();
  });

  it('changing a commitment before the set is sealed aborts the round, blaming the cheater', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    net.bus.filter = (from) => from !== cheater;
    net.peers[0].startGame(SETTINGS);
    net.bus.flush();
    const rh = net.peers[0].view().round!.rh;
    // P1's commit is not yet seen by P0 (held back), so the set stays open
    net.bus.filter = (from, to) => from !== cheater && !(from === net.peers[1].me && to === net.peers[0].me);
    net.bus.sendTo(cheater, net.peers[0].me, { v: V, room: ROOM, m: { t: 'commit', round: 1, rh, c: 'c'.repeat(64), cc: 'c'.repeat(64) } });
    net.bus.sendTo(cheater, net.peers[0].me, { v: V, room: ROOM, m: { t: 'commit', round: 1, rh, c: 'd'.repeat(64), cc: 'c'.repeat(64) } });
    expect(net.peers[0].rounds.get(1)!.aborted?.blame).toEqual([cheater]);
  });

  it('rosters from anyone but the invite host are ignored', () => {
    const net = makeNet(3);
    const fake = net.peers[1].me;
    net.bus.broadcast(fake, {
      v: V,
      room: ROOM,
      m: { t: 'roster', round: 1, players: [{ pk: fake, name: 'Evil' }, { pk: net.peers[2].me, name: 'P2' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    for (const p of net.peers) expect(p.currentRound).toBe(0);
  });

  it('host cannot cancel a game in progress by sending a new line-up', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 5000);
    expect(net.peers[1].view().phase).toBe('playing');
    const seedBefore = net.peers[1].view().round!.derived!.seedHex;
    net.bus.broadcast(net.peers[0].me, {
      v: V,
      room: ROOM,
      m: { t: 'roster', round: 2, players: [{ pk: net.peers[0].me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    expect(net.peers[1].view().phase).toBe('playing');
    expect(net.peers[1].view().round!.derived!.seedHex).toBe(seedBefore);
    // ...it is queued and only starts after the current game reaches its result
    run(net, GAME_MS);
    expect(net.peers[1].rounds.get(1)!.finished).toBeDefined();
    expect(net.peers[1].currentRound).toBe(2);
  });

  it('a BINGO claim with a card other than the one locked in disqualifies the claimer', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 25000, { play: false }); // a couple of timed-out turns
    const liar = net.peers[2];
    const v = liar.view();
    // build a card that "wins" on the cuts so far by placing them on rows
    const cut = v.cuts.map((c) => c.n);
    const rest = [...Array(25)].map((_, i) => i + 1).filter((n) => !cut.includes(n));
    const fake = [...cut, ...rest];
    net.bus.broadcast(liar.me, { v: V, room: ROOM, m: { t: 'bingo', round: 1, cells: fake, salt: 'a'.repeat(64) } });
    net.bus.flush();
    for (const p of net.peers.slice(0, 2)) {
      expect(p.view().phase).toBe('playing');
      expect(p.view().round!.disqualified.has(liar.me)).toBe(true);
    }
    run(net, GAME_MS, { players: net.peers.slice(0, 2) });
    const views = expectConsistentFinish(net.peers.slice(0, 2));
    expect(views[0].result!.winner).not.toBe(liar.me);
  });

  it('cuts from a player whose turn it is not are ignored', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 1000, { play: false, each: () => net.peers.forEach((p) => p.view().phase === 'committing' && !p.view().myReady && p.ready()) });
    run(net, TIMING.firstTurnDelayMs, { play: false });
    const v = net.peers[0].view();
    const intruder = net.peers.find((p) => p.me !== v.currentCaller)!;
    net.bus.broadcast(intruder.me, { v: V, room: ROOM, m: { t: 'call', round: 1, slot: 0, v: 0, n: 13 } });
    net.bus.flush();
    for (const p of net.peers) expect(p.view().cuts).toEqual([]);
  });

  it('sending two different cuts for one turn disqualifies the sender', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, 1000, { play: false, each: () => net.peers.forEach((p) => p.view().phase === 'committing' && !p.view().myReady && p.ready()) });
    run(net, TIMING.firstTurnDelayMs, { play: false });
    const caller = net.peers.find((p) => p.view().myTurn)!;
    net.bus.broadcast(caller.me, { v: V, room: ROOM, m: { t: 'call', round: 1, slot: 0, v: 0, n: 3 } });
    net.bus.broadcast(caller.me, { v: V, room: ROOM, m: { t: 'call', round: 1, slot: 0, v: 0, n: 9 } });
    net.bus.flush();
    for (const p of net.peers) {
      expect(p.view().round!.disqualified.has(caller.me)).toBe(true);
      expect(p.view().cuts.map((c) => c.n)).toEqual([3]); // deterministic choice everywhere
    }
    run(net, GAME_MS);
    const views = expectConsistentFinish(net.peers);
    expect(views[0].result!.winner).not.toBe(caller.me);
  });

  it('a player who goes silent mid-game is skipped and the game still ends', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 5000);
    const silent = net.peers[1];
    net.bus.filter = (from) => from !== silent.me;
    run(net, GAME_MS * 2, { players: [net.peers[0], net.peers[2]] });
    const views = expectConsistentFinish([net.peers[0], net.peers[2]]);
    expect(views[0].result!.winner).not.toBeNull();
  });

  it('leaving mid-game forfeits; the last player standing wins', () => {
    const net = makeNet(2);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 5000);
    expect(net.peers[1].view().phase).toBe('playing');
    net.peers[1].leave();
    net.bus.flush();
    run(net, 1000, { players: [net.peers[0]] });
    const v = net.peers[0].view();
    expect(v.phase).toBe('finished');
    expect(v.result!.winner).toBe(net.peers[0].me);
    expect(v.result!.reason).toBe('lastStanding');
  });

  it('with 3 players, a leaver is skipped and the other two finish', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.firstTurnDelayMs + 5000);
    net.peers[2].leave();
    run(net, GAME_MS, { players: net.peers.slice(0, 2) });
    const views = expectConsistentFinish(net.peers.slice(0, 2));
    expect(views[0].result!.winner).not.toBe(net.peers[2].me);
    expect(views[0].round!.out.has(net.peers[2].me)).toBe(true);
  });

  it('spam is rate-limited and junk is ignored', () => {
    const net = makeNet(2);
    const spammer = net.peers[1].me;
    for (let i = 0; i < 500; i++) net.bus.broadcast(spammer, { v: V, room: ROOM, m: { t: 'hello', name: 'spam' + i } });
    net.bus.broadcast(spammer, { garbage: true });
    net.bus.broadcast(spammer, 'string');
    net.bus.broadcast(spammer, { v: V, room: 'otherroom', m: { t: 'hello', name: 'x' } });
    net.bus.flush();
    expect(net.peers[0].peers.get(spammer)!.name).not.toBe('spam499');
  });

  it('messages replayed from another room are ignored', () => {
    const net = makeNet(2);
    net.bus.broadcast(net.peers[0].me, {
      v: V,
      room: 'someotherroom123',
      m: { t: 'roster', round: 1, players: [{ pk: net.peers[0].me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    expect(net.peers[1].currentRound).toBe(0);
  });
});

describe('audit regressions (abort-to-reroll attacks)', () => {
  it('A1: last revealer who sends a bogus commit-set hash is blamed and loses their seat', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    net.bus.filter = (from, _to, p) => !(from === cheater && p.m.t === 'reveal');
    net.peers[0].startGame(SETTINGS);
    run(net, 3000);
    // everyone else has revealed; cheater "peeks" and sends a reveal with a wrong ch
    net.bus.filter = () => true;
    net.bus.broadcast(cheater, { v: V, room: ROOM, m: { t: 'reveal', round: 1, ch: 'e'.repeat(64), s: '0'.repeat(64) } });
    net.bus.flush();
    for (const p of net.peers.slice(0, 2)) {
      expect(p.rounds.get(1)!.aborted?.blame).toEqual([cheater]);
      expect(p.banned.has(cheater)).toBe(true);
      expect(p.view().redeals).toBe(1);
    }
    // host restarts automatically without the cheater, and the cheater can't be in the line-up again
    run(net, GAME_MS);
    const host = net.peers[0];
    expect(host.lineup().map((p) => p.pk)).not.toContain(cheater);
    expect(host.view().round!.players.map((p) => p.pk)).not.toContain(cheater);
    expectConsistentFinish(net.peers.slice(0, 2));
  });

  it('A2: host sending a conflicting line-up after secrets are sealed ends the room (no re-deal)', () => {
    const net = makeNet(3);
    const host = net.peers[0];
    net.bus.filter = (from, _to, p) => !(from === host.me && p.m.t === 'reveal');
    host.startGame(SETTINGS);
    run(net, 3000);
    const rs = net.peers[1].view().round!;
    expect(rs.ch).toBeDefined();
    net.bus.broadcast(host.me, {
      v: V,
      room: ROOM,
      m: { t: 'roster', round: 1, players: [{ pk: host.me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    for (const p of net.peers.slice(1)) {
      expect(p.view().hostCheated).toBeTruthy();
    }
    // further rosters from the host are ignored by peers
    net.bus.broadcast(host.me, {
      v: V,
      room: ROOM,
      m: { t: 'roster', round: 2, players: [{ pk: host.me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    expect(net.peers[1].currentRound).toBe(1);
  });

  it('host that never reveals is flagged by peers after the timeout', () => {
    const net = makeNet(3);
    const host = net.peers[0];
    net.bus.filter = (from, _to, p) => !(from === host.me && p.m.t === 'reveal');
    host.startGame(SETTINGS);
    run(net, TIMING.revealTimeoutMs + 20000);
    for (const p of net.peers.slice(1)) expect(p.view().hostCheated).toMatch(/host stopped responding/i);
  });

  it('replacement blame comes from local observation, not the host-supplied "removed" list', () => {
    const net = makeNet(3);
    const [host, innocent, staller] = net.peers;
    net.bus.filter = (from, _to, p) => !(from === staller.me && p.m.t === 'reveal');
    host.startGame(SETTINGS);
    run(net, 3000);
    net.bus.broadcast(host.me, {
      v: V,
      room: ROOM,
      m: { t: 'roster', round: 2, players: [{ pk: host.me, name: 'P0' }, { pk: staller.me, name: 'P2' }], settings: SETTINGS, removed: [innocent.me] },
    });
    net.bus.flush();
    expect(innocent.rounds.get(1)!.aborted?.blame).toEqual([staller.me]);
    expect(innocent.banned.has(innocent.me)).toBe(false);
    expect(innocent.banned.has(staller.me)).toBe(true);
    expect(innocent.view().notices.join(' ')).toMatch(/re-admitted/);
  });

  it('backdated hellos cannot jump the seat queue', () => {
    const net = makeNet(2);
    const host = net.peers[0];
    const sybil = 'f'.repeat(64);
    net.clock.t += 5000;
    host.receive(sybil, { v: V, room: ROOM, m: { t: 'hello', name: 'Sybil' } }, net.clock.t - 5 * 3600 * 1000);
    host.receive(sybil, { v: V, room: ROOM, m: { t: 'hello', name: 'Sybil' } }, net.clock.t);
    expect(host.lineup().map((p) => p.pk)).toContain(sybil);
    const order = host.lineup().map((p) => p.pk);
    expect(order.indexOf(net.peers[1].me)).toBeLessThan(order.indexOf(sybil));
  });

  it('a guest on an old link does not see the host as online from replayed history', () => {
    const bus = new MemoryBus();
    bus.manual = true;
    const clock = { t: 5_000_000 };
    const host = pkOf(0);
    const guest = new RoomSession({ transport: bus.join(pkOf(1)), roomId: ROOM, hostPk: host, name: 'G', newSeedHex: newSeed, now: () => clock.t });
    expect(guest.view().hostOnline).toBe(false);
    // the host's last heartbeat, replayed from relay history, is an hour old
    guest.receive(host, { v: V, room: ROOM, m: { t: 'hello', name: 'Host' } }, clock.t - 3600_000);
    expect(guest.view().hostOnline).toBe(false);
    clock.t += TIMING.hostSearchMs;
    expect(guest.view().msSinceOpen).toBeGreaterThanOrEqual(TIMING.hostSearchMs);
    // a live heartbeat flips it
    guest.receive(host, { v: V, room: ROOM, m: { t: 'hello', name: 'Host' } }, clock.t);
    expect(guest.view().hostOnline).toBe(true);
    // ...and a later "leave" (the host closed the game) flips it back
    guest.receive(host, { v: V, room: ROOM, m: { t: 'leave' } }, clock.t + 1);
    expect(guest.view().hostOnline).toBe(false);
  });

  it('a guest who only ever sees the host\'s "leave" is told the host has left', () => {
    const bus = new MemoryBus();
    bus.manual = true;
    const clock = { t: 5_000_000 };
    const guest = new RoomSession({ transport: bus.join(pkOf(1)), roomId: ROOM, hostPk: pkOf(0), name: 'G', newSeedHex: newSeed, now: () => clock.t });
    guest.receive(pkOf(0), { v: V, room: ROOM, m: { t: 'leave' } }, clock.t - 60_000);
    expect(guest.view().hostLeft).toBe(true);
    expect(guest.view().hostOnline).toBe(false);
    // a non-host's unknown "leave" is not stored
    guest.receive(pkOf(5), { v: V, room: ROOM, m: { t: 'leave' } }, clock.t);
    expect(guest.peers.has(pkOf(5))).toBe(false);
  });

  it('a host on a different app version is detected (not an endless wait)', () => {
    const net = makeNet(2);
    const guest = net.peers[1];
    // junk from a non-host, or a message for another room, is just ignored
    guest.receive(pkOf(5), { v: 999, room: ROOM, m: { t: 'hello', name: 'x' } });
    guest.receive(pkOf(0), { v: 999, room: 'otherroom0000000', m: { t: 'hello', name: 'x' } });
    expect(guest.view().versionMismatch).toBe(false);
    // the host's roster in a format this version can't read
    guest.receive(pkOf(0), { v: 999, room: ROOM, m: { t: 'roster', round: 1 } });
    expect(guest.view().versionMismatch).toBe(true);
  });

  it('turn time is accepted within a range, so tuning it does not split app versions', () => {
    const roster = (callMs: number) => parseEnvelope({ v: V, room: ROOM, m: { t: 'roster', round: 1, players: [{ pk: pkOf(0), name: 'H' }], settings: { size: 5, callMs }, removed: [] } }, ROOM);
    expect(roster(7000)).not.toBeNull();
    expect(roster(10000)).not.toBeNull();
    expect(roster(1000)).toBeNull();
    expect(roster(600000)).toBeNull();
  });

  it('a replayed old "leave" does not override a newer hello', () => {
    const net = makeNet(2);
    const host = net.peers[0];
    const pk = net.peers[1].me;
    host.receive(pk, { v: V, room: ROOM, m: { t: 'hello', name: 'P1' } }, net.clock.t);
    host.receive(pk, { v: V, room: ROOM, m: { t: 'leave' } }, net.clock.t - 60000);
    expect(host.peers.get(pk)!.left).toBe(false);
  });
});
