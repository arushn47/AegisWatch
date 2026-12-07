import type { SupabaseClient } from '@supabase/supabase-js';
import type { DisasterEvent } from '../types/disaster';
import { haversineKm } from './sosBeacons';

export type ReadinessCategory =
  | 'WATER_FOOD'
  | 'MEDICAL'
  | 'DOCUMENTS'
  | 'POWER_COMMS'
  | 'EVACUATION';

export interface ReadinessProfile {
  home_label: string;
  latitude: number | null;
  longitude: number | null;
  household_size: number;
  meeting_point: string;
}

export interface ChecklistItem {
  item_key: string;
  category: ReadinessCategory;
  label: string;
  is_packed: boolean;
  hazardTag?: string;
}

export interface HazardRiskSignal {
  hazard: string;
  level: 'HIGH' | 'ELEVATED' | 'MODERATE';
  nearbyCount: number;
  reason: string;
}

export interface RegionalRiskAssessment {
  overallTier: 'HIGH' | 'ELEVATED' | 'LOW';
  signals: HazardRiskSignal[];
  recommendedExtras: Omit<ChecklistItem, 'is_packed'>[];
}

export const BASE_GOBAG_ITEMS: Omit<ChecklistItem, 'is_packed'>[] = [
  {
    item_key: 'water_3days',
    category: 'WATER_FOOD',
    label: 'Potable Water Reserve (4L / person / day × 3 days)',
  },
  {
    item_key: 'rations_72h',
    category: 'WATER_FOOD',
    label: '72-Hour Non-Perishable Food & Manual Can Opener',
  },
  {
    item_key: 'first_aid_kit',
    category: 'MEDICAL',
    label: 'Trauma First-Aid Kit, Antiseptic & Bandages',
  },
  {
    item_key: 'rx_meds_7d',
    category: 'MEDICAL',
    label: '7-Day Prescription Medications & Medical Copies',
  },
  {
    item_key: 'id_docs_pouch',
    category: 'DOCUMENTS',
    label: 'Waterproof Pouch: IDs, Passport, Insurance & Emergency Cash',
  },
  {
    item_key: 'contacts_card',
    category: 'DOCUMENTS',
    label: 'Laminated Emergency Contacts & Family Meeting Point Card',
  },
  {
    item_key: 'power_bank_20k',
    category: 'POWER_COMMS',
    label: 'Charged 20,000mAh Power Bank + Multi-Tip Cables',
  },
  {
    item_key: 'flashlight_whistle',
    category: 'POWER_COMMS',
    label: 'LED Flashlight, Spare Batteries & Rescue Whistle',
  },
  {
    item_key: 'evac_clothing',
    category: 'EVACUATION',
    label: 'Sturdy Closed-Toe Shoes, Rain Poncho & Thermal Blanket',
  },
  {
    item_key: 'multi_tool_mask',
    category: 'EVACUATION',
    label: 'Multi-Tool, Work Gloves & N95 Dust Respirators',
  },
];

const LOCAL_PROFILE_KEY = 'aegis_readiness_profile_v1';
const LOCAL_CHECKLIST_KEY = 'aegis_readiness_checklist_v1';

/**
 * Deterministic regional hazard analysis (RULE 1.1: pure rule-based telemetry,
 * zero AI inference). Cross-references user's home coordinates against live
 * feed events + deterministic geographic exposure belts.
 */
