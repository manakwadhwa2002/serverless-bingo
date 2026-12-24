import { describe, expect, it } from 'vitest';
import { MemoryBus } from '../src/net/memoryTransport';
import { RoomSession, SeedStore } from '../src/session/RoomSession';
import { commitFor } from '../src/engine/fairness';
import { TIMING } from '../src/config';
import type { RoundSettings } from '../src/engine/fairness';

const ROOM = 'testroom12345678';
const SETTINGS: RoundSettings = { size: 5, pattern: 'line', callMs: 3000 };
const pkOf = (i: number) => (i + 1).toString(16).repeat(64).slice(0, 64);

let seedCounter = 0;
const newSeed = () => (++seedCounter).toString(16).padStart(64, '0');

interface Net {
  bus: MemoryBus;
  clock: { t: number };
  peers: RoomSession[];
  stores: SeedStore[];
  history: { from: string; payload: any }[];
}

function makeNet(n: number): Net {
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
      new RoomSession({ transport: bus.join(pkOf(i)), roomId: ROOM, hostPk: pkOf(0), name: `P${i}`, newSeedHex: newSeed, now: () => clock.t, seeds: store }),
    );
  }
  bus.flush();
  return { bus, clock, peers, stores, history };
}

function run(net: Net, ms: number, opts: { shuffle?: boolean; duplicate?: boolean; each?: () => void } = {}) {
  let r = 7;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let t = 0; t < ms; t += 250) {
    net.clock.t += 250;
    for (const p of net.peers) p.tick();
    opts.each?.();
    net.bus.flush({ shuffle: opts.shuffle ? rnd : undefined, duplicate: opts.duplicate });
  }
}

const gameLength = (s: RoundSettings) => TIMING.startDelayMs + 80 * s.callMs + 60_000;

function expectConsistentFinish(peers: RoomSession[]) {
  const views = peers.map((p) => p.view());
  for (const v of views) expect(v.phase).toBe('finished');
  const r0 = views[0].round!;
  for (const v of views) {
    expect(v.round!.round).toBe(r0.round);
    expect(v.round!.derived!.seedHex).toBe(r0.derived!.seedHex);
    expect(v.round!.derived!.order).toEqual(r0.derived!.order);
    expect(v.winners).toEqual(views[0].winners);
  }
  const d = r0.derived!;
  // winners are exactly the earliest-completing cards
  const min = Math.min(...Object.values(d.completion));
  expect(views[0].winners).toEqual(Object.keys(d.completion).filter((k) => d.completion[k] === min).sort());
  return views;
}

