import { GridSize, GRID_SIZES } from './card';
import { isPatternId } from './patterns';
import { isHex64 } from './hash';
import { RoundSettings } from './fairness';

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 5;
export const MIN_PLAYERS = 2;
export const CALL_SPEEDS = [3000, 5000, 8000] as const;
export const MAX_NAME = 20;
export const MAX_ROUND = 10000;

export interface RosterPlayer {
  pk: string;
  name: string;
}

export type Message =
  | { t: 'hello'; name: string }
  | { t: 'leave' }
  | { t: 'roster'; round: number; players: RosterPlayer[]; settings: RoundSettings; removed: string[] }
  | { t: 'commit'; round: number; rh: string; c: string }
  | { t: 'reveal'; round: number; ch: string; s: string }
  | { t: 'claim'; round: number; i: number };

/** Envelope binds every message to one room so it cannot be replayed elsewhere. */
export interface Envelope {
  v: number;
  room: string;
  m: Message;
}

export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // strip control chars, bidi overrides and zero-width chars; collapse whitespace
  const cleaned = raw
    .replace(/[\t\n\r\v\f]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 1) return null;
  return Array.from(cleaned).slice(0, MAX_NAME).join('');
}

const isRound = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_ROUND;

export function isValidSettings(s: any): s is RoundSettings {
  return (
    s !== null &&
    typeof s === 'object' &&
    GRID_SIZES.includes(s.size as GridSize) &&
    isPatternId(s.pattern) &&
    (CALL_SPEEDS as readonly number[]).includes(s.callMs)
  );
}

/** Strict structural validation of untrusted input. Returns null if anything is off. */
export function parseEnvelope(raw: unknown, roomId: string): Message | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as any;
  if (e.v !== PROTOCOL_VERSION || e.room !== roomId || !e.m || typeof e.m !== 'object') return null;
  const m = e.m;
  switch (m.t) {
    case 'hello': {
      const name = sanitizeName(m.name);
      return name ? { t: 'hello', name } : null;
    }
    case 'leave':
      return { t: 'leave' };
    case 'roster': {
      if (!isRound(m.round) || !Array.isArray(m.players) || !isValidSettings(m.settings) || !Array.isArray(m.removed)) return null;
      if (m.players.length < 1 || m.players.length > MAX_PLAYERS || m.removed.length > 50) return null;
      const players: RosterPlayer[] = [];
      const seen = new Set<string>();
      for (const p of m.players) {
        const name = sanitizeName(p?.name);
        if (!p || !isHex64(p.pk) || !name || seen.has(p.pk)) return null;
        seen.add(p.pk);
        players.push({ pk: p.pk, name });
      }
      if (!m.removed.every(isHex64)) return null;
      const s = m.settings;
      return {
        t: 'roster',
        round: m.round,
        players,
        settings: { size: s.size, pattern: s.pattern, callMs: s.callMs },
        removed: m.removed.slice(),
      };
    }
    case 'commit':
      return isRound(m.round) && isHex64(m.rh) && isHex64(m.c) ? { t: 'commit', round: m.round, rh: m.rh, c: m.c } : null;
    case 'reveal':
      return isRound(m.round) && isHex64(m.ch) && isHex64(m.s) ? { t: 'reveal', round: m.round, ch: m.ch, s: m.s } : null;
    case 'claim':
      return isRound(m.round) && Number.isInteger(m.i) && m.i >= 0 && m.i < 100
        ? { t: 'claim', round: m.round, i: m.i }
        : null;
    default:
      return null;
  }
}

export function rosterHash(roster: { round: number; players: RosterPlayer[]; settings: RoundSettings }, roomId: string, sha256Hex: (s: string) => string): string {
  const players = roster.players.map((p) => `${p.pk}:${p.name}`).join(',');
  const s = roster.settings;
  return sha256Hex(`sbingo/roster/v1|${roomId}|${roster.round}|${s.size}|${s.pattern}|${s.callMs}|${players}`);
}