export function analyzeRegionalHazards(
  lat: number | null,
  lng: number | null,
  liveIncidents: DisasterEvent[]
): RegionalRiskAssessment {
  if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
    return {
      overallTier: 'ELEVATED',
      signals: [
        {
          hazard: 'BASELINE MULTI-HAZARD',
          level: 'MODERATE',
          nearbyCount: 0,
          reason: 'Set home coordinates to cross-reference live telemetry within 1,500 km.',
        },
      ],
      recommendedExtras: [],
    };
  }

  const nearby = liveIncidents.filter((ev) => {
    const [eLat, eLng] = ev.coordinates;
    return haversineKm(lat, lng, eLat, eLng) <= 1500;
  });

  const countByType = (types: string[]) =>
    nearby.filter((e) => types.includes(e.type)).length;

  const quakeCount = countByType(['EARTHQUAKE']);
  const floodStormCount = countByType(['FLOOD', 'CYCLONE', 'TSUNAMI']);
  const fireCount = countByType(['WILDFIRE', 'VOLCANO', 'HEATWAVE']);

  // Deterministic geographic exposure heuristics (Himalayan belt, Ring of Fire, Coastal Tropics)
  const inHimalayanBelt = lat >= 20 && lat <= 38 && lng >= 68 && lng <= 98;
  const inPacificRim = lng >= 120 || lng <= -100;
  const inTropicalCycloneBelt = Math.abs(lat) >= 5 && Math.abs(lat) <= 32;

  const signals: HazardRiskSignal[] = [];
  const recommendedExtras: Omit<ChecklistItem, 'is_packed'>[] = [];

  if (quakeCount > 0 || inHimalayanBelt || inPacificRim) {
    const high = quakeCount >= 3 || nearby.some((e) => e.type === 'EARTHQUAKE' && (e.severity === 'CRITICAL' || e.severity === 'HIGH'));
    signals.push({
      hazard: 'SEISMIC / STRUCTURAL',
      level: high ? 'HIGH' : 'ELEVATED',
      nearbyCount: quakeCount,
      reason:
        quakeCount > 0
          ? `${quakeCount} active earthquake event(s) within 1,500 km.`
          : 'Located within active tectonic/seismic belt baseline.',
    });
    recommendedExtras.push({
      item_key: 'extra_quake_wrench',
      category: 'EVACUATION',
      label: 'Gas/Water Shutoff Wrench & Heavy Leather Debris Gloves',
      hazardTag: 'SEISMIC',
    });
  }

  if (floodStormCount > 0 || inTropicalCycloneBelt) {
    const high = floodStormCount >= 2 || nearby.some((e) => ['FLOOD', 'CYCLONE', 'TSUNAMI'].includes(e.type) && (e.severity === 'CRITICAL' || e.severity === 'HIGH'));
    signals.push({
      hazard: 'HYDROLOGICAL / CYCLONE',
      level: high ? 'HIGH' : 'ELEVATED',
      nearbyCount: floodStormCount,
      reason:
        floodStormCount > 0
          ? `${floodStormCount} flood/cyclone/tsunami alert(s) within 1,500 km.`
          : 'Tropical/monsoon storm corridor exposure.',
    });
    recommendedExtras.push({
      item_key: 'extra_water_tabs',
      category: 'WATER_FOOD',
      label: 'Water Purification Tablets & Waterproof Dry-Bag (20L)',
      hazardTag: 'FLOOD / STORM',
    });
  }

  if (fireCount > 0) {
    signals.push({
      hazard: 'WILDFIRE / THERMAL',
      level: fireCount >= 2 ? 'HIGH' : 'MODERATE',
      nearbyCount: fireCount,
      reason: `${fireCount} wildfire/thermal anomaly event(s) within 1,500 km.`,
    });
    recommendedExtras.push({
      item_key: 'extra_smoke_goggles',
      category: 'MEDICAL',
      label: 'Sealed Smoke Goggles & Extra P100/N95 Respirator Pack',
      hazardTag: 'WILDFIRE',
    });
  }

  if (signals.length === 0) {
    signals.push({
      hazard: 'REGIONAL BASELINE',
      level: 'MODERATE',
      nearbyCount: nearby.length,
      reason: `${nearby.length} active telemetry events detected within 1,500 km.`,
    });
  }

  const overallTier: RegionalRiskAssessment['overallTier'] = signals.some((s) => s.level === 'HIGH')
    ? 'HIGH'
    : signals.some((s) => s.level === 'ELEVATED')
      ? 'ELEVATED'
      : 'LOW';

  return { overallTier, signals, recommendedExtras };
}

