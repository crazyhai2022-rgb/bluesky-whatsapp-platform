/**
 * Smart sending for campaigns: new / low-limit WhatsApp numbers get their campaign messages in small batches
 * with a pause between batches, so Meta does not answer "too many messages in a short period".
 * Chat replies and automations are never slowed down; only messages with source='campaign'.
 */
import { q } from './db.js';

export const TIERS = ['TIER_50', 'TIER_250', 'TIER_1K', 'TIER_2K', 'TIER_10K', 'TIER_100K', 'TIER_UNLIMITED'];
export const TIER_CAP = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_2K: 2000, TIER_10K: 10000, TIER_100K: 100000 };
// batch size / pause (seconds) used by "Auto" for each Meta limit
const PROFILE = { TIER_50: [25, 180], TIER_250: [50, 180], TIER_1K: [100, 120], TIER_2K: [150, 90], TIER_10K: [200, 60], TIER_100K: [500, 60] };
export const DEFAULTS = { mode: 'auto', batch: 50, delay: 180, off_tier: 'TIER_10K' };

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export function settingsOf(cfg) {
  return {
    mode: ['auto', 'custom', 'off'].includes(cfg?.pace_mode) ? cfg.pace_mode : DEFAULTS.mode,
    batch: clampInt(cfg?.pace_batch, 1, 5000, DEFAULTS.batch),
    delay: clampInt(cfg?.pace_delay, 5, 3600, DEFAULTS.delay),
    off_tier: cfg?.pace_off_tier === 'NEVER' || TIERS.includes(cfg?.pace_off_tier) ? cfg.pace_off_tier : DEFAULTS.off_tier,
  };
}

/** What pacing does right now for this number: { on, batch, delay, per_min, reason } */
export function resolve(cfg) {
  const s = settingsOf(cfg);
  const tier = cfg?.messaging_limit && TIERS.includes(cfg.messaging_limit) ? cfg.messaging_limit : 'TIER_250'; // unknown limit = treat as a new number
  if (s.mode === 'off') return { on: false, reason: 'off', tier };
  if (s.off_tier !== 'NEVER' && TIERS.indexOf(tier) >= TIERS.indexOf(s.off_tier)) return { on: false, reason: 'warmed', tier }; // warm-up finished
  const [b, d] = s.mode === 'custom' ? [s.batch, s.delay] : PROFILE[tier] || [200, 60];
  return { on: true, batch: b, delay: d, per_min: Math.round((b * 60) / d * 10) / 10, reason: s.mode, tier };
}

const state = new Map(); // project -> { count, until, capUntil, capCheck }

function usedToday(pid) {
  return q.val(`SELECT COUNT(DISTINCT phone) FROM messages WHERE project_id=? AND direction='out' AND type='template' AND status IN ('sent','delivered','read') AND created_at>=?`, pid, new Date(Date.now() - 864e5).toISOString());
}

/** May the next campaign message of this project go out now? Counts it when yes. */
export function gate(pid, cfg) {
  const r = resolve(cfg);
  if (!r.on) return true;
  const st = state.get(pid) || { count: 0, until: 0, capHold: false, capCheck: 0 };
  state.set(pid, st);
  const t = Date.now();
  if (st.until > t) return false;
  const cap = TIER_CAP[r.tier];
  if (cap) { // the daily limit Meta gave this number: wait for it to free up instead of failing the rest
    if (t - st.capCheck > 30000) { st.capCheck = t; st.capHold = usedToday(pid) >= cap; }
    if (st.capHold) return false;
  }
  st.count++;
  if (st.count >= r.batch) { st.count = 0; st.until = t + r.delay * 1000; }
  return true;
}

/** Forget the running batch of a project (its settings changed). */
export const reset = (pid) => state.delete(pid);

/** Projects whose campaign messages must wait right now (so they do not crowd out chat replies in the queue). */
export function heldProjects() {
  const t = Date.now();
  return [...state].filter(([, s]) => s.until > t || s.capHold).map(([pid]) => pid);
}

/** For the campaigns screen. */
export function info(pid, cfg) {
  const r = resolve(cfg), st = state.get(pid);
  if (!r.on) return { on: false, reason: r.reason };
  const t = Date.now();
  return { on: true, batch: r.batch, delay: r.delay, per_min: r.per_min, waiting: st && st.until > t ? 'batch' : st?.capHold ? 'daily_limit' : null, next_at: st && st.until > t ? new Date(st.until).toISOString() : null };
}
