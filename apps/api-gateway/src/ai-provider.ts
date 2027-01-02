import { HttpException, Logger } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";

const unavailable = () => new HttpException({ code: "AI_UNAVAILABLE" }, 503);
const invalid = () => new HttpException({ code: "AI_INVALID_RESPONSE" }, 503);

const budgets = new Map<string, { until: number; requests: number }>();
export function consumeWorkspaceBudget(workspace: string) {
  const now = Date.now();
  for (const [id, budget] of budgets)
    if (budget.until <= now) budgets.delete(id);
  const budget = budgets.get(workspace) ?? { until: now + 60000, requests: 0 };
  if (budget.requests >= 30)
    throw new HttpException({ code: "AI_RATE_LIMITED" }, 429);
  budget.requests++;
  budgets.set(workspace, budget);
}

export function createModel() {
  const provider = process.env.AI_PROVIDER ?? "openai";
  const gemini = provider === "gemini";
  const key = gemini ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  const model = gemini ? process.env.GEMINI_MODEL : process.env.OPENAI_MODEL;
  if (
    (!gemini && provider !== "openai") ||
    !key ||
    !model ||
    !/^[-a-zA-Z0-9._:]+$/.test(model)
  )
    throw unavailable();
  const signal = AbortSignal.timeout(30000);
  return async (instructions: string, input: unknown): Promise<unknown> => {
    const start = Date.now();
    let outcome = "unavailable",
      tokens = 0;
    const content = JSON.stringify(input);
    const url = gemini
      ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
      : "https://api.openai.com/v1/responses";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (gemini) headers["x-goog-api-key"] = key;
    else headers.Authorization = "Bearer " + key;
    const body = JSON.stringify(
      gemini
        ? {
            systemInstruction: { parts: [{ text: instructions }] },
            contents: [{ role: "user", parts: [{ text: content }] }],
            generationConfig: {
              responseMimeType: "application/json",
              maxOutputTokens: 4096,
            },
          }
        : {
            model,
            instructions,
            input: content,
            text: { format: { type: "json_object" } },
            max_output_tokens: 1200,
            store: false,
          },
    );
    try {
      const request = () =>
        fetch(url, {
          method: "POST",
          headers,
          body,
          signal,
          redirect: "error",
        });
      let response = await request();
      if ([502, 503, 504].includes(response.status)) {
        await response.body?.cancel();
        await delay(350, undefined, { signal });
        response = await request();
      }
      if (response.status === 429)
        throw new HttpException({ code: "AI_RATE_LIMITED" }, 429);
      if (!response.ok) throw unavailable();
      outcome = "invalid";
      const data = (await response.json()) as {
        usageMetadata?: { totalTokenCount: number };
        usage?: { total_tokens: number };
        candidates?: Array<{
          finishReason: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
        status?: string;
        output?: Array<{
          type: string;
          content?: Array<{ type: string; text: string }>;
        }>;
      };
      const count = gemini
        ? data.usageMetadata?.totalTokenCount
        : data.usage?.total_tokens;
      if (typeof count === "number") tokens = count;
      const candidate = data.candidates?.[0];
      const text = gemini
        ? candidate?.finishReason === "STOP" &&
          candidate.content?.parts
            ?.filter((p) => !p.thought)
            .map((p) => p.text)
            .join("")
        : data.status === "completed" &&
          data.output
            ?.flatMap((m) => (m.type === "message" ? (m.content ?? []) : []))
            .find((p) => p.type === "output_text")?.text;
      if (!text || text.length > 20000) throw invalid();
      const result = JSON.parse(text) as unknown;
      outcome = "ok";
      return result;
    } catch (error) {
      if (error instanceof HttpException) {
        outcome = String(error.getStatus());
        throw error;
      }
      throw outcome === "invalid" && !signal.aborted
        ? invalid()
        : unavailable();
    } finally {
      Logger.log(
        { provider, model, tokens, outcome, latencyMs: Date.now() - start },
        "CanvasAI",
      );
    }
  };
}
