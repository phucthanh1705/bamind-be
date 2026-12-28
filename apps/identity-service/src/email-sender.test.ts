import { describe, expect, test } from "bun:test";
import { EmailSender } from "./email-sender";

const message = {
  from: "Bamind <no-reply@example.com>",
  to: "recipient@example.com",
  subject: "Verify email",
  text: "Verification link",
};
describe("HTTPS email sender", () => {
  test("sends the expected email over HTTPS with a timeout", async () => {
    const request = (async (url: string, options: RequestInit) => {
      expect(url).toBe("https://api.resend.com/emails");
      expect(options.method).toBe("POST");
      expect(options.headers).toEqual({
        Authorization: "Bearer test-key",
        "Content-Type": "application/json",
      });
      expect(JSON.parse(options.body as string)).toEqual({
        ...message,
        to: [message.to],
      });
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(options.redirect).toBe("error");
      return Response.json({ id: "email-1" });
    }) as unknown as typeof fetch;
    await new EmailSender("test-key", request).sendMail(message);
  });
  test("fails closed without an API key", () => {
    expect(() => new EmailSender(" ")).toThrow("Missing RESEND_API_KEY");
  });
  test("maps provider errors and network failures to a safe delivery error", async () => {
    for (const request of [
      async () =>
        Response.json({ message: "private provider data" }, { status: 429 }),
      async () => {
        throw new Error("private details");
      },
    ]) {
      await expect(
        new EmailSender(
          "test-key",
          request as unknown as typeof fetch,
        ).sendMail(message),
      ).rejects.toThrow("EMAIL_DELIVERY_FAILED");
    }
  });
  test("rejects malformed success responses", async () => {
    const request = (async () => Response.json({})) as unknown as typeof fetch;
    await expect(
      new EmailSender("test-key", request).sendMail(message),
    ).rejects.toThrow("EMAIL_DELIVERY_FAILED");
  });
});