export function computeReadinessScore(
  items: ChecklistItem[],
  profile: ReadinessProfile
): number {
  const total = items.length;
  if (total === 0) return 0;
  const packed = items.filter((i) => i.is_packed).length;
  const itemRatio = packed / total; // 85% weight
  const profileBonus =
    (profile.latitude !== null && profile.longitude !== null ? 0.08 : 0) +
    (profile.meeting_point.trim().length > 0 ? 0.07 : 0);
  return Math.min(100, Math.round(itemRatio * 85 + profileBonus * 100));
}

export function loadLocalReadiness(): {
  profile: ReadinessProfile;
  packedMap: Record<string, boolean>;
} {
  const defaultProfile: ReadinessProfile = {
    home_label: '',
    latitude: null,
    longitude: null,
    household_size: 1,
    meeting_point: '',
  };
  if (typeof window === 'undefined') return { profile: defaultProfile, packedMap: {} };
  try {
    const rawProf = localStorage.getItem(LOCAL_PROFILE_KEY);
    const rawCheck = localStorage.getItem(LOCAL_CHECKLIST_KEY);
    return {
      profile: rawProf ? { ...defaultProfile, ...JSON.parse(rawProf) } : defaultProfile,
      packedMap: rawCheck ? JSON.parse(rawCheck) : {},
    };
  } catch {
    return { profile: defaultProfile, packedMap: {} };
  }
}

export function saveLocalReadiness(
  profile: ReadinessProfile,
  packedMap: Record<string, boolean>
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(profile));
    localStorage.setItem(LOCAL_CHECKLIST_KEY, JSON.stringify(packedMap));
  } catch {
    /* ignore quota errors */
  }
}

export async function fetchReadinessFromDb(
  client: SupabaseClient,
  userId: string
): Promise<{
  profile: ReadinessProfile | null;
  packedMap: Record<string, boolean>;
  schemaReady: boolean;
}> {
  try {
    const [profRes, listRes] = await Promise.all([
      client.from('readiness_profiles').select('*').eq('user_id', userId).maybeSingle(),
      client.from('readiness_checklists').select('*').eq('user_id', userId),
    ]);

    if (profRes.error || listRes.error) {
      return { profile: null, packedMap: {}, schemaReady: false };
    }

    const p = profRes.data;
    const profile: ReadinessProfile | null = p
      ? {
          home_label: p.home_label || '',
          latitude: p.latitude ?? null,
          longitude: p.longitude ?? null,
          household_size: p.household_size ?? 1,
          meeting_point: p.meeting_point || '',
        }
      : null;

    const packedMap: Record<string, boolean> = {};
    for (const row of listRes.data ?? []) {
      packedMap[row.item_key] = Boolean(row.is_packed);
    }

    return { profile, packedMap, schemaReady: true };
  } catch {
    return { profile: null, packedMap: {}, schemaReady: false };
  }
}

export async function upsertReadinessProfileDb(
  client: SupabaseClient,
  userId: string,
  profile: ReadinessProfile
): Promise<boolean> {
  try {
    const { error } = await client.from('readiness_profiles').upsert(
      {
        user_id: userId,
        home_label: profile.home_label || null,
        latitude: profile.latitude,
        longitude: profile.longitude,
        household_size: Math.max(1, Math.min(50, profile.household_size)),
        meeting_point: profile.meeting_point || null,
      },
      { onConflict: 'user_id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function upsertChecklistItemDb(
  client: SupabaseClient,
  userId: string,
  item: ChecklistItem
): Promise<boolean> {
  try {
    const { error } = await client.from('readiness_checklists').upsert(
      {
        user_id: userId,
        item_key: item.item_key,
        category: item.category,
        label: item.label,
        is_packed: item.is_packed,
      },
      { onConflict: 'user_id,item_key' }
    );
    return !error;
  } catch {
    return false;
  }
}
