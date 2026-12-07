import type { SupabaseClient } from '@supabase/supabase-js';

export type InjuryStatus = 'NONE' | 'MINOR' | 'SEVERE' | 'CRITICAL';
export type BeaconStatus = 'OPEN' | 'CLAIMED' | 'DISPATCHED' | 'RESOLVED' | 'CANCELLED';

export interface SosBeacon {
  id: string;
  user_id: string;
  reporter_name: string;
  latitude: number;
  longitude: number;
  headcount: number;
  injury_status: InjuryStatus;
  battery_pct: number | null;
  notes: string | null;
  urgency_score: number;
  status: BeaconStatus;
  claimed_by: string | null;
  claimed_by_name: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

/**
 * Deterministic urgency score (0–100), mirroring `fn_compute_sos_urgency` in SQL.
 */
export function computeSosUrgency(
  injury: InjuryStatus,
  headcount: number,
  batteryPct: number | null
): number {
  const injuryBase =
    injury === 'CRITICAL' ? 60 : injury === 'SEVERE' ? 40 : injury === 'MINOR' ? 20 : 5;
  const batteryBonus =
    batteryPct === null || batteryPct === undefined
      ? 0
      : batteryPct <= 15
        ? 20
        : batteryPct <= 30
          ? 10
          : batteryPct <= 50
            ? 5
            : 0;
  const headcountBonus = Math.min(20, Math.max(1, headcount) * 3);
  return Math.min(100, Math.max(0, injuryBase + batteryBonus + headcountBonus));
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export async function fetchSosBeacons(
  client: SupabaseClient
): Promise<{ beacons: SosBeacon[]; schemaReady: boolean }> {
  try {
    const { data, error } = await client
      .from('sos_beacons')
      .select('*')
      .order('urgency_score', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.warn('[sosBeacons] fetch skipped:', error.message);
      return { beacons: [], schemaReady: false };
    }

    return { beacons: (data ?? []) as SosBeacon[], schemaReady: true };
  } catch (err) {
    console.warn('[sosBeacons] fetch failed:', err);
    return { beacons: [], schemaReady: false };
  }
}

export async function submitSosBeacon(
  client: SupabaseClient,
  userId: string,
  payload: {
    reporterName: string;
    latitude: number;
    longitude: number;
    headcount: number;
    injuryStatus: InjuryStatus;
    batteryPct: number | null;
    notes?: string;
  }
): Promise<{ ok: true; beacon: SosBeacon } | { ok: false; message: string }> {
  try {
    const { data, error } = await client
      .from('sos_beacons')
      .insert({
        user_id: userId,
        reporter_name: payload.reporterName.trim() || 'Citizen',
        latitude: payload.latitude,
        longitude: payload.longitude,
        headcount: Math.max(1, Math.min(500, payload.headcount)),
        injury_status: payload.injuryStatus,
        battery_pct: payload.batteryPct,
        notes: payload.notes?.trim() || null,
        status: 'OPEN',
      })
      .select('*')
      .single();

    if (error) return { ok: false, message: error.message };
    return { ok: true, beacon: data as SosBeacon };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export async function updateSosBeaconStatus(
  client: SupabaseClient,
  beaconId: string,
  status: BeaconStatus,
  responder?: { id: string; name: string }
): Promise<{ ok: boolean; message?: string }> {
  try {
    const patch: Record<string, unknown> = { status };
    if (status === 'CLAIMED' || status === 'DISPATCHED') {
      if (responder) {
        patch.claimed_by = responder.id;
        patch.claimed_by_name = responder.name;
      }
    } else if (status === 'OPEN') {
      patch.claimed_by = null;
      patch.claimed_by_name = null;
    }

    const { error } = await client.from('sos_beacons').update(patch).eq('id', beaconId);
    if (error) return { ok: false, message: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export async function toggleResponderRole(
  client: SupabaseClient,
  enable: boolean
): Promise<{ ok: true; role: string } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('toggle_responder_mode', {
      p_enable: enable,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, role: String(data || (enable ? 'responder' : 'user')) };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export function subscribeToSosBeacons(
  client: SupabaseClient,
  onChange: () => void
): () => void {
  let channel: ReturnType<SupabaseClient['channel']> | null = null;
  try {
    channel = client
      .channel('sos_beacons_live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sos_beacons' },
        () => {
          onChange();
        }
      )
      .subscribe();
  } catch (err) {
    console.warn('[sosBeacons] realtime subscribe failed:', err);
  }

  return () => {
    if (channel) {
      try {
        void client.removeChannel(channel);
      } catch {
        /* noop */
      }
    }
  };
}
