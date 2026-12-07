'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Radio,
  Crosshair,
  BatteryCharging,
  Users,
  ShieldAlert,
  CheckCircle2,
  Truck,
  X,
  LogIn,
  Database,
  MapPin,
  PhoneCall,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RegionFocus } from '../types/disaster';
import { getRegionalHelplines } from '../lib/emergencyDirectory';
import {
  fetchSosBeacons,
  submitSosBeacon,
  updateSosBeaconStatus,
  toggleResponderRole,
  subscribeToSosBeacons,
  computeSosUrgency,
  haversineKm,
  type SosBeacon,
  type InjuryStatus,
  type BeaconStatus,
} from '../lib/sosBeacons';
import { fetchProfile } from '../lib/preferences';
import { formatRelativeTime } from '../lib/relativeTime';
import { EmergencyDisclaimer } from './EmergencyDisclaimer';

interface SosBeaconModalProps {
  supabase: SupabaseClient;
  user: any | null;
  activeRegion?: RegionFocus;
  onOpenAuth: () => void;
  onClose: () => void;
  onFocusBeacon?: (lat: number, lng: number) => void;
  onBeaconsUpdated?: (beacons: SosBeacon[]) => void;
}

export const SosBeaconModal: React.FC<SosBeaconModalProps> = ({
  supabase,
  user,
  activeRegion,
  onOpenAuth,
  onClose,
  onFocusBeacon,
  onBeaconsUpdated,
}) => {
  const helplines = getRegionalHelplines(activeRegion);
  const userId: string | null = user?.id ?? null;

  const [tab, setTab] = useState<'send' | 'triage'>('send');
  const [loading, setLoading] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [userRole, setUserRole] = useState<string>('user');
  const [beacons, setBeacons] = useState<SosBeacon[]>([]);

  // SOS Form state
  const [lat, setLat] = useState<string>('');
  const [lng, setLng] = useState<string>('');
  const [headcount, setHeadcount] = useState<number>(1);
  const [injury, setInjury] = useState<InjuryStatus>('NONE');
  const [batteryPct, setBatteryPct] = useState<number>(50);
  const [notes, setNotes] = useState<string>('');
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [responderPos, setResponderPos] = useState<[number, number] | null>(null);

  const isResponder = userRole === 'responder' || userRole === 'admin';

  const detectDeviceTelemetry = useCallback(() => {
    if (typeof navigator === 'undefined') return;

    // Free browser Battery Status API (Chromium / Android)
    const navAny = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number }>;
    };
    if (typeof navAny.getBattery === 'function') {
      navAny
        .getBattery()
        .then((bat) => setBatteryPct(Math.round(bat.level * 100)))
        .catch(() => {});
    }

    if (navigator.geolocation && localStorage.getItem('aegis_location_access') !== 'never') {
      setLocating(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLat(pos.coords.latitude.toFixed(4));
          setLng(pos.coords.longitude.toFixed(4));
          setResponderPos([pos.coords.latitude, pos.coords.longitude]);
          setLocating(false);
        },
        () => setLocating(false),
        { timeout: 5000 }
      );
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    const [profile, sosRes] = await Promise.all([
      fetchProfile(supabase, userId),
      fetchSosBeacons(supabase),
    ]);
    if (profile?.role) setUserRole(profile.role);
    setBeacons(sosRes.beacons);
    setSchemaReady(sosRes.schemaReady);
    setLoading(false);
    if (onBeaconsUpdated) onBeaconsUpdated(sosRes.beacons);
  }, [supabase, userId, onBeaconsUpdated]);

  useEffect(() => {
    detectDeviceTelemetry();
  }, [detectDeviceTelemetry]);

  useEffect(() => {
    void loadData();
    if (!userId) return;
    const unsub = subscribeToSosBeacons(supabase, () => {
      void loadData();
    });
    return unsub;
  }, [loadData, supabase, userId]);

  const previewUrgency = computeSosUrgency(injury, headcount, batteryPct);

  const handleSubmitSos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;
    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);
    if (Number.isNaN(latNum) || Number.isNaN(lngNum)) {
      setFeedback({ type: 'err', text: 'Valid latitude and longitude are required.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const reporterName =
      user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email?.split('@')[0] ||
      'Citizen';

    const res = await submitSosBeacon(supabase, userId, {
      reporterName,
      latitude: latNum,
      longitude: lngNum,
      headcount,
      injuryStatus: injury,
      batteryPct,
      notes,
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message });
    } else {
      setNotes('');
      setFeedback({
        type: 'ok',
        text: `SOS Beacon broadcasted (Urgency Score: ${res.beacon.urgency_score}/100). Responders can now see and claim your signal.`,
      });
      await loadData();
    }
  };

  const handleToggleResponder = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await toggleResponderRole(supabase, !isResponder);
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message });
    } else {
      setUserRole(res.role);
      setFeedback({
        type: 'ok',
        text:
          res.role === 'responder'
            ? 'Switched DB role to RESPONDER (RLS now grants access to all active SOS beacons).'
            : 'Switched DB role back to CITIZEN (RLS restricts view to your own SOS beacons).',
      });
      await loadData();
    }
  };

  const handleStatusChange = async (beaconId: string, status: BeaconStatus) => {
    if (!userId) return;
    setBusy(true);
    const responderName =
      user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email?.split('@')[0] ||
      'Responder';
    const res = await updateSosBeaconStatus(supabase, beaconId, status, {
      id: userId,
      name: responderName,
    });
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message || 'Failed to update beacon.' });
    } else {
      await loadData();
    }
  };

  const myBeacons = beacons.filter((b) => b.user_id === userId);
  const triageBeacons = beacons.filter((b) => b.status !== 'CANCELLED');

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl bg-surface-container border border-error/40 rounded-xl shadow-2xl relative overflow-hidden flex flex-col max-h-[90vh]">
        <div className="h-1 w-full bg-gradient-to-r from-error via-amber-500 to-primary" />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-outline-variant/25 bg-surface-container-low/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-error/15 border border-error/40 flex items-center justify-center">
              <Radio className="w-5 h-5 text-error animate-pulse" />
            </div>
            <div>
              <h2 className="font-headline-sm text-lg font-bold text-on-surface">
                Two-Way SOS &amp; Responder Triage
              </h2>
              <p className="text-xs text-on-surface-variant">
                Urgency-scored distress beacons with Supabase RLS &amp; Realtime dispatch
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            type="button"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-outline hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
            aria-label="Close SOS Console"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center justify-between px-6 pt-3 pb-0 border-b border-outline-variant/20 bg-surface-container-lowest/50 gap-2 flex-wrap">
          <div className="flex gap-2">
            <button
              onClick={() => setTab('send')}
              type="button"
              className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                tab === 'send'
                  ? 'border-error text-error'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Send SOS Beacon
            </button>
            <button
              onClick={() => setTab('triage')}
              type="button"
              className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                tab === 'triage'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Responder Triage Queue
              {triageBeacons.filter((b) => b.status === 'OPEN').length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-error text-white font-mono text-[10px]">
                  {triageBeacons.filter((b) => b.status === 'OPEN').length}
                </span>
              )}
            </button>
          </div>

          {userId && schemaReady && (
            <button
              onClick={handleToggleResponder}
              disabled={busy}
              type="button"
              title="Toggle DB role in user_profiles to demonstrate Supabase RLS"
              className={`mb-2 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold border transition-all cursor-pointer ${
                isResponder
                  ? 'bg-primary/15 border-primary/40 text-primary'
                  : 'bg-surface-container-high border-outline-variant/40 text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Role: {isResponder ? 'RESPONDER (RLS)' : 'CITIZEN (Demo Switch)'}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
          {!userId ? (
            <div className="p-8 rounded-xl bg-surface-container-low border border-outline-variant/30 text-center space-y-4">
              <ShieldAlert className="w-10 h-10 text-error mx-auto" />
              <div>
                <h3 className="text-base font-semibold text-on-surface">
                  Sign in to transmit or triage SOS Beacons
                </h3>
                <p className="text-xs text-on-surface-variant mt-1 max-w-md mx-auto">
                  Authentication enables verified SOS distress tracking and role-based RLS access
                  for emergency responders.
                </p>
              </div>
              <button
                onClick={() => {
                  onClose();
                  onOpenAuth();
                }}
                type="button"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs hover:brightness-110 transition-all cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Sign In / Create Account
              </button>
            </div>
          ) : !schemaReady ? (
            <div className="p-5 rounded-xl bg-tertiary/10 border border-tertiary/30 space-y-2">
              <div className="flex items-center gap-2 text-tertiary font-semibold text-sm">
                <Database className="w-4 h-4" />
                Review 3 Database Migration Required
              </div>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                Run <code className="text-primary font-mono">supabase/review3-features.sql</code> in
                your Supabase Dashboard → SQL Editor to create the <code className="font-mono">sos_beacons</code>{' '}
                table and RLS policies.
              </p>
            </div>
          ) : tab === 'send' ? (
            <>
              <form
                onSubmit={handleSubmitSos}
                className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/30 space-y-4"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-label-mono-sm text-[11px] uppercase tracking-wider text-error font-bold">
                    Distress Payload
                  </span>
                  <span className="font-label-mono-sm text-[11px] px-2.5 py-0.5 rounded-full bg-surface-container-highest border border-outline-variant/40 text-on-surface">
                    Deterministic Urgency Score:{' '}
                    <strong className="text-error">{previewUrgency}/100</strong>
                  </span>
                </div>

                {/* Coordinates */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      Latitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={lat}
                      onChange={(e) => setLat(e.target.value)}
                      placeholder="e.g. 28.6139"
                      required
                      className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      Longitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={lng}
                      onChange={(e) => setLng(e.target.value)}
                      placeholder="e.g. 77.2090"
                      required
                      className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={detectDeviceTelemetry}
                    disabled={locating}
                    className="py-2 px-3 rounded-lg bg-surface-container-highest hover:bg-primary/20 border border-outline-variant/40 text-xs font-medium text-primary flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {locating ? 'Locating...' : 'Use GPS'}
                  </button>
                </div>

                {/* Injury / Headcount / Battery */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      Medical / Injury Status
                    </label>
                    <select
                      value={injury}
                      onChange={(e) => setInjury(e.target.value as InjuryStatus)}
                      className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs text-on-surface focus:outline-none focus:border-primary"
                    >
                      <option value="NONE">Uninjured / Stranded</option>
                      <option value="MINOR">Minor Injuries</option>
                      <option value="SEVERE">Severe Trauma / Trapped</option>
                      <option value="CRITICAL">Life-Threatening Emergency</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      <Users className="w-3 h-3 inline mr-1" />
                      People Needing Rescue
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={headcount}
                      onChange={(e) => setHeadcount(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      <BatteryCharging className="w-3 h-3 inline mr-1" />
                      Phone Battery ({batteryPct}%)
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={batteryPct}
                      onChange={(e) => setBatteryPct(Number(e.target.value))}
                      className="w-full accent-error mt-2"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-on-surface-variant mb-1">
                    Situation Details
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Floor/building info, water level, specific medical needs..."
                    maxLength={240}
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-lg bg-error hover:bg-red-500 text-white font-bold text-sm tracking-wide flex items-center justify-center gap-2 shadow-[0_0_16px_rgba(239,68,68,0.35)] transition-all disabled:opacity-50 cursor-pointer"
                >
                  <Radio className="w-4 h-4" />
                  TRANSMIT SOS DISTRESS BEACON
                </button>
              </form>

              {feedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-lg text-xs border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-error/10 border-error/30 text-error'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* My Active Beacons */}
              {myBeacons.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="font-label-mono-sm text-[11px] uppercase tracking-wider text-outline font-semibold">
                    Your Transmitted Beacons
                  </h3>
                  {myBeacons.map((b) => (
                    <div
                      key={b.id}
                      className="p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/30 flex items-center justify-between gap-3 flex-wrap"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-error">
                            URGENCY {b.urgency_score}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-primary/15 text-primary border border-primary/30">
                            {b.status}
                          </span>
                          <span className="text-[11px] text-outline">
                            {formatRelativeTime(new Date(b.created_at).getTime())}
                          </span>
                        </div>
                        <p className="text-xs text-on-surface-variant">
                          {b.headcount} person(s) · {b.injury_status} · Battery{' '}
                          {b.battery_pct ?? '?'}%
                          {b.claimed_by_name ? ` · Assigned: ${b.claimed_by_name}` : ''}
                        </p>
                      </div>
                      {b.status !== 'RESOLVED' && b.status !== 'CANCELLED' && (
                        <button
                          onClick={() => handleStatusChange(b.id, 'CANCELLED')}
                          type="button"
                          className="px-2.5 py-1 rounded-md border border-outline-variant/40 text-xs text-on-surface-variant hover:text-error hover:border-error/40 cursor-pointer"
                        >
                          Cancel SOS
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* Responder Triage Queue */
            <div className="space-y-4">
              {!isResponder && (
                <div className="p-4 rounded-xl bg-primary/10 border border-primary/30 flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-xs text-on-surface-variant">
                    <strong className="text-on-surface">Citizen RLS View Active:</strong> Supabase
                    Row-Level Security currently restricts you to your own beacons. Switch to{' '}
                    <span className="text-primary font-semibold">Responder Role</span> to inspect
                    and dispatch the full queue.
                  </div>
                  <button
                    onClick={handleToggleResponder}
                    disabled={busy}
                    type="button"
                    className="px-3 py-1.5 rounded-lg bg-primary text-on-primary font-semibold text-xs shrink-0 cursor-pointer"
                  >
                    Enable Responder Mode
                  </button>
                </div>
              )}

              {feedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-lg text-xs border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-error/10 border-error/30 text-error'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {loading ? (
                <p className="text-xs text-outline text-center py-6">Loading triage queue...</p>
              ) : triageBeacons.length === 0 ? (
                <div className="p-8 rounded-xl bg-surface-container-low border border-outline-variant/30 text-center text-xs text-on-surface-variant">
                  No active SOS beacons in the triage queue.
                </div>
              ) : (
                <div className="space-y-3">
                  {triageBeacons.map((b) => {
                    const distKm = responderPos
                      ? haversineKm(responderPos[0], responderPos[1], b.latitude, b.longitude)
                      : null;
                    return (
                      <div
                        key={b.id}
                        className={`p-4 rounded-xl bg-surface-container-low border space-y-3 ${
                          b.urgency_score >= 70 && b.status === 'OPEN'
                            ? 'border-error/60 shadow-[0_0_14px_rgba(239,68,68,0.2)]'
                            : 'border-outline-variant/30'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`px-2 py-0.5 rounded font-mono text-xs font-bold ${
                                  b.urgency_score >= 70
                                    ? 'bg-error/20 text-error'
                                    : b.urgency_score >= 40
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-primary/15 text-primary'
                                }`}
                              >
                                SCORE {b.urgency_score}
                              </span>
                              <span className="font-semibold text-sm text-on-surface">
                                {b.reporter_name}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-surface-container-highest text-on-surface-variant">
                                {b.status}
                              </span>
                            </div>
                            <p className="text-xs text-on-surface-variant mt-1">
                              {b.injury_status} · {b.headcount} person(s) · Battery{' '}
                              <span
                                className={
                                  (b.battery_pct ?? 100) <= 20 ? 'text-error font-semibold' : ''
                                }
                              >
                                {b.battery_pct ?? '?'}%
                              </span>
                              {distKm !== null ? ` · ${distKm} km away` : ''} ·{' '}
                              {formatRelativeTime(new Date(b.created_at).getTime())}
                            </p>
                          </div>

                          {onFocusBeacon && (
                            <button
                              onClick={() => {
                                onFocusBeacon(b.latitude, b.longitude);
                                onClose();
                              }}
                              type="button"
                              className="px-2.5 py-1 rounded-lg bg-surface-container-highest hover:bg-primary/20 text-primary text-xs font-mono flex items-center gap-1 cursor-pointer"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              {b.latitude.toFixed(2)}°, {b.longitude.toFixed(2)}°
                            </button>
                          )}
                        </div>

                        {b.notes && (
                          <p className="text-xs text-on-surface bg-surface-container-lowest/70 px-3 py-2 rounded-lg border border-outline-variant/20">
                            {b.notes}
                          </p>
                        )}

                        {isResponder && b.status !== 'RESOLVED' && (
                          <div className="flex items-center gap-2 flex-wrap pt-1">
                            {b.status === 'OPEN' && (
                              <button
                                onClick={() => handleStatusChange(b.id, 'CLAIMED')}
                                disabled={busy}
                                type="button"
                                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-semibold cursor-pointer"
                              >
                                Claim Rescue
                              </button>
                            )}
                            {(b.status === 'OPEN' || b.status === 'CLAIMED') && (
                              <button
                                onClick={() => handleStatusChange(b.id, 'DISPATCHED')}
                                disabled={busy}
                                type="button"
                                className="px-3 py-1.5 rounded-lg bg-primary/20 hover:bg-primary/30 border border-primary/40 text-primary text-xs font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <Truck className="w-3.5 h-3.5" />
                                Dispatch Team
                              </button>
                            )}
                            <button
                              onClick={() => handleStatusChange(b.id, 'RESOLVED')}
                              disabled={busy}
                              type="button"
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Mark Resolved
                            </button>
                            {b.claimed_by_name && (
                              <span className="text-[11px] text-outline ml-auto">
                                Handler: {b.claimed_by_name}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Regional Official Helplines */}
          <div className="p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/30 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label-mono-sm text-[10px] uppercase tracking-wider text-outline font-semibold flex items-center gap-1.5">
                <PhoneCall className="w-3.5 h-3.5 text-primary" />
                Official Emergency Helplines · {helplines.regionLabel}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {helplines.numbers.map((h) => (
                <a
                  key={h.number + h.label}
                  href={`tel:${h.number}`}
                  className="px-2.5 py-2 rounded-lg bg-surface-container-lowest hover:bg-surface-container-high border border-outline-variant/30 flex flex-col gap-0.5 transition-colors"
                >
                  <span className="text-[10px] text-on-surface-variant truncate">{h.label}</span>
                  <span className="font-mono text-xs font-bold text-primary">{h.number}</span>
                </a>
              ))}
            </div>
          </div>

          <EmergencyDisclaimer variant="bar" />
        </div>
      </div>
    </div>
  );
};
