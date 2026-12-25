import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GridSize, lettersFor, maxNumber, targetLines } from '../engine/card';
import { RoundSettings } from '../engine/fairness';
import { MAX_PLAYERS, TURN_MS } from '../engine/protocol';
import { inviteWebLink, RoomInvite } from '../net/links';
import { RoomSession, SessionView } from '../session/RoomSession';
import { useAds } from '../ads/AdProvider';
import { buzz, copyText, isWeb, reloadPage, shareInvite } from '../lib/platform';
import { Prefs } from '../lib/storage';
import { BingoCard } from './BingoCard';
import { Button, Chip, Loading, RelayDot, Section } from './components';
import { colors, radius } from './theme';
import { TIMING } from '../config';
import { useRoom } from './useRoom';

interface Props {
  invite: RoomInvite;
  name: string;
  practiceBots: number;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  onExit: () => void;
}

export function RoomScreen({ invite, name, practiceBots, prefs, onPrefs, onExit }: Props) {
  const { session, error, leave } = useRoom(invite, name, practiceBots);
  const { width } = useWindowDimensions();
  // Tablets (700+ wide) get a bigger grid instead of a narrow column with empty margins.
  const contentWidth = width >= 700 ? Math.min(width - 48, 680) : Math.min(width - 24, 480);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (t: string) => {
    setToast(t);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  };
  useEffect(() => () => void (toastTimer.current && clearTimeout(toastTimer.current)), []);

  const exit = () => {
    leave();
    onExit();
  };

  if (error)
    return (
      <Shell onBack={exit} title="Error">
        <Text style={s.dim}>{error}</Text>
      </Shell>
    );
  if (!session)
    return (
      <Shell onBack={exit} title="Connecting">
        <Loading text="Connecting to the peer-to-peer network…" />
      </Shell>
    );

  const v = session.view();
  if (v.versionMismatch && !v.inRound)
    return (
      <Shell onBack={exit} title="Update needed">
        <Section title="This game uses a different version of Bingo">
          <Text style={s.body}>
            {isWeb ? 'Reload the page to get the latest version, then open the invite link again.' : 'Update Bingo from the Play Store, then open the invite link again.'}
          </Text>
          {isWeb && <Button title="Reload" onPress={() => reloadPage()} />}
          <Button title="Back to menu" kind="secondary" onPress={exit} />
        </Section>
      </Shell>
    );
  return (
    <View style={{ flex: 1 }}>
      <Shell onBack={exit} title={practiceBots ? 'Practice game' : `Room ${invite.roomId.slice(0, 6)}`} right={practiceBots ? undefined : <RelayDot {...v.relays} />}>
        {!practiceBots && !v.isHost && !v.round && !v.hostOnline ? (
          <HostMissing v={v} width={contentWidth} onExit={exit} />
        ) : (
          <RoomBody session={session} v={v} invite={invite} practice={practiceBots > 0} width={contentWidth} prefs={prefs} onPrefs={onPrefs} toast={showToast} onExit={exit} />
        )}
      </Shell>
      {toast && (
        <View style={s.toast} accessibilityLiveRegion="polite" pointerEvents="none">
          <Text style={s.toastText}>{toast}</Text>
        </View>
      )}
    </View>
  );
}

/**
 * A guest opened a link but the host isn't sending live heartbeats: the link is old, the game ended,
 * or the host closed the app. Replayed history doesn't count as "online", so a stale link can't fake it.
 */
