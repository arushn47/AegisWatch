'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  ShieldCheck,
  AlertTriangle,
  Copy,
  Check,
  Plus,
  LogIn,
  MapPin,
  LogOut,
  X,
  Database,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchMyCircles,
  createSafetyCircle,
  joinSafetyCircle,
  updateCircleCheckIn,
  leaveSafetyCircle,
  subscribeToCircleMembers,
  type SafetyCircle,
  type SafetyCircleMember,
  type CheckInStatus,
} from '../lib/safetyCircles';
import { formatRelativeTime } from '../lib/relativeTime';
import { EmergencyDisclaimer } from './EmergencyDisclaimer';

interface SafetyCirclesModalProps {
  supabase: SupabaseClient;
  user: any | null;
  onOpenAuth: () => void;
  onClose: () => void;
  onNeedHelpCountChange?: (count: number) => void;
}

export const SafetyCirclesModal: React.FC<SafetyCirclesModalProps> = ({
  supabase,
  user,
  onOpenAuth,
  onClose,
  onNeedHelpCountChange,
}) => {
  const userId: string | null = user?.id ?? null;

  const [loading, setLoading] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [circles, setCircles] = useState<SafetyCircle[]>([]);
  const [membersByCircle, setMembersByCircle] = useState<Record<string, SafetyCircleMember[]>>({});

  const [circleName, setCircleName] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [includeGps, setIncludeGps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const loadCircles = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    const res = await fetchMyCircles(supabase, userId);
    setCircles(res.circles);
    setMembersByCircle(res.membersByCircle);
    setSchemaReady(res.schemaReady);
    setLoading(false);

    if (onNeedHelpCountChange) {
      const needHelpIds = new Set<string>();
      Object.values(res.membersByCircle).forEach((list) => {
        list.forEach((m) => {
          if (m.status === 'NEED_HELP') needHelpIds.add(m.user_id);
        });
      });
      onNeedHelpCountChange(needHelpIds.size);
    }
  }, [supabase, userId, onNeedHelpCountChange]);

  useEffect(() => {
    void loadCircles();
    if (!userId) return;
    const unsub = subscribeToCircleMembers(supabase, () => {
      void loadCircles();
    });
    return unsub;
  }, [loadCircles, supabase, userId]);

  const getDisplayName = () =>
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split('@')[0] ||
    'Member';

  const getOptionalCoords = async (): Promise<[number, number] | null> => {
    if (!includeGps || typeof navigator === 'undefined' || !navigator.geolocation) return null;
    if (localStorage.getItem('aegis_location_access') === 'never') return null;
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve([pos.coords.latitude, pos.coords.longitude]),
        () => resolve(null),
        { timeout: 4000 }
      );
    });
  };

  const handleCheckIn = async (status: CheckInStatus) => {
    setBusy(true);
    setFeedback(null);
    const coords = await getOptionalCoords();
    const res = await updateCircleCheckIn(supabase, status, statusNote, coords);
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message || 'Could not update check-in.' });
    } else {
      setFeedback({
        type: 'ok',
        text:
          status === 'SAFE'
            ? `Broadcasted "I'M SAFE" to ${res.updatedCount ?? circles.length} circle(s).`
            : `Broadcasted "NEED HELP" alert to ${res.updatedCount ?? circles.length} circle(s).`,
      });
      await loadCircles();
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!circleName.trim()) return;
    setBusy(true);
    setFeedback(null);
    const res = await createSafetyCircle(supabase, circleName, getDisplayName());
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message });
    } else {
      setCircleName('');
      setFeedback({
        type: 'ok',
        text: `Created "${res.circle.name}" — Invite Code: ${res.circle.invite_code}`,
      });
      await loadCircles();
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteInput.trim()) return;
    setBusy(true);
    setFeedback(null);
    const res = await joinSafetyCircle(supabase, inviteInput, getDisplayName());
    setBusy(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.message });
    } else {
      setInviteInput('');
      setFeedback({ type: 'ok', text: `Joined "${res.circle.name}".` });
      await loadCircles();
    }
  };

  const handleLeave = async (circleId: string) => {
    if (!userId) return;
    setBusy(true);
    await leaveSafetyCircle(supabase, circleId, userId);
    setBusy(false);
    await loadCircles();
  };

  const handleCopyCode = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl bg-surface-container border border-outline-variant/40 rounded-xl shadow-2xl relative overflow-hidden flex flex-col max-h-[88vh]">
        <div className="h-1 w-full bg-gradient-to-r from-emerald-500 via-primary to-amber-500" />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-outline-variant/25 bg-surface-container-low/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center">
              <Users className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h2 className="font-headline-sm text-lg font-bold text-on-surface">
                Family Safety Circles
              </h2>
              <p className="text-xs text-on-surface-variant">
                Private check-in groups synced in real time via Supabase Realtime
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            type="button"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-outline hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
            aria-label="Close Safety Circles"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
          {!userId ? (
            <div className="p-8 rounded-xl bg-surface-container-low border border-outline-variant/30 text-center space-y-4">
              <Users className="w-10 h-10 text-primary mx-auto" />
              <div>
                <h3 className="text-base font-semibold text-on-surface">
                  Sign in to create or join a Safety Circle
                </h3>
                <p className="text-xs text-on-surface-variant mt-1 max-w-md mx-auto">
                  Safety Circles require an authenticated account so your family or hostel mates can
                  receive your encrypted Realtime check-in status.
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
                your Supabase Dashboard → SQL Editor to enable Safety Circles, SOS Beacons, and
                Readiness tables.
              </p>
            </div>
          ) : (
            <>
              {/* One-Tap Check-In Console */}
              <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/30 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-label-mono-sm text-[11px] uppercase tracking-wider text-outline font-semibold">
                    One-Tap Status Broadcast
                  </span>
                  <label className="flex items-center gap-1.5 text-xs text-on-surface-variant cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeGps}
                      onChange={(e) => setIncludeGps(e.target.checked)}
                      className="rounded border-outline-variant bg-surface-container-highest accent-primary"
                    />
                    <MapPin className="w-3.5 h-3.5 text-primary" />
                    Attach GPS coordinates
                  </label>
                </div>

                <input
                  type="text"
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Optional note (e.g., At hostel block B, power out)"
                  maxLength={120}
                  className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-sm text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
                />

                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => handleCheckIn('SAFE')}
                    disabled={busy || circles.length === 0}
                    type="button"
                    className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold text-sm transition-all disabled:opacity-40 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    I&apos;M SAFE
                  </button>
                  <button
                    onClick={() => handleCheckIn('NEED_HELP')}
                    disabled={busy || circles.length === 0}
                    type="button"
                    className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-error/15 hover:bg-error/25 border border-error/50 text-error font-semibold text-sm transition-all disabled:opacity-40 cursor-pointer"
                  >
                    <AlertTriangle className="w-4 h-4" />
                    NEED HELP
                  </button>
                </div>
              </div>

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

              {/* Create / Join Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <form onSubmit={handleCreate} className="flex gap-2">
                  <input
                    type="text"
                    value={circleName}
                    onChange={(e) => setCircleName(e.target.value)}
                    placeholder="New circle name (e.g. Family)"
                    maxLength={50}
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={busy || !circleName.trim()}
                    className="px-3 py-2 rounded-lg bg-primary text-on-primary font-semibold text-xs flex items-center gap-1 hover:brightness-110 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create
                  </button>
                </form>

                <form onSubmit={handleJoin} className="flex gap-2">
                  <input
                    type="text"
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value.toUpperCase())}
                    placeholder="Invite code (e.g. A7K9P2)"
                    maxLength={8}
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono uppercase text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
                  />
                  <button
                    type="submit"
                    disabled={busy || inviteInput.trim().length < 4}
                    className="px-3 py-2 rounded-lg bg-surface-container-highest hover:bg-primary/20 border border-outline-variant/40 text-on-surface font-semibold text-xs flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Join
                  </button>
                </form>
              </div>

              {/* Circles List */}
              {loading ? (
                <p className="text-xs text-outline text-center py-6">Loading circles...</p>
              ) : circles.length === 0 ? (
                <div className="p-6 rounded-xl bg-surface-container-low/60 border border-dashed border-outline-variant/40 text-center text-xs text-on-surface-variant">
                  No Safety Circles yet. Create one above and share the 6-character invite code with
                  family or friends.
                </div>
              ) : (
                <div className="space-y-4">
                  {circles.map((circle) => {
                    const members = membersByCircle[circle.id] ?? [];
                    const hasDistress = members.some((m) => m.status === 'NEED_HELP');
                    return (
                      <div
                        key={circle.id}
                        className={`rounded-xl bg-surface-container-low border p-4 space-y-3 ${
                          hasDistress ? 'border-error/60 shadow-[0_0_16px_rgba(239,68,68,0.18)]' : 'border-outline-variant/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <h3 className="font-semibold text-sm text-on-surface">{circle.name}</h3>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-surface-container-highest text-on-surface-variant">
                              {members.length} member{members.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleCopyCode(circle.invite_code)}
                              type="button"
                              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-primary/10 border border-primary/30 text-primary font-mono text-[11px] font-semibold hover:bg-primary/20 cursor-pointer"
                              title="Copy invite code"
                            >
                              {copiedCode === circle.invite_code ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {circle.invite_code}
                            </button>
                            <button
                              onClick={() => handleLeave(circle.id)}
                              type="button"
                              title="Leave circle"
                              className="p-1.5 rounded-md text-outline hover:text-error hover:bg-error/10 transition-colors cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="divide-y divide-outline-variant/20">
                          {members.map((m) => {
                            const statusBadge =
                              m.status === 'SAFE'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : m.status === 'NEED_HELP'
                                  ? 'bg-error/20 text-error border-error/50 animate-pulse'
                                  : 'bg-surface-container-highest text-outline border-outline-variant/30';
                            return (
                              <div
                                key={m.id}
                                className="py-2.5 flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm font-medium text-on-surface truncate">
                                      {m.display_name}
                                    </span>
                                    {m.user_id === userId && (
                                      <span className="text-[10px] font-mono text-primary">(You)</span>
                                    )}
                                  </div>
                                  {(m.status_note || m.last_checkin_at) && (
                                    <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
                                      {m.status_note ? `"${m.status_note}"` : ''}
                                      {m.status_note && m.last_checkin_at ? ' · ' : ''}
                                      {m.last_checkin_at
                                        ? formatRelativeTime(new Date(m.last_checkin_at).getTime())
                                        : ''}
                                      {m.latitude !== null && m.longitude !== null
                                        ? ` · ${m.latitude.toFixed(2)}°, ${m.longitude.toFixed(2)}°`
                                        : ''}
                                    </p>
                                  )}
                                </div>
                                <span
                                  className={`shrink-0 px-2.5 py-0.5 rounded-full border font-label-mono-sm text-[10px] font-bold uppercase tracking-wider ${statusBadge}`}
                                >
                                  {m.status === 'NEED_HELP' ? 'NEED HELP' : m.status}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          <EmergencyDisclaimer variant="bar" />
        </div>
      </div>
    </div>
  );
};
