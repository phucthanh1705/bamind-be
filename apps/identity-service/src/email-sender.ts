import { Logger } from "@nestjs/common";

export type EmailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
};

export class EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly request: typeof fetch = fetch,
  ) {
    if (!apiKey.trim()) throw new Error("Missing RESEND_API_KEY");
  }

  async sendMail(message: EmailMessage): Promise<void> {
    let failure = "network";
    try {
      const response = await this.request("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...message, to: [message.to] }),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!response.ok) {
        failure = "HTTP " + response.status;
        const body = (await response.json().catch(() => null)) as {
          name?: unknown;
        } | null;
        if (
          typeof body?.name === "string" &&
          [
            "validation_error",
            "invalid_api_key",
            "restricted_api_key",
            "rate_limit_exceeded",
            "missing_required_field",
            "invalid_from_address",
            "domain_not_verified",
            "daily_quota_exceeded",
            "monthly_quota_exceeded",
          ].includes(body.name)
        )
          failure += " " + body.name;
        throw new Error("Provider rejected email");
      }
      failure = "invalid response";
      const body = (await response.json()) as { id?: unknown };
      if (typeof body.id !== "string" || !body.id)
        throw new Error("Invalid provider response");
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError")
        failure = "timeout";
      Logger.warn("Resend delivery failed: " + failure, "EmailSender");
      // Do not expose recipient addresses, verification tokens or provider details.
      throw new Error("EMAIL_DELIVERY_FAILED");
    }
  }
}