function HostMissing({ v, width, onExit }: { v: SessionView; width: number; onExit: () => void }) {
  // Decide as soon as the relays have delivered the room's history (the host's latest heartbeat or
  // "leave" is in it); the timer is only a fallback.
  const searching = !v.hostLeft && !v.relays.synced && v.msSinceOpen < TIMING.hostSearchMs;
  const others = v.peers.filter((p) => p.pk !== v.me).length;
  return (
    <View style={{ gap: 16, width, alignSelf: 'center' }}>
      {searching ? (
        <Section title="Looking for the game">
          <Loading text="Connecting to the host…" />
        </Section>
      ) : (
        <Section title={v.hostLeft ? 'The host has left the game' : 'Game not found'}>
          <Text style={s.body}>
            {v.hostLeft
              ? "The host closed this game, so it can't start. Ask them for a new invite link."
              : "The host of this game isn't online, so it can't start. The invite link may be old, or the game has ended."}
          </Text>
          {others > 0 && (
            <Text style={s.dim}>
              {others} other player{others > 1 ? 's are' : ' is'} here waiting too.
            </Text>
          )}
          <Text style={s.dim}>If the host comes back, this screen switches to the game automatically.</Text>
          <Button title="Back to menu" onPress={onExit} />
        </Section>
      )}
    </View>
  );
}

function Shell({ children, onBack, title, right }: { children: React.ReactNode; onBack: () => void; title: string; right?: React.ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      <View style={s.top}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Leave room" style={s.back} hitSlop={10}>
          <Text style={s.backText}>‹ Leave</Text>
        </Pressable>
        <Text style={s.topTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={{ minWidth: 80, alignItems: 'flex-end' }}>{right}</View>
      </View>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </View>
  );
}

function RoomBody({
  session,
  v,
  invite,
  practice,
  width,
  prefs,
  onPrefs,
  toast,
  onExit,
}: {
  session: RoomSession;
  v: SessionView;
  invite: RoomInvite;
  practice: boolean;
  width: number;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  toast: (t: string) => void;
  onExit: () => void;
}) {
  const ads = useAds();
  const rs = v.round;
  const adsShown = useRef(new Set<string>());
  const endAdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (endAdTimer.current && clearTimeout(endAdTimer.current)), []);

  // Ads at game start (while cards are being arranged, so no turn time is lost) and at game end.
  useEffect(() => {
    if (!rs || !v.inRound) return;
    const startKey = `start:${rs.round}`;
    const endKey = `end:${rs.round}`;
    if (v.phase !== 'finished' && v.phase !== 'aborted' && !adsShown.current.has(startKey)) {
      adsShown.current.add(startKey);
      if (v.phase === 'committing') ads.showInterstitial('game_start');
    }
    if (v.phase === 'finished' && !adsShown.current.has(endKey)) {
      adsShown.current.add(endKey);
      endAdTimer.current = setTimeout(() => ads.showInterstitial('game_end'), 2500); // let players see the result first
    }
  }, [rs?.round, v.phase, v.inRound]);

  const showLobby = !v.hostCheated && (!rs || v.phase === 'finished' || v.phase === 'aborted');
  return (
    <View style={{ gap: 16, width, alignSelf: 'center' }}>
      {v.hostCheated && (
        <Section title="Room closed">
          <Text style={[s.body, { color: colors.danger, fontWeight: '800' }]}>The host broke the rules: {v.hostCheated}</Text>
          <Text style={s.dim}>To protect fair play this room can't continue. Leave and start a new game.</Text>
        </Section>
      )}
      {(v.redeals > 0 || v.notices.length > 0) && (
        <View style={s.notice} accessibilityLiveRegion="polite">
          {v.redeals > 0 && (
            <Text style={s.noticeText}>
              ⚠️ Re-dealt {v.redeals} time{v.redeals > 1 ? 's' : ''}. Removed for stalling or cheating: {v.banned.map(session.nameOf).join(', ') || '—'}
            </Text>
          )}
          {v.notices.map((n, i) => (
            <Text key={i} style={s.noticeText}>
              ⚠️ {n}
            </Text>
          ))}
        </View>
      )}
      {rs && v.phase !== 'aborted' && v.inRound && <Game session={session} v={v} width={width} prefs={prefs} onPrefs={onPrefs} toast={toast} />}
      {rs && !v.inRound && v.phase !== 'finished' && v.phase !== 'aborted' && (
        <Section title="Game in progress">
          <Text style={s.body}>A round is already running without you. You'll be dealt in when the host starts the next one.</Text>
          {v.cuts.length > 0 && <Text style={s.dim}>Numbers cut so far: {v.cuts.length}</Text>}
        </Section>
      )}
      {v.phase === 'aborted' && rs?.aborted && (
        <Section title="Round cancelled">
          <Text style={s.body}>{rs.aborted.reason}</Text>
          <Text style={s.dim}>No numbers were cut, so no one gained anything.</Text>
        </Section>
      )}
      {showLobby && (v.round ? <AfterGame session={session} v={v} onExit={onExit} /> : <Lobby session={session} v={v} invite={invite} practice={practice} toast={toast} />)}
    </View>
  );
}

