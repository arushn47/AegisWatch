'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  Crosshair,
  CheckSquare,
  Square,
  AlertTriangle,
  Backpack,
  X,
  Save,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DisasterEvent } from '../types/disaster';
import {
  BASE_GOBAG_ITEMS,
  analyzeRegionalHazards,
  computeReadinessScore,
  loadLocalReadiness,
  saveLocalReadiness,
  fetchReadinessFromDb,
  upsertReadinessProfileDb,
  upsertChecklistItemDb,
  type ReadinessProfile,
  type ChecklistItem,
  type ReadinessCategory,
} from '../lib/readiness';
import { EmergencyDisclaimer } from './EmergencyDisclaimer';

interface ReadinessModalProps {
  supabase: SupabaseClient;
  userId: string | null;
  incidents: DisasterEvent[];
  onClose: () => void;
  onScoreChange?: (score: number) => void;
}

const CATEGORY_LABELS: Record<ReadinessCategory, string> = {
  WATER_FOOD: 'Water & Rations',
  MEDICAL: 'Medical & Hygiene',
  DOCUMENTS: 'Documents & Cash',
  POWER_COMMS: 'Power & Comms',
  EVACUATION: 'Evacuation Gear',
};

export const ReadinessModal: React.FC<ReadinessModalProps> = ({
  supabase,
  userId,
  incidents,
  onClose,
  onScoreChange,
}) => {
  const [profile, setProfile] = useState<ReadinessProfile>({
    home_label: '',
    latitude: null,
    longitude: null,
    household_size: 1,
    meeting_point: '',
  });
  const [packedMap, setPackedMap] = useState<Record<string, boolean>>({});
  const [dbSynced, setDbSynced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  useEffect(() => {
    const local = loadLocalReadiness();
    setProfile(local.profile);
    setPackedMap(local.packedMap);

    if (!userId) return;
    void (async () => {
      const db = await fetchReadinessFromDb(supabase, userId);
      if (db.schemaReady) {
        setDbSynced(true);
        if (db.profile) setProfile(db.profile);
        if (Object.keys(db.packedMap).length > 0) setPackedMap(db.packedMap);
      }
    })();
  }, [supabase, userId]);

  const assessment = useMemo(
    () => analyzeRegionalHazards(profile.latitude, profile.longitude, incidents),
    [profile.latitude, profile.longitude, incidents]
  );

  const checklist: ChecklistItem[] = useMemo(() => {
    const combined = [...BASE_GOBAG_ITEMS, ...assessment.recommendedExtras];
    return combined.map((item) => ({
      ...item,
      is_packed: Boolean(packedMap[item.item_key]),
    }));
  }, [assessment.recommendedExtras, packedMap]);

  const score = useMemo(() => computeReadinessScore(checklist, profile), [checklist, profile]);

  useEffect(() => {
    if (onScoreChange) onScoreChange(score);
  }, [score, onScoreChange]);

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const next: ReadinessProfile = {
        ...profile,
        home_label: profile.home_label || 'Current GPS Sector',
        latitude: Number(pos.coords.latitude.toFixed(4)),
        longitude: Number(pos.coords.longitude.toFixed(4)),
      };
      setProfile(next);
      saveLocalReadiness(next, packedMap);
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    saveLocalReadiness(profile, packedMap);
    if (userId && dbSynced) {
      await upsertReadinessProfileDb(supabase, userId, profile);
    }
    setSaving(false);
    setSavedToast('Household preparedness profile saved.');
    setTimeout(() => setSavedToast(null), 3000);
  };

  const handleToggleItem = async (item: ChecklistItem) => {
    const nextPacked = !item.is_packed;
    const nextMap = { ...packedMap, [item.item_key]: nextPacked };
    setPackedMap(nextMap);
    saveLocalReadiness(profile, nextMap);

    if (userId && dbSynced) {
      await upsertChecklistItemDb(supabase, userId, { ...item, is_packed: nextPacked });
    }
  };

  const packedCount = checklist.filter((i) => i.is_packed).length;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl bg-surface-container border border-outline-variant/40 rounded-xl shadow-2xl relative overflow-hidden flex flex-col max-h-[90vh]">
        <div className="h-1 w-full bg-gradient-to-r from-primary via-emerald-400 to-amber-500" />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-outline-variant/25 bg-surface-container-low/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center">
              <Backpack className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="font-headline-sm text-lg font-bold text-on-surface">
                Hazard Readiness &amp; Go-Bag Tracker
              </h2>
              <p className="text-xs text-on-surface-variant">
                Deterministic regional risk profile + persistent household checklist
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            type="button"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-outline hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
            aria-label="Close Readiness Tracker"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
          {/* Score & Regional Risk Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/30 flex items-center justify-between">
              <div>
                <span className="font-label-mono-sm text-[10px] uppercase tracking-wider text-outline">
                  Household Readiness
                </span>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-3xl font-extrabold font-mono text-primary tabular-nums">
                    {score}%
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    ({packedCount}/{checklist.length} packed)
                  </span>
                </div>
                <div className="w-40 h-2 rounded-full bg-surface-container-highest mt-2 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-primary to-emerald-400 transition-all duration-300"
                    style={{ width: `${score}%` }}
                  />
                </div>
              </div>
              <ShieldCheck
                className={`w-9 h-9 ${score >= 80 ? 'text-emerald-400' : 'text-primary/60'}`}
              />
            </div>

            <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/30 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-label-mono-sm text-[10px] uppercase tracking-wider text-outline">
                  Regional Risk Baseline
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    assessment.overallTier === 'HIGH'
                      ? 'bg-error/20 text-error'
                      : assessment.overallTier === 'ELEVATED'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {assessment.overallTier} EXPOSURE
                </span>
              </div>
              <div className="space-y-1">
                {assessment.signals.map((sig) => (
                  <div key={sig.hazard} className="text-[11px] text-on-surface-variant flex gap-1.5">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        sig.level === 'HIGH' ? 'text-error' : 'text-amber-400'
                      }`}
                    />
                    <span>
                      <strong className="text-on-surface">{sig.hazard}:</strong> {sig.reason}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Home Coordinates & Evacuation Plan */}
          <form
            onSubmit={handleSaveProfile}
            className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/30 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="font-label-mono-sm text-[11px] uppercase tracking-wider text-outline font-semibold">
                Home Sector &amp; Evacuation Meeting Point
              </span>
              <button
                type="button"
                onClick={handleUseCurrentGps}
                className="text-xs text-primary hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
                Use Current GPS
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={profile.home_label}
                onChange={(e) => setProfile({ ...profile, home_label: e.target.value })}
                placeholder="City / Hostel"
                className="px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
              <input
                type="number"
                step="any"
                value={profile.latitude ?? ''}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    latitude: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Lat (e.g. 28.61)"
                className="px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
              <input
                type="number"
                step="any"
                value={profile.longitude ?? ''}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    longitude: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Lng (e.g. 77.21)"
                className="px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
              <input
                type="number"
                min={1}
                max={50}
                value={profile.household_size}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    household_size: Math.max(1, Number(e.target.value) || 1),
                  })
                }
                title="Household Size"
                placeholder="People"
                className="px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={profile.meeting_point}
                onChange={(e) => setProfile({ ...profile, meeting_point: e.target.value })}
                placeholder="Designated evacuation meeting point (e.g. Central Park North Gate)"
                className="flex-1 px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs flex items-center gap-1.5 hover:brightness-110 cursor-pointer shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
            {savedToast && <p className="text-[11px] text-emerald-300">{savedToast}</p>}
          </form>

          {/* Categorized Go-Bag Checklist */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-label-mono-sm text-[11px] uppercase tracking-wider text-outline font-semibold">
                Go-Bag Checklist ({profile.household_size} person household)
              </h3>
              <span className="text-[11px] text-outline">
                {dbSynced ? 'Synced to Supabase + Offline Cache' : 'Saved Locally (Offline Ready)'}
              </span>
            </div>

            {(['WATER_FOOD', 'MEDICAL', 'DOCUMENTS', 'POWER_COMMS', 'EVACUATION'] as ReadinessCategory[]).map(
              (cat) => {
                const catItems = checklist.filter((i) => i.category === cat);
                if (catItems.length === 0) return null;
                return (
                  <div
                    key={cat}
                    className="rounded-xl bg-surface-container-low border border-outline-variant/25 p-3 space-y-1.5"
                  >
                    <div className="text-[11px] font-mono uppercase tracking-wider text-primary font-semibold px-1">
                      {CATEGORY_LABELS[cat]}
                    </div>
                    {catItems.map((item) => (
                      <button
                        key={item.item_key}
                        onClick={() => handleToggleItem(item)}
                        type="button"
                        className="w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-surface-container-high/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.is_packed ? (
                            <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-outline shrink-0" />
                          )}
                          <span
                            className={`text-xs ${
                              item.is_packed
                                ? 'line-through text-outline'
                                : 'text-on-surface'
                            }`}
                          >
                            {item.label}
                          </span>
                        </div>
                        {item.hazardTag && (
                          <span className="shrink-0 px-2 py-0.5 rounded-full text-[9px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            {item.hazardTag}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                );
              }
            )}
          </div>

          <EmergencyDisclaimer variant="bar" />
        </div>
      </div>
    </div>
  );
};
