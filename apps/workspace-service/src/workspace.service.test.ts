import { describe, expect, test } from "bun:test";
import { WorkspaceService } from "./workspace.service";

describe("workspace service", () => {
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
