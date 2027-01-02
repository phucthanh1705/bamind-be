import { describe, expect, test } from "bun:test";
import { validCanvasLayout, readyToClose } from "./canvas-layout";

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

test("rejects orphan and cyclic work trees while allowing a blocker under the goal", () => {
  const data = layout();
  const id = Object.keys(data.nodeMeta)[0];
  const node = Object.values(data.nodeMeta)[0];
  const check = (parentId: string) =>
    validCanvasLayout({
      ...data,
      nodeMeta: {
        [id]: {
          ...node,
          parentId,
          milestone: true,
          criteria: [{ ...node.criteria[0], blocker: true }],
        },
      },
    });
  expect(check("__goal__")).toBe(true);
  expect(check(id)).toBe(false);
  expect(check("507f1f77bcf86cd799439019")).toBe(false);
});
test("closing a parent requires evidence for every child, including nested work", () => {
  const nodes = {
    a: { criteria: [] },
    b: { parentId: "a", criteria: [] },
    c: { parentId: "b", criteria: [{ done: false }] },
    unrelated: { criteria: [{ done: false }] },
  };
  const task = { sourceNoteId: "c", status: "done" };
  expect(readyToClose(nodes, "a", [task])).toBe(false);
  nodes.c.criteria[0].done = true;
  expect(readyToClose(nodes, "a", [{ ...task, status: "todo" }])).toBe(false);
  expect(readyToClose(nodes, "a", [task])).toBe(true);
  expect(
    readyToClose({ ...nodes, c: { ...nodes.c, criteria: [] } }, "a", []),
  ).toBe(false);
});
