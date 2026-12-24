import { useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { randomBytes } from '@noble/hashes/utils.js';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex } from '../engine/hash';
import { MemoryBus } from '../net/memoryTransport';
import { NostrTransport } from '../net/nostrTransport';
import type { RoomInvite } from '../net/links';
import { RoomSession } from '../session/RoomSession';
import { loadSeedStore, roomSecretKey } from '../lib/storage';

const newSeedHex = () => bytesToHex(randomBytes(32));
const BOT_NAMES = ['Ruby (bot)', 'Milo (bot)', 'Ivy (bot)', 'Otto (bot)'];

export interface RoomHandle {
  session: RoomSession | null;
  error: string | null;
  leave: () => void;
}

/**
 * Owns one RoomSession for the lifetime of the room screen and drives its clock.
 * Practice mode runs the exact same protocol with local bots over an in-memory bus.
 */
export function useRoom(invite: RoomInvite, name: string, practiceBots = 0): RoomHandle {
  const [session, setSession] = useState<RoomSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useReducer((x: number) => x + 1, 0);
  const cleanupRef = useRef<(leaving?: Promise<void>) => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let s: RoomSession;
        const bots: RoomSession[] = [];
        let closeTransport: () => void;
        if (practiceBots > 0) {
          const bus = new MemoryBus();
          s = new RoomSession({ transport: bus.join(invite.hostPk), roomId: invite.roomId, hostPk: invite.hostPk, name, newSeedHex, minPlayers: 1 });
          for (let i = 0; i < practiceBots; i++) {
            const pk = getPublicKey(generateSecretKey());
            bots.push(new RoomSession({ transport: bus.join(pk), roomId: invite.roomId, hostPk: invite.hostPk, name: BOT_NAMES[i], newSeedHex }));
          }
          closeTransport = () => {};
        } else {
          const [sk, seeds] = await Promise.all([roomSecretKey(invite.roomId), loadSeedStore(invite.roomId)]);
          if (cancelled) return;
          const transport = new NostrTransport(invite.roomId, invite.key, sk);
          s = new RoomSession({ transport, roomId: invite.roomId, hostPk: invite.hostPk, name, newSeedHex, seeds });
          closeTransport = () => transport.close();
        }
        // Bots claim a little after their card completes, like a human would.
        const botClaimAt = new Map<RoomSession, number>();
        const timer = setInterval(() => {
          s.tick();
          for (const b of bots) {
            b.tick();
            const v = b.view();
            if (v.phase !== 'playing' || !v.round?.derived) continue;
            if (v.calledCount - 1 >= v.round.derived.completion[b.me]) {
              const at = botClaimAt.get(b) ?? Date.now() + 1200 + Math.random() * 2500;
              botClaimAt.set(b, at);
              if (Date.now() >= at) b.claimBingo();
            } else botClaimAt.delete(b);
          }
          force();
        }, 250);
        const appSub = AppState.addEventListener('change', (st) => {
          if (st !== 'active') return;
          s.reconnect(); // sockets often die while the app is in the background
          s.tick();
        });
        cleanupRef.current = (leaving?: Promise<void>) => {
          clearInterval(timer);
          appSub.remove();
          s.close();
          bots.forEach((b) => b.close());
          // Give the "leave" message a moment to reach a relay before closing sockets.
          if (leaving) leaving.finally(closeTransport);
          else closeTransport();
        };
        if (cancelled) cleanupRef.current();
        else setSession(s);
      } catch (e: any) {
        setError(e?.message ?? String(e));
      }
    })();
    return () => {
      cancelled = true;
      cleanupRef.current();
      cleanupRef.current = () => {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invite.roomId, practiceBots]);

  useEffect(() => {
    if (session) session.setName(name);
  }, [name, session]);

  return {
    session,
    error,
    leave: () => {
      const leaving = session?.leave();
      cleanupRef.current(leaving);
      cleanupRef.current = () => {};
    },
  };
}
