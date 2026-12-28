import { describe, expect, test } from "bun:test";
import { validCanvasLayout } from "./canvas-layout";

const layout = () => ({
  goalPosition: { x: 36, y: 180 },
  nodeMeta: {
    "507f1f77bcf86cd799439012": {
      kind: "idea",
      accent: "explore",
      emoji: "💡",
      criteria: [{ id: "c1", text: "Check", done: false }],
      links: [{ id: "l1", label: "Reference", url: "https://example.com" }],
      attachments: [],
      votes: 0,
    },
  },
  connectors: [
    {
      id: "edge-1",
      fromId: "__goal__",
      toId: "507f1f77bcf86cd799439012",
      style: "solid",
    },
  ],
  zones: [],
  freeTexts: [],
});
describe("canvas layout validation", () => {
  test("accepts a valid layout", () =>
    expect(validCanvasLayout(layout())).toBe(true));
  test("rejects unsafe links and embedded attachments", () => {
    const data = layout();
    data.nodeMeta["507f1f77bcf86cd799439012"].links[0].url =
      "javascript:alert(1)";
    expect(validCanvasLayout(data)).toBe(false);
    expect(validCanvasLayout({ ...layout(), aiDrafts: [] })).toBe(false);
  });
  test("rejects malformed nested data", () => {
    expect(validCanvasLayout({ ...layout(), connectors: [null] })).toBe(false);
    expect(
      validCanvasLayout({ ...layout(), goalPosition: { x: 0, y: Infinity } }),
    ).toBe(false);
  });
});