describe('honest games', () => {
  for (const n of [2, 3, 4, 5]) {
    it(`${n} players reach the same result`, () => {
      const net = makeNet(n);
      expect(net.peers[0].lineup().length).toBe(n);
      expect(net.peers[0].startGame(SETTINGS)).toBe(true);
      run(net, gameLength(SETTINGS));
      const views = expectConsistentFinish(net.peers);
      expect(views[0].round!.finished!.reason).toBe('auto');
      // every peer derived every card identically
      for (const v of views) expect(v.round!.derived!.cards).toEqual(views[0].round!.derived!.cards);
    });
  }

  it('survives reordered and duplicated delivery', () => {
    const net = makeNet(4);
    net.peers[0].startGame({ size: 4, pattern: 'corners', callMs: 3000 });
    run(net, gameLength(SETTINGS), { shuffle: true, duplicate: true });
    expectConsistentFinish(net.peers);
  });

  it('winner claims BINGO; non-winner claim is refused locally', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    let claimed = false;
    let falseAttempts = 0;
    run(net, gameLength(SETTINGS), {
      each: () => {
        const v = net.peers[0].view();
        if (v.phase !== 'playing' || claimed) return;
        const d = v.round!.derived!;
        const winner = d.winners[0];
        const loser = Object.keys(d.completion).find((k) => !d.winners.includes(k));
        const wi = net.peers.findIndex((p) => p.me === winner);
        if (loser && v.calledCount - 1 < d.completion[loser]) {
          const li = net.peers.findIndex((p) => p.me === loser);
          if (!net.peers[li].claimBingo()) falseAttempts++;
        }
        if (v.calledCount - 1 >= d.winIndex) claimed = net.peers[wi].claimBingo();
      },
    });
    expect(claimed).toBe(true);
    expect(falseAttempts).toBeGreaterThan(0);
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.finished!.reason).toBe('claim');
    expect(views[0].round!.falseClaims).toEqual([]);
  });

  it('host can start another round; late joiner joins the next round only', () => {
    const net = makeNet(2);
    net.peers[0].startGame(SETTINGS);
    run(net, 5000);
    const late = new RoomSession({ transport: net.bus.join(pkOf(9)), roomId: ROOM, hostPk: pkOf(0), name: 'Late', newSeedHex: newSeed, now: () => net.clock.t });
    net.peers.push(late);
    run(net, gameLength(SETTINGS));
    expect(late.view().inRound).toBe(false);
    expect(net.peers[0].canStart()).toBe(true);
    net.peers[0].startGame(SETTINGS);
    run(net, gameLength(SETTINGS));
    expect(late.view().inRound).toBe(true);
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.round).toBe(2);
  });

  it('caps the line-up at 5 players', () => {
    const net = makeNet(7);
    expect(net.peers[0].lineup().length).toBe(5);
    net.peers[0].startGame(SETTINGS);
    run(net, gameLength(SETTINGS));
    expect(net.peers.filter((p) => p.view().inRound).length).toBe(5);
    expectConsistentFinish(net.peers.slice(0, 5));
  });

  it('a player who restarts the app mid-setup resumes from relay history', () => {
    const net = makeNet(3);
    // drop everything P2 would send for a while, then "restart" P2
    net.peers[0].startGame(SETTINGS);
    net.bus.flush();
    const old = net.peers[2];
    old.close();
    net.bus.leave(old.me);
    run(net, 2000);
    const fresh = new RoomSession({ transport: net.bus.join(old.me), roomId: ROOM, hostPk: pkOf(0), name: 'P2', newSeedHex: newSeed, now: () => net.clock.t, seeds: net.stores[2] });
    for (const h of net.history) net.bus.sendTo(h.from, old.me, h.payload);
    net.peers[2] = fresh;
    run(net, gameLength(SETTINGS));
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.round).toBe(1);
  });
});

