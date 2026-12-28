import { afterEach, describe, expect, test } from "bun:test";
import { generateSuggestions } from "./ai-suggestions";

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
