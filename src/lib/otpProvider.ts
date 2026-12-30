/**
 * OtpProvider: how a verification code reaches the customer. Chosen by OTP_PROVIDER.
 * DemoOtpProvider sends nothing; the code is shown on screen instead (codeForScreen).
 * To go live, add an SMS provider here and set OTP_PROVIDER to its name.
 */
export type OtpMessage = { /** E.164 */ mobile: string; code: string; ttlMinutes: number };

export interface OtpProvider {
  name: string;
  send(m: OtpMessage): Promise<void>;
}

export class DemoOtpProvider implements OtpProvider {
  name = "demo";
  async send() {
    // demo: no SMS
  }
}

/** Only the demo provider may show the code in the browser; every other provider gets undefined. */
export const codeForScreen = (p: OtpProvider, code: string): string | undefined => (p instanceof DemoOtpProvider ? code : undefined);

/** An unknown name is an error, never a silent fall back to demo mode (which reveals codes). */
export function otpProvider(name = process.env.OTP_PROVIDER): OtpProvider {
  switch (name?.trim() || "demo") {
    case "demo":
      return new DemoOtpProvider();
    default:
      throw new Error("OTP_PROVIDER is set to a provider that does not exist. See src/lib/otpProvider.ts.");
  }
}
