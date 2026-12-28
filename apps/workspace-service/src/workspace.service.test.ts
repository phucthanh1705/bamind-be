import { describe, expect, test } from "bun:test";
import { WorkspaceService } from "./workspace.service";

describe("workspace service", () => {
  test("attachment upload is scoped to a member and a note and returns the stored content", async () => {
    const workspaceId = "507f1f77bcf86cd799439012";
    const noteId = "507f1f77bcf86cd799439013";
    const actorId = "507f1f77bcf86cd799439011";
    let stored: Record<string, unknown> = {};
    const workspaces = {
      findOne: () => ({
        lean: async () => ({ members: [{ userId: actorId, role: "member" }] }),
      }),
    };
    const notes = {
      exists: async (query: unknown) => {
        expect(query).toEqual({ _id: noteId, workspaceId });
        return true;
      },
    };
    const attachments = {
      create: async (input: Record<string, unknown>) => {
        stored = input;
        return {
          ...input,
          _id: noteId,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        };
      },
    };
    const service = new WorkspaceService(
      workspaces as never,
      notes as never,
      {} as never,
      attachments as never,
    );
    const result = await service.createAttachment({
      actorId,
      workspaceId,
      noteId,
      name: "note.txt",
      mimeType: "text/plain",
      data: Buffer.from("hello").toString("base64"),
    });
    expect(stored.workspaceId).toBe(workspaceId);
    expect(result.dataUrl).toBe("data:text/plain;base64,aGVsbG8=");
    expect(result.sizeBytes).toBe(5);
  });
  test("attachment upload rejects a mismatched file signature", async () => {
    const workspaces = {
      findOne: () => ({ lean: async () => ({ members: [] }) }),
    };
    const notes = { exists: async () => true };
    const service = new WorkspaceService(workspaces as never, notes as never);
    await expect(
      service.createAttachment({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
        noteId: "507f1f77bcf86cd799439013",
        name: "bad.png",
        mimeType: "image/png",
        data: Buffer.from("hello").toString("base64"),
      }),
    ).rejects.toThrow();
  });
  test("canvas layout cannot be read by a non-member", async () => {
    const store = { findOne: () => ({ lean: async () => null }) };
    const service = new WorkspaceService(store as never);
    await expect(
      service.getCanvasLayout({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
      }),
    ).rejects.toThrow();
  });
  test("canvas update rejects a stale version", async () => {
    let filter: Record<string, unknown> = {};
    const store = {
      findOne: () => ({ lean: async () => ({ members: [] }) }),
      findOneAndUpdate: (query: Record<string, unknown>) => {
        filter = query;
        return { lean: async () => null };
      },
    };
    const service = new WorkspaceService(store as never);
    await expect(
      service.putCanvasLayout({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
        expectedVersion: 2,
        layout: JSON.stringify({
          goalPosition: { x: 0, y: 0 },
          nodeMeta: {},
          connectors: [],
          zones: [],
          freeTexts: [],
        }),
      }),
    ).rejects.toThrow();
    expect(filter.canvasVersion).toBe(2);
    expect(filter["members.userId"]).toBe("507f1f77bcf86cd799439011");
  });
  test("member list is scoped to the authenticated actor", async () => {
    let filter: unknown;
    const store = {
      findOne: (query: unknown) => {
        filter = query;
        return { select: () => ({ lean: async () => null }) };
      },
    };
    const service = new WorkspaceService(store as never);
    await expect(
      service.listMembers({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
      }),
    ).rejects.toThrow();
    expect(filter).toEqual({
      _id: "507f1f77bcf86cd799439012",
      "members.userId": "507f1f77bcf86cd799439011",
    });
  });
  test("invitation acceptance checks expiry, capacity and existing membership atomically", async () => {
    let query: Record<string, unknown> = {};
    let update: Record<string, unknown> = {};
    const store = {
      findOneAndUpdate: (
        filter: Record<string, unknown>,
        changes: Record<string, unknown>,
      ) => {
        query = filter;
        update = changes;
        return { lean: async () => null };
      },
    };
    const service = new WorkspaceService(store as never);
    await expect(
      service.acceptInvitation({
        actorId: "507f1f77bcf86cd799439011",
        token: "a".repeat(64),
      }),
    ).rejects.toThrow();
    expect(query.invitationExpiresAt).toHaveProperty("$gt");
    expect(query["members.userId"]).toEqual({
      $ne: "507f1f77bcf86cd799439011",
    });
    expect(query["members.9"]).toEqual({ $exists: false });
    expect(update.$unset).toHaveProperty("invitationHash");
  });
  test("only owner can generate invitation", async () => {
    let query: Record<string, unknown> = {};
    const store = {
      findOneAndUpdate: (filter: Record<string, unknown>) => {
        query = filter;
        return { lean: async () => null };
      },
    };
    const service = new WorkspaceService(store as never);
    await expect(
      service.createInvitation({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
      }),
    ).rejects.toThrow();
    expect(query.members).toEqual({
      $elemMatch: { userId: "507f1f77bcf86cd799439011", role: "owner" },
    });
  });
  test("update restricts the atomic write to workspace owners", async () => {
    let query: unknown;
    const store = {
      findOneAndUpdate: (filter: unknown) => {
        query = filter;
        return { lean: async () => null };
      },
    };
    const service = new WorkspaceService(store as never);
    await expect(
      service.update({
        actorId: "507f1f77bcf86cd799439011",
        workspaceId: "507f1f77bcf86cd799439012",
        name: "Team",
        goal: "Goal",
        description: "",
      }),
    ).rejects.toThrow();
    expect(query).toEqual({
      _id: "507f1f77bcf86cd799439012",
      members: {
        $elemMatch: { userId: "507f1f77bcf86cd799439011", role: "owner" },
      },
    });
  });
  test("creates a workspace with the caller as owner", async () => {
    let created: Record<string, unknown> = {};
    const store = {
      create: async (input: Record<string, unknown>) => {
        created = input;
        return { ...input, _id: "workspace-id" };
      },
    };
    const service = new WorkspaceService(store as never);
    const result = await service.create({
      actorId: "507f1f77bcf86cd799439011",
      name: " Team ",
      goal: " Plan ",
      description: "",
    });
    expect(result.role).toBe("owner");
    expect(created.members).toEqual([
      { userId: "507f1f77bcf86cd799439011", role: "owner" },
    ]);
    expect(created.name).toBe("Team");
  });
  test("rejects invalid actor or empty goal", async () => {
    const service = new WorkspaceService({} as never);
    await expect(
      service.create({
        actorId: "bad",
        name: "Team",
        goal: "Goal",
        description: "",
      }),
    ).rejects.toThrow();
    await expect(
      service.create({
        actorId: "507f1f77bcf86cd799439011",
        name: "Team",
        goal: " ",
        description: "",
      }),
    ).rejects.toThrow();
  });
});
