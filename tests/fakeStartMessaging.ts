/**
 * A stand-in for https://api.startmessaging.com, following https://startmessaging.com/docs/sms/send-sms
 * (read 2026-12-31). For unit tests, and for the browser:
 *   npx tsx tests/fakeStartMessaging.ts      (port 3199, prints each "SMS" it would send)
 * then run the site with OTP_PROVIDER=startmessaging STARTMESSAGING_API_KEY=sm_test_fake
 * STARTMESSAGING_API_URL=http://localhost:3199. The end of the number picks what happens (see `scenario`).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export const FAKE_KEY = "sm_test_fake";
export type Scenario = "ok" | "forbidden" | "balance" | "invalid" | "number_limit" | "busy" | "failed" | "down" | "slow_once" | "silent" | "in_progress_once" | "garbage" | "limit_after_timeout";
const BY_SUFFIX: Record<string, Scenario> = { "403": "forbidden", "402": "balance", "400": "invalid", "429": "number_limit", "430": "busy", "500": "failed", "503": "down", "408": "slow_once", "504": "silent", "200": "garbage" };

export type FakeCall = { key: string | undefined; idempotencyKey: string | undefined; body: { phoneNumber: string; variables?: { otp?: string } } };

export async function startFake(o: { port?: number; scenario?: Scenario; hangMs?: number; onSms?: (to: string, code: string) => void } = {}) {
  const calls: FakeCall[] = [];
  const sms: { to: string; code: string }[] = [];
  const answers = new Map<string, { request: string; status: number; body: object }>();
  const state = { scenario: o.scenario };

  const server: Server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const reply = (status: number, body: object, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify({ success: status < 300, statusCode: status, requestId: "req_fake", timestamp: new Date().toISOString(), ...body }));
    };
    const error = (status: number, code: string, headers?: Record<string, string>) => reply(status, { error: { code, message: `fake: ${code} for ${raw}` } }, headers);
    if (req.method !== "POST" || req.url !== "/otp/send") return error(404, "NOT_FOUND");
    const body = JSON.parse(raw) as FakeCall["body"];
    const idempotencyKey = req.headers["x-idempotency-key"] as string | undefined;
    calls.push({ key: req.headers["x-api-key"] as string | undefined, idempotencyKey, body });
    if (req.headers["x-api-key"] !== FAKE_KEY) return error(401, "UNAUTHORIZED");

    const seen = idempotencyKey ? answers.get(idempotencyKey) : undefined;
    const tries = calls.filter((c) => c.idempotencyKey === idempotencyKey).length;
    const scenario = state.scenario ?? BY_SUFFIX[body.phoneNumber.slice(-3)] ?? "ok";
    if (seen && scenario !== "limit_after_timeout" && scenario !== "garbage") return seen.request === raw ? reply(seen.status, seen.body, { "Idempotent-Replayed": "true" }) : error(409, "IDEMPOTENCY_CONFLICT");

    switch (scenario) {
      case "forbidden": return error(403, "FORBIDDEN");
      case "balance": return error(400, "INSUFFICIENT_BALANCE");
      case "invalid": return error(400, "VALIDATION_ERROR");
      case "number_limit": return error(400, "RATE_LIMIT_EXCEEDED");
      case "busy": return error(429, "RATE_LIMIT_EXCEEDED", { "Retry-After": "45" });
      case "failed": return error(400, "OTP_SEND_FAILED");
      case "down": return error(503, "INTERNAL");
      case "in_progress_once": if (tries === 1) return error(409, "IDEMPOTENCY_IN_PROGRESS");
    }
    if (!/^\+91[6-9]\d{9}$/.test(body.phoneNumber) || !/^\d{4,6}$/.test(body.variables?.otp ?? "")) return error(400, "VALIDATION_ERROR");
    if (scenario === "limit_after_timeout" && tries > 1) return error(429, "RATE_LIMIT_EXCEEDED");
    const answer = { data: { requestId: "98ed10e6-4314-4802-b64a-c63d06db6bef", messageId: "9fce002c-1519-422e-bff0-843a27dd3f0d", status: "sent", phoneNumber: body.phoneNumber, attemptsLeft: 3 } };
    if (!seen) sms.push({ to: body.phoneNumber, code: body.variables!.otp! });
    if (!seen) o.onSms?.(body.phoneNumber, body.variables!.otp!);
    if (idempotencyKey) answers.set(idempotencyKey, { request: raw, status: 201, body: answer });
    // the SMS goes, but the answer comes too late
    if (scenario === "silent" || scenario === "limit_after_timeout" || (scenario === "slow_once" && tries === 1)) await new Promise((r) => setTimeout(r, o.hangMs ?? 60_000));
    if (scenario === "garbage") return void res.writeHead(200, { "content-type": "text/html" }).end("<html>gateway</html>");
    reply(201, answer);
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, r));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    calls,
    sms,
    set: (s: Scenario) => void (state.scenario = s),
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void startFake({ port: 3199, onSms: (to, code) => console.log(`SMS to ${to}: Your OTP is ${code}. Do not share this code with anyone. Powered by Start Messaging.`) }).then((f) => console.log(`fake StartMessaging on ${f.url}`));