describe('adversarial peers', () => {
  it('a player who withholds their reveal is removed; the rest play a fresh round', () => {
    const net = makeNet(3);
    const cheater = net.peers[2].me;
    net.bus.filter = (from, _to, p) => !(from === cheater && p.m.t === 'reveal');
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.revealTimeoutMs + gameLength(SETTINGS));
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
    net.bus.broadcast(cheater, { v: 1, room: ROOM, m: { t: 'reveal', round: 1, ch: rs.ch, s: 'f'.repeat(64) } });
    net.bus.flush();
    expect(net.peers[0].rounds.get(1)!.aborted?.blame).toEqual([cheater]);
    net.peers.pop()!.close();
    run(net, gameLength(SETTINGS));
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
    net.bus.sendTo(cheater, a.me, { v: 1, room: ROOM, m: { t: 'commit', round: 1, rh, c: commitFor(s1, cheater, ROOM, 1) } });
    net.bus.sendTo(cheater, b.me, { v: 1, room: ROOM, m: { t: 'commit', round: 1, rh, c: commitFor(s2, cheater, ROOM, 1) } });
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
    net.bus.sendTo(cheater, net.peers[0].me, { v: 1, room: ROOM, m: { t: 'commit', round: 1, rh, c: 'c'.repeat(64) } });
    net.bus.sendTo(cheater, net.peers[0].me, { v: 1, room: ROOM, m: { t: 'commit', round: 1, rh, c: 'd'.repeat(64) } });
    expect(net.peers[0].rounds.get(1)!.aborted?.blame).toEqual([cheater]);
  });

  it('rosters from anyone but the invite host are ignored', () => {
    const net = makeNet(3);
    const fake = net.peers[1].me;
    net.bus.broadcast(fake, {
      v: 1,
      room: ROOM,
      m: { t: 'roster', round: 1, players: [{ pk: fake, name: 'Evil' }, { pk: net.peers[2].me, name: 'P2' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    for (const p of net.peers) expect(p.currentRound).toBe(0);
  });

  it('host cannot cancel a game in progress by sending a new line-up', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.startDelayMs + 5000);
    expect(net.peers[1].view().phase).toBe('playing');
    const seedBefore = net.peers[1].view().round!.derived!.seedHex;
    net.bus.broadcast(net.peers[0].me, {
      v: 1,
      room: ROOM,
      m: { t: 'roster', round: 2, players: [{ pk: net.peers[0].me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    expect(net.peers[1].view().phase).toBe('playing');
    expect(net.peers[1].view().round!.derived!.seedHex).toBe(seedBefore);
    // ...it is queued and only starts after the current game reaches its result
    run(net, gameLength(SETTINGS));
    expect(net.peers[1].rounds.get(1)!.finished).toBeDefined();
    expect(net.peers[1].currentRound).toBe(2);
  });

  it('false claims (before the card is complete) are flagged and do not end the game', () => {
    const net = makeNet(3);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.startDelayMs + 4000);
    const v = net.peers[0].view();
    const d = v.round!.derived!;
    const liar = net.peers.find((p) => d.completion[p.me] > v.calledCount)!;
    net.bus.broadcast(liar.me, { v: 1, room: ROOM, m: { t: 'claim', round: 1, i: v.calledCount - 1 } });
    net.bus.flush();
    for (const p of net.peers) {
      expect(p.view().phase).toBe('playing');
      expect(p.view().round!.falseClaims).toContain(liar.me);
    }
  });

  it('claims from the "future" are held until the clock gets there (no early endings)', () => {
    const net = makeNet(2);
    net.peers[0].startGame(SETTINGS);
    run(net, TIMING.startDelayMs + 1000);
    const d = net.peers[0].view().round!.derived!;
    const w = d.winners[0];
    net.bus.broadcast(w, { v: 1, room: ROOM, m: { t: 'claim', round: 1, i: d.completion[w] } });
    net.bus.flush();
    const idx = net.peers[0].view().calledCount - 1;
    if (d.completion[w] > idx + TIMING.claimSkewCalls) {
      expect(net.peers[0].view().phase).toBe('playing');
    }
    run(net, gameLength(SETTINGS));
    const views = expectConsistentFinish(net.peers);
    expect(views[0].round!.finished!.atIndex).toBeGreaterThanOrEqual(d.winIndex);
  });

  it('spam is rate-limited and junk is ignored', () => {
    const net = makeNet(2);
    const spammer = net.peers[1].me;
    for (let i = 0; i < 500; i++) net.bus.broadcast(spammer, { v: 1, room: ROOM, m: { t: 'hello', name: 'spam' + i } });
    net.bus.broadcast(spammer, { garbage: true });
    net.bus.broadcast(spammer, 'string');
    net.bus.broadcast(spammer, { v: 1, room: 'otherroom', m: { t: 'hello', name: 'x' } });
    net.bus.flush();
    expect(net.peers[0].peers.get(spammer)!.name).not.toBe('spam499');
  });

  it('messages replayed from another room are ignored', () => {
    const net = makeNet(2);
    net.bus.broadcast(net.peers[0].me, {
      v: 1,
      room: 'someotherroom123',
      m: { t: 'roster', round: 1, players: [{ pk: net.peers[0].me, name: 'P0' }, { pk: net.peers[1].me, name: 'P1' }], settings: SETTINGS, removed: [] },
    });
    net.bus.flush();
    expect(net.peers[1].currentRound).toBe(0);
  });
});
