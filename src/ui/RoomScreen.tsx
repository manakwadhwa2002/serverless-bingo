import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { callLabel, columnOf, GridSize, maxNumber } from '../engine/card';
import { RoundSettings } from '../engine/fairness';
import { PATTERNS, PatternId, winningCells } from '../engine/patterns';
import { CALL_SPEEDS, MAX_PLAYERS } from '../engine/protocol';
import { inviteWebLink, RoomInvite } from '../net/links';
import { RoomSession, SessionView } from '../session/RoomSession';
import { useAds } from '../ads/AdProvider';
import { buzz, copyText, shareInvite } from '../lib/platform';
import { Prefs } from '../lib/storage';
import { BingoCard } from './BingoCard';
import { Button, Chip, Loading, RelayDot, Section } from './components';
import { colors, radius } from './theme';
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
  const contentWidth = Math.min(width - 24, 480);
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
  return (
    <View style={{ flex: 1 }}>
      <Shell onBack={exit} title={practiceBots ? 'Practice game' : `Room ${invite.roomId.slice(0, 6)}`} right={practiceBots ? undefined : <RelayDot {...v.relays} />}>
        <RoomBody session={session} v={v} invite={invite} practice={practiceBots > 0} width={contentWidth} prefs={prefs} onPrefs={onPrefs} toast={showToast} />
      </Shell>
      {toast && (
        <View style={s.toast} accessibilityLiveRegion="polite" pointerEvents="none">
          <Text style={s.toastText}>{toast}</Text>
        </View>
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
}: {
  session: RoomSession;
  v: SessionView;
  invite: RoomInvite;
  practice: boolean;
  width: number;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  toast: (t: string) => void;
}) {
  const ads = useAds();
  const rs = v.round;
  const adsShown = useRef(new Set<string>());
  const endAdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (endAdTimer.current && clearTimeout(endAdTimer.current)), []);

  // Ads at game start and game end. They overlay the screen but never pause the shared clock.
  useEffect(() => {
    if (!rs || !v.inRound) return;
    const startKey = `start:${rs.round}`;
    const endKey = `end:${rs.round}`;
    if ((v.phase === 'countdown' || v.phase === 'playing') && !adsShown.current.has(startKey)) {
      adsShown.current.add(startKey);
      if (v.phase === 'countdown') ads.showInterstitial('game_start');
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
          {v.calledCount > 0 && <Text style={s.dim}>Last call: {callLabel(v.called[v.calledCount - 1])}</Text>}
        </Section>
      )}
      {v.phase === 'aborted' && rs?.aborted && (
        <Section title="Round cancelled">
          <Text style={s.body}>{rs.aborted.reason}</Text>
          <Text style={s.dim}>No numbers were drawn, so no one gained anything.</Text>
        </Section>
      )}
      {showLobby && <Lobby session={session} v={v} invite={invite} practice={practice} toast={toast} />}
    </View>
  );
}

// ---------------------------------------------------------------- lobby

