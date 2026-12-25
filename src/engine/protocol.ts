import { GridSize, GRID_SIZES, maxNumber } from './card';
import { isHex64 } from './hash';
import { RoundSettings } from './fairness';
import { MAX_SLOTS } from './turns';

export const PROTOCOL_VERSION = 2;
export const MAX_PLAYERS = 5;
export const MIN_PLAYERS = 2;
/** Time (ms) each player has to cut a number. Fixed: not a setting. */
export const TURN_MS = 7000;
/** Accepted range for the turn time, so tuning TURN_MS never splits players on different app versions. */
const TURN_MS_MIN = 5000;
const TURN_MS_MAX = 30000;
export const MAX_NAME = 20;
export const MAX_ROUND = 10000;
const MAX_ATTEMPTS = 30;

export interface RosterPlayer {
  pk: string;
  name: string;
}

export type Message =
  | { t: 'hello'; name: string }
  | { t: 'leave' }
  | { t: 'roster'; round: number; players: RosterPlayer[]; settings: RoundSettings; removed: string[] }
  /** c = seed commitment, cc = card commitment (the card stays secret until a BINGO claim). */
  | { t: 'commit'; round: number; rh: string; c: string; cc: string }
  | { t: 'reveal'; round: number; ch: string; s: string }
  /** Cut number n in turn slot `slot`; v counts retries if an earlier attempt became invalid. */
  | { t: 'call'; round: number; slot: number; v: number; n: number }
  /** Sent by another player when the slot's owner has gone silent past the turn time. */
  | { t: 'skip'; round: number; slot: number }
  /** BINGO claim: reveals the card + salt so every peer can verify it against the commitment. */
  | { t: 'bingo'; round: number; cells: number[]; salt: string }
  /** Leaving mid-game: forfeits the win and all of this player's remaining turns. */
  | { t: 'resign'; round: number };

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
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 1) return null;
  return Array.from(cleaned).slice(0, MAX_NAME).join('');
}

const isRound = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_ROUND;
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

export function isValidSettings(s: any): s is RoundSettings {
  return s !== null && typeof s === 'object' && GRID_SIZES.includes(s.size as GridSize) && Number.isInteger(s.callMs) && s.callMs >= TURN_MS_MIN && s.callMs <= TURN_MS_MAX;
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
      return { t: 'roster', round: m.round, players, settings: { size: m.settings.size, callMs: m.settings.callMs }, removed: m.removed.slice() };
    }
    case 'commit':
      return isRound(m.round) && isHex64(m.rh) && isHex64(m.c) && isHex64(m.cc) ? { t: 'commit', round: m.round, rh: m.rh, c: m.c, cc: m.cc } : null;
    case 'reveal':
      return isRound(m.round) && isHex64(m.ch) && isHex64(m.s) ? { t: 'reveal', round: m.round, ch: m.ch, s: m.s } : null;
    case 'call':
      return isRound(m.round) && isInt(m.slot, 0, MAX_SLOTS - 1) && isInt(m.v, 0, MAX_ATTEMPTS) && isInt(m.n, 1, maxNumber(5))
        ? { t: 'call', round: m.round, slot: m.slot, v: m.v, n: m.n }
        : null;
    case 'skip':
      return isRound(m.round) && isInt(m.slot, 0, MAX_SLOTS - 1) ? { t: 'skip', round: m.round, slot: m.slot } : null;
    case 'bingo':
      return isRound(m.round) && Array.isArray(m.cells) && m.cells.length <= 25 && m.cells.every((n: unknown) => isInt(n, 1, 25)) && isHex64(m.salt)
        ? { t: 'bingo', round: m.round, cells: m.cells.slice(), salt: m.salt }
        : null;
    case 'resign':
      return isRound(m.round) ? { t: 'resign', round: m.round } : null;
    default:
      return null;
  }
}

export function rosterHash(roster: { round: number; players: RosterPlayer[]; settings: RoundSettings }, roomId: string, sha256Hex: (s: string) => string): string {
  const players = roster.players.map((p) => `${p.pk}:${p.name}`).join(',');
  const s = roster.settings;
  return sha256Hex(`sbingo/roster/v2|${roomId}|${roster.round}|${s.size}|${s.callMs}|${players}`);
}