// ---------------------------------------------------------------- after a game

/** After a round: only "Play again" (host, same grid and players) and "Exit" (home, where a new game can be made). */
function AfterGame({ session, v, onExit }: { session: RoomSession; v: SessionView; onExit: () => void }) {
  const settings = session.lastSettings;
  const canAgain = v.isHost && !!settings && session.canStart(session.lastCap);
  return (
    <View style={{ gap: 10 }}>
      {v.isHost ? (
        <Button title={canAgain ? 'Play again' : 'Waiting for players…'} disabled={!canAgain} onPress={() => settings && session.startGame(settings, session.lastCap)} />
      ) : (
        <Text style={[s.body, { textAlign: 'center' }]}>Waiting for the host to play again…</Text>
      )}
      <Button title="Exit" kind="secondary" onPress={onExit} />
    </View>
  );
}

// ---------------------------------------------------------------- lobby

function Lobby({ session, v, invite, practice, toast }: { session: RoomSession; v: SessionView; invite: RoomInvite; practice: boolean; toast: (t: string) => void }) {
  const last = session.lastSettings;
  const [cap, setCap] = useState<number>(MAX_PLAYERS);
  const link = inviteWebLink(invite);
  const lineup = session.lineup(cap);
  // Fixed rules: classic 5×5 grid, 7 seconds per turn. Not settings.
  const settings: RoundSettings = { size: 5, callMs: TURN_MS };
  const played = !!v.round;

  const share = async () => {
    const r = await shareInvite(`${session.nameOf(session.me)} invited you to a game of Bingo! Tap to join (no sign-up):`, link);
    if (r === 'copied') toast('Invite link copied — paste it to your friends');
  };

  return (
    <>
      {!practice && !played && (
        <Section title="Invite friends">
          <Text style={s.body}>Share this link. Anyone with it can join from a phone or browser — no account needed.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Share invite" onPress={share} style={{ flex: 1 }} />
            <Button
              title="Copy"
              kind="secondary"
              onPress={async () => {
                await copyText(link);
                toast('Link copied');
              }}
            />
          </View>
          <Text style={s.mono} selectable numberOfLines={2}>
            {link}
          </Text>
        </Section>
      )}

      <Section title={`Players (${v.peers.length})`} right={!practice && v.isHost ? <Text style={s.dim}>max {cap}</Text> : undefined}>
        {v.peers.map((p) => {
          const inLineup = lineup.some((l) => l.pk === p.pk);
          const kicked = session.isKicked(p.pk);
          return (
            <View key={p.pk} style={s.playerRow}>
              <Text style={[s.playerName, !inLineup && { opacity: 0.5 }]} numberOfLines={1}>
                {p.pk === v.hostPk ? '👑 ' : ''}
                {session.nameOf(p.pk)}
                {p.pk === v.me ? ' (you)' : ''}
              </Text>
              {v.isHost && p.pk !== v.me && !practice && (
                <Button small kind="ghost" title={kicked ? 'Add back' : 'Remove'} onPress={() => (kicked ? session.unkick(p.pk) : session.kick(p.pk))} />
              )}
              {!inLineup && !kicked && <Text style={s.dim}>waiting (full)</Text>}
            </View>
          );
        })}
        {!v.hostOnline && <Text style={[s.body, { color: colors.danger }]}>The host seems offline. If they don't come back, create a new game.</Text>}
      </Section>

      {v.isHost ? (
        <Section title={played ? 'Next round' : 'Start the game'}>
          {!practice && !played && (
            <>
              <Text style={s.label}>Number of players</Text>
              <View style={s.chips}>
                {[2, 3, 4, 5].map((n) => (
                  <Chip key={n} text={String(n)} active={cap === n} onPress={() => setCap(n)} label={`${n} players maximum`} />
                ))}
              </View>
            </>
          )}
          <Button
            title={session.canStart(cap) ? (played ? 'Play again' : `Start game (${lineup.length} players)`) : practice ? 'Start' : 'Waiting for players…'}
            disabled={!session.canStart(cap)}
            onPress={() => session.startGame(settings, cap)}
          />
          {!practice && lineup.length < 2 && <Text style={s.dim}>You need at least 2 players. Share the invite link above.</Text>}
        </Section>
      ) : (
        <Section title="Waiting">
          <Text style={s.body}>{played ? 'Waiting for the host to start the next round…' : 'Waiting for the host to start the game…'}</Text>
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- game

function Game({ session, v, width, prefs, toast }: { session: RoomSession; v: SessionView; width: number; prefs: Prefs; onPrefs: (p: Prefs) => void; toast: (t: string) => void }) {
  const rs = v.round!;
  const card = v.myCard;
  const prevTurn = useRef(false);
  useEffect(() => {
    if (v.myTurn && !prevTurn.current) buzz('light', prefs.haptics);
    prevTurn.current = v.myTurn;
  }, [v.myTurn]);

  if (!card) return null;

  if (v.phase === 'committing' && !v.myReady) {
    const total = card.cells.length;
    const placed = card.cells.filter((n) => n > 0).length;
    const full = placed === total;
    return (
      <>
        <Section title="Fill your grid">
          <Text style={s.body}>{full ? 'All set — tap Ready.' : `Tap the boxes in any order to place ${placed + 1}${placed + 1 < total ? `, ${placed + 2}, …` : ''} up to ${total}.`}</Text>
          <Text style={s.dim}>Locks in automatically in {Math.ceil(v.msToAutoReady / 1000)}s.</Text>
        </Section>
        <BingoCard card={card} cut={new Set()} width={width} onTap={(_n, idx) => session.placeNext(idx)} />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Undo" kind="secondary" disabled={placed === 0} onPress={() => session.undoPlace()} style={{ flex: 1 }} />
          <Button title="Clear" kind="secondary" disabled={placed === 0} onPress={() => session.clearCard()} style={{ flex: 1 }} />
        </View>
        {full ? (
          <Button title="Ready" onPress={() => session.ready()} />
        ) : (
          <Button title="Fill the rest for me" kind="ghost" onPress={() => session.fillRest()} />
        )}
      </>
    );
  }

  if (v.phase === 'committing' || v.phase === 'revealing') {
    return (
      <>
        <Section title={v.phase === 'committing' ? 'Waiting for everyone to lock in' : 'Picking the turn order fairly'}>
          {rs.players.map((p) => {
            const done = v.phase === 'committing' ? rs.commits[p.pk] !== undefined : rs.reveals[p.pk] !== undefined;
            return (
              <Text key={p.pk} style={s.body}>
                {done ? '✅' : '⏳'} {p.name}
                {p.pk === v.me ? ' (you)' : ''}
              </Text>
            );
          })}
          {rs.removed.length > 0 && <Text style={s.dim}>Removed for not responding: {rs.removed.map(session.nameOf).join(', ')}</Text>}
          <Loading text={v.phase === 'committing' ? 'Step 1/2 · locking in' : 'Step 2/2 · revealing'} />
        </Section>
        <BingoCard card={card} cut={new Set()} width={width} disabled />
      </>
    );
  }

  const finished = v.phase === 'finished';
  const lastCut = v.cuts.length ? v.cuts[v.cuts.length - 1] : null;
  const deciding = rs.firstValidClaimAt !== undefined && !finished;
  const turnSecs = Math.ceil(v.msLeftInTurn / 1000);

  const onTap = (n: number) => {
    if (finished || deciding) return;
    if (v.cutSet.has(n)) return toast(`${n} is already cut`);
    if (!v.myTurn) {
      buzz('error', prefs.haptics);
      return toast(v.currentCaller ? `Wait — it's ${session.nameOf(v.currentCaller)}'s turn` : 'Not started yet');
    }
    if (session.callNumber(n)) buzz('success', prefs.haptics);
  };

  return (
    <>
      {finished && <Result session={session} v={v} width={width} />}

      {!finished && (
        <View style={[s.turn, v.myTurn && { backgroundColor: colors.accent }]} accessibilityLiveRegion="assertive">
          {v.phase === 'countdown' ? (
            <Text style={s.turnText}>First turn in {Math.ceil(v.msToStart / 1000)}…</Text>
          ) : deciding ? (
            <Text style={s.turnText}>🎉 BINGO! Checking cards…</Text>
          ) : v.myTurn ? (
            <Text style={[s.turnText, { color: colors.ink }]}>Your turn — tap a number to cut it · {turnSecs}s</Text>
          ) : v.currentCaller ? (
            <Text style={s.turnText}>
              {session.nameOf(v.currentCaller)} is choosing… {v.msLeftInTurn > 0 ? `${turnSecs}s` : '(waiting)'}
            </Text>
          ) : (
            <Text style={s.turnText}>Waiting…</Text>
          )}
          {lastCut && (
            <Text style={[s.dim, v.myTurn && { color: colors.ink }]}>
              Last cut: <Text style={{ fontWeight: '900' }}>{lastCut.n}</Text> by {session.nameOf(lastCut.by)}
            </Text>
          )}
        </View>
      )}

      <BingoCard card={card} cut={v.cutSet} width={width} onTap={onTap} disabled={finished} lastCut={lastCut?.n} />

      {!finished && (
        <Section title="Turn order">
          {v.turnOrder.map((pk, i) => {
            const out = rs.out.has(pk);
            return (
              <Text key={pk} style={[s.body, out && { opacity: 0.45, textDecorationLine: 'line-through' }]} numberOfLines={1}>
                {v.currentCaller === pk ? '▶ ' : `${i + 1}. `}
                {session.nameOf(pk)}
                {pk === v.me ? ' (you)' : ''}
                {rs.disqualified.has(pk) ? '  ⚠️ disqualified' : out ? '  (left)' : ''}
              </Text>
            );
          })}
          {rs.warnings.slice(-3).map((w, i) => (
            <Text key={i} style={[s.dim, { color: colors.danger }]}>
              ⚠️ {w}
            </Text>
          ))}
        </Section>
      )}
    </>
  );
}

function Result({ session, v, width }: { session: RoomSession; v: SessionView; width: number }) {
  const rs = v.round!;
  const r = v.result!;
  const iWon = r.winner === v.me;
  const winnerName = r.winner ? session.nameOf(r.winner) : null;
  let why = '';
  if (r.reason === 'caller') why = `${r.tied.map(session.nameOf).join(' & ')} all completed on ${r.n}. ${winnerName} cut that number, so they win the tie.`;
  else if (r.reason === 'random') why = `${r.tied.map(session.nameOf).join(' & ')} all completed on ${r.n}, cut by ${session.nameOf(r.caller!)}. The tie was broken at random (fair shared draw).`;
  else if (r.reason === 'single') why = `Completed the last line when ${r.caller === r.winner ? 'they' : session.nameOf(r.caller!)} cut ${r.n}.`;
  else if (r.reason === 'lastStanding') why = 'Everyone else left the game.';
  else why = 'Nobody is left to win.';
  const winnerCells = r.winner && r.winner !== v.me ? rs.claims[r.winner] : undefined;
  const cutAtWin = new Set(v.cuts.slice(0, r.index + 1).map((c) => c.n));
  return (
    <View style={[s.result, iWon && { backgroundColor: colors.accent }]} accessibilityLiveRegion="assertive">
      <Text style={[s.resultTitle, iWon && { color: colors.ink }]}>{iWon ? '🎉 BINGO! You won!' : '🏁 Game over'}</Text>
      {winnerName && (
        <Text style={[s.body, iWon && { color: colors.ink }]}>
          Winner: <Text style={{ fontWeight: '900' }}>{winnerName}</Text>
        </Text>
      )}
      <Text style={[s.dim, { textAlign: 'center' }, iWon && { color: colors.ink }]}>{why}</Text>
      {winnerCells && (
        <View style={{ marginTop: 8, gap: 6 }}>
          <Text style={s.dim}>{winnerName}'s grid:</Text>
          <BingoCard card={{ size: rs.settings.size, cells: winnerCells }} cut={cutAtWin} width={Math.min(width - 32, 260)} disabled />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  back: { minWidth: 80, minHeight: 44, justifyContent: 'center' },
  backText: { color: colors.accent, fontSize: 17, fontWeight: '700' },
  topTitle: { color: colors.text, fontSize: 17, fontWeight: '800', flex: 1, textAlign: 'center' },
  scroll: { padding: 12, paddingBottom: 48 },
  body: { color: colors.text, fontSize: 15, lineHeight: 22 },
  dim: { color: colors.textDim, fontSize: 13, lineHeight: 19 },
  label: { color: colors.text, fontWeight: '700', marginTop: 4 },
  mono: { color: colors.textDim, fontSize: 11, fontFamily: 'monospace' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  playerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 40 },
  playerName: { color: colors.text, fontSize: 16, fontWeight: '700', flex: 1 },
  turn: { backgroundColor: colors.bg2, borderRadius: 14, padding: 14, gap: 4, alignItems: 'center' },
  turnText: { color: colors.text, fontSize: 18, fontWeight: '900', textAlign: 'center' },
  callArea: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  ball: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: '#fff' },
  ballSmall: { color: '#fff', fontWeight: '800', fontSize: 14 },
  ballNum: { color: '#fff', fontWeight: '900', fontSize: 38, fontVariant: ['tabular-nums'] },
  recent: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', minHeight: 34 },
  mini: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', opacity: 0.9 },
  miniText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  progress: { height: 6, backgroundColor: colors.line, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: colors.accent },
  bingoBtn: { backgroundColor: colors.danger, borderRadius: radius.l, paddingVertical: 18, alignItems: 'center', borderBottomWidth: 5, borderBottomColor: '#B8304A' },
  bingoText: { color: '#fff', fontSize: 30, fontWeight: '900', letterSpacing: 3 },
  result: { backgroundColor: colors.bg2, borderRadius: radius.m, padding: 18, gap: 8, alignItems: 'center' },
  resultTitle: { color: colors.text, fontSize: 26, fontWeight: '900', textAlign: 'center' },
  proof: { color: colors.textDim, fontSize: 11, textAlign: 'center', marginTop: 6 },
  board: { backgroundColor: colors.bg2, borderRadius: radius.m, padding: 10, gap: 8 },
  boardHead: { width: 22, fontWeight: '900', fontSize: 16 },
  boardCell: { width: 28, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.06)' },
  boardText: { color: colors.textDim, fontSize: 11, fontWeight: '700' },
  notice: { backgroundColor: 'rgba(255,92,122,0.15)', borderColor: colors.danger, borderWidth: 1, borderRadius: radius.m, padding: 12, gap: 6 },
  noticeText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  toast: { position: 'absolute', bottom: 24, left: 24, right: 24, backgroundColor: '#000C', padding: 14, borderRadius: 12, alignItems: 'center' },
  toastText: { color: '#fff', fontWeight: '700', textAlign: 'center' },
});
