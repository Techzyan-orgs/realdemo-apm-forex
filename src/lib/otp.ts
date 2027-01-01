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
import { otpDailyLimit, otpOn } from "@/lib/otpEnv";
import { codeForScreen, OtpSendError, otpProvider, type OtpDelivery, type OtpProvider } from "@/lib/otpProvider";
import { checkCode, checkConsume, checkDaily, checkSend, hashCode, makeProof, OTP_IS_OFF, readProof, type OtpFail } from "@/lib/otpRules";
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
  /** how the customer recognises the message */
  smsFrom?: string;
  /** the SMS service did not answer: the message may or may not arrive */
  unsure?: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the customer is told when no message went out. The store's phone number is added by the dialog. */
function sendFailure(e: unknown): OtpFail {
  const kind = e instanceof OtpSendError ? e.kind : "FAILED";
  const wait = LIMITS.resendWaitMs / 1000;
  switch (kind) {
    case "NUMBER":
      return { ok: false, code: "OTP_NUMBER", message: "We cannot send an SMS to this number. Please check that it is a working Indian mobile number." };
    case "BUSY": {
      const s = Math.max(wait, (e as OtpSendError).retryAfterSec ?? 0);
      return { ok: false, code: "OTP_LIMIT", message: `Too many codes were requested. Please try again in about ${s >= 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`}.`, retryAfterSec: s };
    }
    case "UNAVAILABLE":
      return { ok: false, code: "OTP_UNAVAILABLE", message: "We cannot send codes at the moment. Please try again later.", retryAfterSec: wait };
    default:
      return { ok: false, code: "OTP_SEND_FAILED", message: "We could not send the code. Please try again in a moment.", retryAfterSec: wait };
  }
}

export async function sendOtp(mobile: string, ip: string, now = new Date()): Promise<SentOtp | OtpFail> {
  let provider: OtpProvider;
  let dailyLimit = Infinity;
  try {
    provider = otpProvider(); // fail before storing anything if it is misconfigured
    if (provider.paid) dailyLimit = otpDailyLimit();
  } catch (e) {
    console.error(`[otp] Wrong settings: ${(e as Error).message}`);
    return sendFailure(new OtpSendError("UNAVAILABLE", "settings"));
  }
  const id = randomUUID();
  const code = String(randomInt(10 ** LIMITS.digits)).padStart(LIMITS.digits, "0");
  const ipHash = keyedHash("otp-ip", ip);
  const since = new Date(now.getTime() - LIMITS.capWindowMs);

  const allowed = await prisma.$transaction(async (tx) => {
    // one send at a time per IP and per mobile (always in this order), so the caps hold
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71001, hashtext(${ipHash}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71002, hashtext(${mobile}))`;
    const recent = { orderBy: { createdAt: "desc" as const }, select: { createdAt: true, verifiedAt: true, expiresAt: true } };
    const forMobile = (await tx.otpChallenge.findMany({ where: { mobile, createdAt: { gt: since } }, ...recent })).map((c) => ({ ...c, failed: c.expiresAt <= c.createdAt }));
    const forIp = await tx.otpChallenge.findMany({ where: { ipHash, createdAt: { gt: since } }, ...recent });
    const r = checkSend({ forMobile, forIp }, now);
    if (!r.ok) return r;
    if (provider.paid) {
      // counted under one lock for everybody, in Postgres, so it holds across all server instances
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(71003, 0)`;
      const sent = await tx.otpChallenge.count({ where: { createdAt: { gt: new Date(now.getTime() - DAY_MS) }, expiresAt: { gt: prisma.otpChallenge.fields.createdAt } } });
      const day = checkDaily(sent, dailyLimit);
      if (!day.ok) {
        console.error(`[otp] OTP_DAILY_LIMIT reached (${dailyLimit} messages in 24 hours): no more codes are sent`);
        return day;
      }
    }
    // only the newest code works
    await tx.otpChallenge.updateMany({ where: { mobile, verifiedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    await tx.otpChallenge.create({
      data: { id, mobile, codeHash: hashCode(id, mobile, code), ipHash, expiresAt: new Date(now.getTime() + LIMITS.ttlMs), createdAt: now },
    });
    await tx.otpChallenge.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY_MS) } } });
    return r;
  });
  if (!allowed.ok) return allowed;

  let delivery: OtpDelivery;
  try {
    delivery = await provider.send({ id, mobile, code, ttlMinutes: LIMITS.ttlMs / 60000 });
  } catch (e) {
    // an OtpSendError message is written by us; anything else might contain the request, so only its type
    console.error(`[otp] ${provider.name} did not send a code: ${e instanceof OtpSendError ? e.message : e instanceof Error ? e.name : "unknown"}`);
    // the row stays, so the short wait and the limit per IP still hold; "expired from the start" marks it
    // as never sent, so it costs neither the customer a code nor the daily total a message
    await prisma.otpChallenge.updateMany({ where: { id }, data: { expiresAt: now } });
    return sendFailure(e);
  }
  return {
    ok: true,
    challengeId: id,
    expiresInSec: LIMITS.ttlMs / 1000,
    resendInSec: LIMITS.resendWaitMs / 1000,
    demoCode: codeForScreen(provider, code),
    smsFrom: provider.smsFrom,
    ...(delivery === "UNSURE" ? { unsure: true } : {}),
  };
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
  if (!otpOn()) throw refuse(OTP_IS_OFF);
  const id = readProof(proof, mobile);
  const r = checkConsume(id ? await prisma.otpChallenge.findUnique({ where: { id } }) : null, mobile, now);
  if (!r.ok) throw refuse(r);
}

/** Use up a verification inside the transaction that creates the order: both happen or neither does. */
export async function consumeOtp(tx: Tx, proof: string | null, mobile: string, now = new Date()) {
  if (!otpOn()) throw refuse(OTP_IS_OFF);
  const id = readProof(proof, mobile);
  const r = checkConsume(id ? await lockChallenge(tx, id) : null, mobile, now);
  if (!r.ok) throw refuse(r);
  await tx.otpChallenge.update({ where: { id: id! }, data: { consumedAt: now } });
}
