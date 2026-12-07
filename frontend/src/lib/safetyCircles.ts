import type { SupabaseClient } from '@supabase/supabase-js';

export type CheckInStatus = 'UNKNOWN' | 'SAFE' | 'NEED_HELP';

export interface SafetyCircle {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
}

export interface SafetyCircleMember {
  id: string;
  circle_id: string;
  user_id: string;
  display_name: string;
  status: CheckInStatus;
  status_note: string | null;
  latitude: number | null;
  longitude: number | null;
  last_checkin_at: string | null;
  joined_at: string;
}

export interface CirclesLoadResult {
  circles: SafetyCircle[];
  membersByCircle: Record<string, SafetyCircleMember[]>;
  schemaReady: boolean;
}

export async function fetchMyCircles(
  client: SupabaseClient,
  userId: string
): Promise<CirclesLoadResult> {
  try {
    const { data: circlesData, error: circlesErr } = await client
      .from('safety_circles')
      .select('*')
      .order('created_at', { ascending: false });

    if (circlesErr) {
      console.warn('[safetyCircles] fetch skipped:', circlesErr.message);
      return { circles: [], membersByCircle: {}, schemaReady: false };
    }

    const circles = (circlesData ?? []) as SafetyCircle[];
    if (circles.length === 0) {
      return { circles: [], membersByCircle: {}, schemaReady: true };
    }

    const circleIds = circles.map((c) => c.id);
    const { data: membersData, error: membersErr } = await client
      .from('safety_circle_members')
      .select('*')
      .in('circle_id', circleIds)
      .order('joined_at', { ascending: true });

    if (membersErr) {
      console.warn('[safetyCircles] members fetch skipped:', membersErr.message);
      return { circles, membersByCircle: {}, schemaReady: false };
    }

    const membersByCircle: Record<string, SafetyCircleMember[]> = {};
    for (const c of circles) membersByCircle[c.id] = [];

    for (const m of (membersData ?? []) as SafetyCircleMember[]) {
      if (!membersByCircle[m.circle_id]) membersByCircle[m.circle_id] = [];
      membersByCircle[m.circle_id].push(m);
    }

    // Keep caller first in each list for quick visibility
    for (const cid of Object.keys(membersByCircle)) {
      membersByCircle[cid].sort((a, b) => {
        if (a.user_id === userId) return -1;
        if (b.user_id === userId) return 1;
        if (a.status === 'NEED_HELP' && b.status !== 'NEED_HELP') return -1;
        if (b.status === 'NEED_HELP' && a.status !== 'NEED_HELP') return 1;
        return a.display_name.localeCompare(b.display_name);
      });
    }

    return { circles, membersByCircle, schemaReady: true };
  } catch (err) {
    console.warn('[safetyCircles] fetch failed:', err);
    return { circles: [], membersByCircle: {}, schemaReady: false };
  }
}

export async function createSafetyCircle(
  client: SupabaseClient,
  name: string,
  displayName?: string
): Promise<{ ok: true; circle: SafetyCircle } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('create_safety_circle', {
      p_name: name.trim(),
      p_display_name: displayName?.trim() || null,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, circle: data as SafetyCircle };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export async function joinSafetyCircle(
  client: SupabaseClient,
  inviteCode: string,
  displayName?: string
): Promise<{ ok: true; circle: SafetyCircle } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('join_safety_circle', {
      p_invite_code: inviteCode.trim().toUpperCase(),
      p_display_name: displayName?.trim() || null,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, circle: data as SafetyCircle };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export async function updateCircleCheckIn(
  client: SupabaseClient,
  status: CheckInStatus,
  note?: string | null,
  coords?: [number, number] | null
): Promise<{ ok: boolean; updatedCount?: number; message?: string }> {
  try {
    const { data, error } = await client.rpc('update_circle_checkin', {
      p_status: status,
      p_note: note?.trim() || null,
      p_lat: coords ? coords[0] : null,
      p_lng: coords ? coords[1] : null,
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, updatedCount: Number(data ?? 0) };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export async function leaveSafetyCircle(
  client: SupabaseClient,
  circleId: string,
  userId: string
): Promise<{ ok: boolean; message?: string }> {
  try {
    const { error } = await client
      .from('safety_circle_members')
      .delete()
      .eq('circle_id', circleId)
      .eq('user_id', userId);
    if (error) return { ok: false, message: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String(err) };
  }
}

export function subscribeToCircleMembers(
  client: SupabaseClient,
  onChange: () => void
): () => void {
  let channel: ReturnType<SupabaseClient['channel']> | null = null;
  try {
    channel = client
      .channel('safety_circle_members_live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'safety_circle_members' },
        () => {
          onChange();
        }
      )
      .subscribe();
  } catch (err) {
    console.warn('[safetyCircles] realtime subscribe failed:', err);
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
