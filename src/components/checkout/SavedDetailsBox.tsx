"use client";
import { History, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { SavedDetails } from "@/lib/savedRules";
import type { UnlockResult } from "./KycForm";

/**
 * Top of the KYC form for returning customers. It looks the same for every number: whether anything is
 * stored is said only after the number has been verified by OTP.
 */
export function SavedDetailsBox({ unlock, saved, nameChanged, onFill, onClear, className }: { unlock: () => Promise<UnlockResult>; saved: SavedDetails | null; nameChanged: boolean; onFill: (d: SavedDetails) => void; onClear: () => void; className: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [none, setNone] = useState(false);

  const fill = async () => {
    setBusy(true);
    setNote(null);
    const r = await unlock();
    setBusy(false);
    if (!r) return; // dialog closed
    if (!r.ok) return setNote({ text: r.message, error: true });
    if (r.details) return onFill(r.details);
    setNone(true);
    setNote({ text: "We found no saved details for this number. Please fill in the form below." });
  };

  return (
    <section className={className} aria-labelledby="sec-saved" data-testid="saved-details">
      <div className="flex gap-3">
        <History className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="sec-saved" className="font-display text-lg font-semibold text-ink">
            {!saved ? "Ordered with us before?" : nameChanged ? "Saved details not used" : "Your saved details are filled in"}
          </h2>
          {saved ? (
            <div role="status" className="mt-1 space-y-2 text-sm text-ink-muted" data-testid="saved-filled">
              {!nameChanged && <p>Please check everything and change only what is different. Trip details, source of funds and declarations are needed afresh for every order.</p>}
              {saved.passportExpired && !nameChanged && <p className="rounded-xl bg-warn-soft p-3 text-ink">Your saved passport has expired. Please enter your new passport and upload its pages.</p>}
              {nameChanged && (
                <p className="rounded-xl bg-warn-soft p-3 text-ink" data-testid="saved-name-changed">
                  This is not the name in your saved details, so we do not use them. Please enter this traveller&apos;s own details and numbers, and upload their documents. If you
                  type the saved name again, the details come back.
                </p>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setNote(null);
                  onClear();
                }}
                data-testid="saved-clear"
              >
                Clear saved details
              </Button>
            </div>
          ) : (
            <>
              <p className="mt-1 text-sm text-ink-muted">We can fill in your details and documents from your last order. We first verify your mobile number with a code.</p>
              {!none && (
                <Button variant="secondary" className="mt-3" onClick={() => void fill()} disabled={busy} data-testid="saved-unlock">
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Fill in my saved details
                </Button>
              )}
              {note && (
                <p role={note.error ? "alert" : "status"} className={note.error ? "mt-2 text-sm text-danger" : "mt-2 text-sm text-ink"} data-testid="saved-note">
                  {note.text}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
