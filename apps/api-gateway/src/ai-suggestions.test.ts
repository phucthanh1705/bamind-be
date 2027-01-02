import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { generateSuggestions } from "./ai-suggestions";

const env = {
  AI_PROVIDER: process.env.AI_PROVIDER,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
};
beforeEach(() => {
  process.env.AI_PROVIDER = "openai";
});
afterEach(() => {
  for (const k of ["AI_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL"] as const) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
});
const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENAI_API_KEY;
const originalModel = process.env.OPENAI_MODEL;
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  if (originalModel === undefined) delete process.env.OPENAI_MODEL;
  else process.env.OPENAI_MODEL = originalModel;
});
const input = {
  scenario: "criteria" as const,
  goal: "Ship a website",
  title: "Homepage",
  content: "Accessible navigation",
};
const reply = (value: unknown) =>
  new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(value) }],
        },
      ],
    }),
    { status: 200 },
  );
describe("AI suggestions", () => {
  test("requires provider configuration", async () => {
    delete process.env.OPENAI_API_KEY;
    await expect(generateSuggestions(input)).rejects.toThrow();
  });
  test("rejects off-topic content before generation", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_MODEL = "test-model";
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return reply({ relevant: false });
    }) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toThrow();
    expect(calls).toBe(1);
  });
  test("returns only validated draft suggestions", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_MODEL = "test-model";
    let calls = 0;
    globalThis.fetch = (async () =>
      ++calls === 1
        ? reply({ relevant: true })
        : reply({
            suggestions: [
              {
                title: "Test keyboard access",
                summary: "Check navigation",
                suggestedKind: "next_step",
                criteria: ["All links focusable"],
              },
            ],
          })) as unknown as typeof fetch;
    const result = await generateSuggestions(input);
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0].scenario).toBe("criteria");
    expect(result.suggestions[0].id).toBeTruthy();
  });
  test("rejects malformed model output", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_MODEL = "test-model";
    let calls = 0;
    globalThis.fetch = (async () =>
      ++calls === 1
        ? reply({ relevant: true })
        : reply({
            suggestions: [{ title: "", suggestedKind: "bad" }],
          })) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toThrow();
  });
});

describe("Gemini", () => {
  beforeEach(() => {
    process.env.AI_PROVIDER = "gemini";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    process.env.GEMINI_API_KEY = "fake-key";
  });
  const response = (data: unknown) =>
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(data) }] },
        },
      ],
    });
  const draft = {
    title: "Review",
    summary: "Verify navigation",
    criteria: ["Check tabs"],
    suggestedKind: "next_step",
  };
  for (const scenario of ["subtasks", "criteria", "next_steps"] as const) {
    test("classifies then generates " + scenario, async () => {
      let calls = 0;
      globalThis.fetch = (async (url: string, options: RequestInit) => {
        expect(url).toBe(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        );
        expect(new Headers(options.headers).get("x-goog-api-key")).toBe(
          "fake-key",
        );
        expect(options.body).toContain(scenario);
        return response(
          ++calls === 1 ? { relevant: true } : { suggestions: [draft] },
        );
      }) as unknown as typeof fetch;
      const result = await generateSuggestions({ ...input, scenario });
      expect(result.suggestions[0]).toMatchObject({ ...draft, scenario });
      expect(calls).toBe(2);
    });
  }
  test("missing credentials never fall back", async () => {
    delete process.env.GEMINI_API_KEY;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return response({});
    }) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toMatchObject({
      status: 503,
    });
    expect(calls).toBe(0);
  });
  test("rejects unrelated notes", async () => {
    globalThis.fetch = (async () =>
      response({ relevant: false })) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toMatchObject({
      response: { code: "OFF_TOPIC" },
    });
  });
  test("rejects duplicate drafts", async () => {
    let calls = 0;
    globalThis.fetch = (async () =>
      response(
        ++calls === 1 ? { relevant: true } : { suggestions: [draft, draft] },
      )) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toMatchObject({
      response: { code: "AI_INVALID_RESPONSE" },
    });
  });
  test("maps quota and timeout errors", async () => {
    globalThis.fetch = (async () =>
      new Response(null, { status: 429 })) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toMatchObject({
      status: 429,
    });
    globalThis.fetch = (async () => {
      throw new DOMException("timeout", "TimeoutError");
    }) as unknown as typeof fetch;
    await expect(generateSuggestions(input)).rejects.toMatchObject({
      status: 503,
    });
  });
});