function Lobby({ session, v, invite, practice, toast }: { session: RoomSession; v: SessionView; invite: RoomInvite; practice: boolean; toast: (t: string) => void }) {
  const last = session.lastSettings;
  const [size, setSize] = useState<GridSize>(last?.size ?? 5);
  const [pattern, setPattern] = useState<PatternId>(last?.pattern ?? 'line');
  const [callMs, setCallMs] = useState<number>(last?.callMs ?? 5000);
  const [cap, setCap] = useState<number>(MAX_PLAYERS);
  const link = inviteWebLink(invite);
  const lineup = session.lineup(cap);
  const settings: RoundSettings = { size, pattern, callMs };
  const played = !!v.round;

  const share = async () => {
    const r = await shareInvite(`${session.nameOf(session.me)} invited you to a game of Bingo! Tap to join (no sign-up):`, link);
    if (r === 'copied') toast('Invite link copied — paste it to your friends');
  };

  return (
    <>
      {!practice && (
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
        <Section title={played ? 'Next round' : 'Game settings'}>
          <Text style={s.label}>Card size</Text>
          <View style={s.chips}>
            {([3, 4, 5] as GridSize[]).map((n) => (
              <Chip key={n} text={`${n}×${n}`} active={size === n} onPress={() => setSize(n)} label={`${n} by ${n} card, numbers 1 to ${maxNumber(n)}`} />
            ))}
          </View>
          <Text style={s.label}>Winning pattern</Text>
          <View style={s.chips}>
            {PATTERNS.map((p) => (
              <Chip key={p.id} text={p.name} active={pattern === p.id} onPress={() => setPattern(p.id)} label={`${p.name}: ${p.description}`} />
            ))}
          </View>
          <Text style={s.dim}>{PATTERNS.find((p) => p.id === pattern)!.description}</Text>
          <Text style={s.label}>Calling speed</Text>
          <View style={s.chips}>
            {CALL_SPEEDS.map((ms) => (
              <Chip key={ms} text={ms === 3000 ? 'Fast 3s' : ms === 5000 ? 'Normal 5s' : 'Relaxed 8s'} active={callMs === ms} onPress={() => setCallMs(ms)} />
            ))}
          </View>
          {!practice && (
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

function Game({ session, v, width, prefs, onPrefs, toast }: { session: RoomSession; v: SessionView; width: number; prefs: Prefs; onPrefs: (p: Prefs) => void; toast: (t: string) => void }) {
  const rs = v.round!;
  const [daubs, setDaubs] = useState<{ round: number; set: Set<number> }>({ round: rs.round, set: new Set() });
  const [showBoard, setShowBoard] = useState(false);
  const daubSet = daubs.round === rs.round ? daubs.set : new Set<number>();
  const calledSet = useMemo(() => new Set(v.called), [v.calledCount, rs.round]);
  const card = v.myCard;
  const effectiveDaubs = prefs.autoDaub && card ? new Set(card.cells.filter((n) => calledSet.has(n))) : daubSet;

  if (v.phase === 'committing' || v.phase === 'revealing') {
    return (
      <Section title="Shuffling fairly">
        <Text style={s.body}>
          Every player's phone adds a secret random number. The cards and the call order come from all of them combined, so no one — not even the host — can rig
          the game.
        </Text>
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
        <Loading text={v.phase === 'committing' ? 'Step 1/2 · locking in secrets' : 'Step 2/2 · revealing secrets'} />
      </Section>
    );
  }
  if (!card || !rs.derived) return null;
  const d = rs.derived;
  const lastCall = v.calledCount > 0 ? v.called[v.calledCount - 1] : null;
  const finished = v.phase === 'finished';
  const winCalled = new Set(d.order.slice(0, d.winIndex + 1));
  const iWon = finished && v.winners.includes(v.me);
  const highlight = finished && iWon ? new Set(winningCells(card, winCalled, rs.settings.pattern)) : undefined;
  const pattern = PATTERNS.find((p) => p.id === rs.settings.pattern)!;

  const onTap = (n: number) => {
    if (finished) return;
    if (!calledSet.has(n)) {
      buzz('error', prefs.haptics);
      toast(`${n} hasn't been called yet`);
      return;
    }
    if (prefs.autoDaub) return;
    buzz('light', prefs.haptics);
    const next = new Set(daubSet);
    next.has(n) ? next.delete(n) : next.add(n);
    setDaubs({ round: rs.round, set: next });
  };

  const onBingo = () => {
    if (session.claimBingo()) {
      buzz('success', prefs.haptics);
    } else {
      buzz('error', prefs.haptics);
      toast(`Not a bingo yet — you need: ${pattern.description.toLowerCase()}`);
    }
  };

  return (
    <>
      {finished && <Result session={session} v={v} width={width} iWon={iWon} />}

      {!finished && (
        <View style={s.callArea}>
          {v.phase === 'countdown' ? (
            <View style={[s.ball, { backgroundColor: colors.bg2 }]}>
              <Text style={s.ballSmall}>Starts in</Text>
              <Text style={s.ballNum}>{Math.ceil(v.msToStart / 1000)}</Text>
            </View>
          ) : (
            lastCall && (
              <View style={[s.ball, { backgroundColor: colors.cols[columnOf(lastCall)] }]} accessibilityLiveRegion="assertive" accessibilityLabel={`Called ${callLabel(lastCall)}`}>
                <Text style={s.ballSmall}>{'BINGO'[columnOf(lastCall)]}</Text>
                <Text style={s.ballNum}>{lastCall}</Text>
              </View>
            )
          )}
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={s.dim}>
              {pattern.name} · call {v.calledCount}/{d.order.length}
            </Text>
            <View style={s.recent}>
              {v.called
                .slice(Math.max(0, v.calledCount - 7), Math.max(0, v.calledCount - 1))
                .reverse()
                .map((n) => (
                  <View key={n} style={[s.mini, { backgroundColor: colors.cols[columnOf(n)] }]}>
                    <Text style={s.miniText}>{n}</Text>
                  </View>
                ))}
            </View>
            {v.phase === 'playing' && (
              <View style={s.progress}>
                <View style={[s.progressFill, { width: `${100 - (v.msToNextCall / rs.settings.callMs) * 100}%` }]} />
              </View>
            )}
          </View>
        </View>
      )}

      <BingoCard card={card} daubed={effectiveDaubs} called={calledSet} highlight={highlight} width={width} onTap={onTap} disabled={finished} />

      {!finished && (
        <Pressable
          onPress={onBingo}
          disabled={v.phase !== 'playing'}
          accessibilityRole="button"
          accessibilityLabel="Call bingo"
          style={({ pressed }) => [s.bingoBtn, v.phase !== 'playing' && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.97 }] }]}
        >
          <Text style={s.bingoText}>BINGO!</Text>
        </Pressable>
      )}

      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <Chip text={prefs.autoDaub ? 'Auto-mark: on' : 'Auto-mark: off'} active={prefs.autoDaub} onPress={() => onPrefs({ ...prefs, autoDaub: !prefs.autoDaub })} label="Toggle automatic marking" />
        <Chip text={showBoard ? 'Hide all calls' : 'All calls'} active={showBoard} onPress={() => setShowBoard(!showBoard)} />
      </View>
      {showBoard && <CallBoard max={d.order.length} called={calledSet} />}

      <Section title="Players">
        {rs.players.map((p) => (
          <Text key={p.pk} style={s.body} numberOfLines={1}>
            {p.pk === v.hostPk ? '👑 ' : '• '}
            {p.name}
            {p.pk === v.me ? ' (you)' : ''}
            {rs.falseClaims.includes(p.pk) ? '  ⚠️ false bingo' : ''}
          </Text>
        ))}
      </Section>
    </>
  );
}

function CallBoard({ max, called }: { max: number; called: ReadonlySet<number> }) {
  const cols = max / 15;
  return (
    <View style={s.board} accessibilityLabel="All called numbers">
      {[...Array(cols)].map((_, c) => (
        <View key={c} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
          <Text style={[s.boardHead, { color: colors.cols[c] }]}>{'BINGO'[c]}</Text>
          {[...Array(15)].map((_, k) => {
            const n = c * 15 + k + 1;
            const on = called.has(n);
            return (
              <View key={n} style={[s.boardCell, on && { backgroundColor: colors.cols[c] }]}>
                <Text style={[s.boardText, on && { color: '#fff' }]}>{n}</Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Result({ session, v, width, iWon }: { session: RoomSession; v: SessionView; width: number; iWon: boolean }) {
  const rs = v.round!;
  const d = rs.derived!;
  const winnerNames = v.winners.map(session.nameOf);
  const winCall = d.order[d.winIndex];
  const others = v.winners.filter((w) => w !== v.me);
  const winCalled = new Set(d.order.slice(0, d.winIndex + 1));
  return (
    <View style={[s.result, iWon && { backgroundColor: colors.accent }]} accessibilityLiveRegion="assertive">
      <Text style={[s.resultTitle, iWon && { color: colors.ink }]}>{iWon ? (v.winners.length > 1 ? '🎉 You share the win!' : '🎉 BINGO! You won!') : '🏁 Game over'}</Text>
      <Text style={[s.body, iWon && { color: colors.ink }]}>
        {v.winners.length > 1 ? 'Shared win: ' : 'Winner: '}
        <Text style={{ fontWeight: '900' }}>{winnerNames.join(' & ')}</Text>
      </Text>
      <Text style={[s.dim, iWon && { color: colors.ink }]}>
        Completed on call #{d.winIndex + 1} ({callLabel(winCall)}).{' '}
        {rs.finished!.reason === 'claim' ? `Called by ${rs.finished!.claimedBy.map(session.nameOf).join(', ')}.` : 'Nobody shouted in time, so the app called it.'}
      </Text>
      {!iWon && others.length > 0 && (
        <View style={{ marginTop: 8 }}>
          <Text style={s.dim}>{session.nameOf(others[0])}'s winning card:</Text>
          <BingoCard
            card={d.cards[others[0]]}
            daubed={new Set(d.cards[others[0]].cells.filter((n) => winCalled.has(n)))}
            called={winCalled}
            highlight={new Set(winningCells(d.cards[others[0]], winCalled, rs.settings.pattern))}
            width={Math.min(width - 32, 260)}
          />
        </View>
      )}
      <Text style={[s.proof, iWon && { color: colors.ink }]} selectable>
        Fairness proof · seed {d.seedHex.slice(0, 16)}… · verified independently on every phone
      </Text>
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
