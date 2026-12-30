/**
 * OTP challenges in Postgres (Vercel instances share no memory). Every decision comes from
 * src/lib/otpRules.ts and is taken while the rows involved are locked, so parallel requests
 * cannot get past the limits or use a verification twice. Codes are never logged.
 */
import { randomInt, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { COMPLIANCE } from "@/config/compliance";
import { prisma } from "@/lib/db";
import { IntakeError } from "@/lib/kycIntake";
import { codeForScreen, otpProvider } from "@/lib/otpProvider";
import { checkCode, checkConsume, checkSend, hashCode, makeProof, readProof, type OtpFail } from "@/lib/otpRules";
import { keyedHash } from "@/lib/tokens";

const LIMITS = COMPLIANCE.otp;
type Tx = Prisma.TransactionClient;

export type SentOtp = {
  ok: true;
  challengeId: string;
  expiresInSec: number;
  resendInSec: number;
  /** demo provider only */
  demoCode?: string;
};

export async function sendOtp(mobile: string, ip: string, now = new Date()): Promise<SentOtp | OtpFail> {
  const provider = otpProvider(); // fail before storing anything if it is misconfigured
  const id = randomUUID();
  const code = String(randomInt(10 ** LIMITS.digits)).padStart(LIMITS.digits, "0");
  const ipHash = keyedHash("otp-ip", ip);
  const since = new Date(now.getTime() - LIMITS.capWindowMs);

  const allowed = await prisma.$transaction(async (tx) => {
    // one send at a time per IP and per mobile (always in this order), so the caps hold
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71001, hashtext(${ipHash}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71002, hashtext(${mobile}))`;
    const recent = { orderBy: { createdAt: "desc" as const }, select: { createdAt: true, verifiedAt: true } };
    const forMobile = await tx.otpChallenge.findMany({ where: { mobile, createdAt: { gt: since } }, ...recent });
    const forIp = await tx.otpChallenge.findMany({ where: { ipHash, createdAt: { gt: since } }, ...recent });
    const r = checkSend({ forMobile, forIp }, now);
    if (!r.ok) return r;
    // only the newest code works
    await tx.otpChallenge.updateMany({ where: { mobile, verifiedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    await tx.otpChallenge.create({
      data: { id, mobile, codeHash: hashCode(id, mobile, code), ipHash, expiresAt: new Date(now.getTime() + LIMITS.ttlMs), createdAt: now },
    });
    await tx.otpChallenge.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } });
    return r;
  });
  if (!allowed.ok) return allowed;

  try {
    await provider.send({ mobile, code, ttlMinutes: LIMITS.ttlMs / 60000 });
  } catch {
    // the row stays, so a failing gateway still respects the resend wait and the caps
    console.error(`OTP provider "${provider.name}" could not send a code`);
    throw new IntakeError(502, "OTP_SEND_FAILED", "We could not send the code. Please try again in a moment.");
  }
  return { ok: true, challengeId: id, expiresInSec: LIMITS.ttlMs / 1000, resendInSec: LIMITS.resendWaitMs / 1000, demoCode: codeForScreen(provider, code) };
}

/** Lock one challenge for the rest of the transaction and read it. */
async function lockChallenge(tx: Tx, id: string) {
  await tx.$executeRaw`SELECT id FROM otp_challenges WHERE id = ${id} FOR UPDATE`;
  return tx.otpChallenge.findUnique({ where: { id } });
}

export type VerifiedOtp = { ok: true; proof: string; validForSec: number };

export async function verifyOtp(input: { challengeId: string; mobile: string; code: string }, now = new Date()): Promise<VerifiedOtp | OtpFail> {
  return prisma.$transaction(async (tx) => {
    const c = await lockChallenge(tx, input.challengeId);
    const r = checkCode(c, input, now);
    if (!r.ok) {
      const { countAttempt, ...failure } = r;
      if (countAttempt) await tx.otpChallenge.update({ where: { id: input.challengeId }, data: { attempts: { increment: 1 } } });
      return failure;
    }
    await tx.otpChallenge.update({ where: { id: input.challengeId }, data: { verifiedAt: now } });
    return { ok: true, proof: makeProof(input.challengeId, input.mobile), validForSec: LIMITS.verifiedWindowMs / 1000 };
  });
}

const refuse = (f: OtpFail) => new IntakeError(403, f.code, f.message);

/** Cheap check before pricing and file storage. Changes nothing; consumeOtp() has the final say. */
export async function assertOtpVerified(proof: string | null, mobile: string, now = new Date()) {
  const id = readProof(proof, mobile);
  const r = checkConsume(id ? await prisma.otpChallenge.findUnique({ where: { id } }) : null, mobile, now);
  if (!r.ok) throw refuse(r);
}

/** Use up a verification inside the transaction that creates the order: both happen or neither does. */
export async function consumeOtp(tx: Tx, proof: string | null, mobile: string, now = new Date()) {
  const id = readProof(proof, mobile);
  const r = checkConsume(id ? await lockChallenge(tx, id) : null, mobile, now);
  if (!r.ok) throw refuse(r);
  await tx.otpChallenge.update({ where: { id: id! }, data: { consumedAt: now } });
}
