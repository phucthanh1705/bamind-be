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
    try {
      const response = await this.request("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...message, to: [message.to] }),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!response.ok) throw new Error("Provider rejected email");
      const body = (await response.json()) as { id?: unknown };
      if (typeof body.id !== "string" || !body.id)
        throw new Error("Invalid provider response");
    } catch {
      // Do not expose recipient addresses, verification tokens or provider details.
      throw new Error("EMAIL_DELIVERY_FAILED");
    }
  }
}
