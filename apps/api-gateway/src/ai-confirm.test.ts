import { expect, test, spyOn } from "bun:test";
import { CanvasDrafts } from "./ai-suggestions";
import { WorkspaceService } from "../../workspace-service/src/workspace.service";
import { validCanvasLayout } from "../../workspace-service/src/canvas-layout";
const actorId = "1".repeat(24),
  workspaceId = "2".repeat(24),
  parent = "3".repeat(24);
const suggestion = {
  id: crypto.randomUUID(),
  scenario: "criteria" as const,
  title: "Review",
  summary: "Check keyboard",
  criteria: ["Tab works"],
  suggestedKind: "next_step" as const,
};
function setup(parentId = "__goal__") {
  const drafts = new CanvasDrafts();
  drafts.remember(actorId, workspaceId, parentId, [suggestion]);
  const input = {
    ...drafts.resolve(actorId, workspaceId, suggestion.id),
    x: 100,
    y: 200,
    expectedVersion: 0,
  };
  const ws = {
    canvasVersion: 0,
    canvasLayout: "",
    pendingAiNode: undefined as string | undefined,
  };
  const state = { member: true, source: true, fail: false };
  const store = {
    findOne: () => ({ lean: async () => (state.member ? { ...ws } : null) }),
    findOneAndUpdate: (
      query: Record<string, unknown>,
      update: { $set: object },
    ) => ({
      lean: async () => {
        expect(query["members.userId"]).toBe(actorId);
        expect(query.canvasVersion).toEqual({ $in: [0, null] });
        if (ws.canvasVersion !== 0) return null;
        Object.assign(ws, update.$set);
        ws.canvasVersion++;
        return ws;
      },
    }),
    updateOne: async () => {
      ws.pendingAiNode = undefined;
    },
  };
  let saved: Record<string, unknown> | undefined;
  const notes = {
    exists: async (q: unknown) => {
      expect(q).toEqual({ _id: parent, workspaceId });
      return state.source;
    },
    findOne: () => ({ lean: async () => saved }),
    updateOne: async (q: { _id: string }, u: { $setOnInsert: object }) => {
      if (state.fail) throw new Error("offline");
      saved ??= { ...q, ...u.$setOnInsert };
    },
  };
  return {
    input,
    ws,
    drafts,
    state,
    service: new WorkspaceService(store as never, notes as never),
  };
}
test("private drafts expire and cannot be confirmed by another account or workspace", () => {
  const { drafts } = setup();
  expect(() => drafts.resolve(parent, workspaceId, suggestion.id)).toThrow();
  expect(() => drafts.resolve(actorId, parent, suggestion.id)).toThrow();
  const now = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(now + 900001);
  try {
    expect(() => drafts.resolve(actorId, workspaceId, suggestion.id)).toThrow();
  } finally {
    clock.mockRestore();
  }
});
for (const source of [parent, "__goal__"])
  test(
    "creates one confirmed child of " + source + " and safely replays",
    async () => {
      const { service, input, ws } = setup(source);
      const result = await service.confirmSuggestion(input);
      expect(result.note).toMatchObject({
        id: input.nodeId,
        authorId: actorId,
        x: 100,
        y: 200,
        title: "Review",
        content: "Check keyboard",
      });
      const layout = JSON.parse(result.canvas.layout);
      expect(validCanvasLayout(layout)).toBe(true);
      expect(layout.nodeMeta[result.note.id]).toMatchObject({
        confirmedAi: true,
        parentId: source,
        kind: "next_step",
        criteria: [{ text: "Tab works", done: false }],
      });
      expect(layout.connectors[0]).toMatchObject({
        fromId: source,
        toId: result.note.id,
      });
      expect(await service.confirmSuggestion({ ...input, x: 999 })).toEqual(
        result,
      );
      expect(ws.canvasVersion).toBe(1);
    },
  );
test("rejects missing membership, deleted source, invalid position and stale version without writing", async () => {
  const { service, input, state, ws } = setup(parent);
  state.member = false;
  await expect(service.confirmSuggestion(input)).rejects.toThrow(
    "WORKSPACE_NOT_FOUND",
  );
  state.member = true;
  state.source = false;
  await expect(service.confirmSuggestion(input)).rejects.toThrow(
    "NOTE_NOT_FOUND",
  );
  await expect(
    service.confirmSuggestion({ ...input, x: Infinity }),
  ).rejects.toThrow("INVALID_AI_NODE");
  await expect(
    service.confirmSuggestion({ ...input, expectedVersion: 4 }),
  ).rejects.toThrow("VERSION_CONFLICT");
  expect(ws.canvasVersion).toBe(0);
});
test("recovers committed layout after interrupted note write", async () => {
  const { service, input, state, ws } = setup();
  state.fail = true;
  await expect(service.confirmSuggestion(input)).rejects.toThrow("offline");
  expect(ws.pendingAiNode).toBeTruthy();
  state.fail = false;
  await service.getCanvasLayout(input);
  expect(ws.pendingAiNode).toBeUndefined();
  expect((await service.confirmSuggestion(input)).canvas.version).toBe(1);
});
