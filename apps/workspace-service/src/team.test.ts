import { test, expect } from "bun:test";
import { WorkspaceService } from "./workspace.service";
const actorId = "507f1f77bcf86cd799439011";
const workspaceId = "507f1f77bcf86cd799439012";
const input = {
  actorId,
  workspaceId,
  email: "person@example.com",
  target: "a".repeat(32),
};
test("accept consumes only a live invitation for the verified email, with a fixed member role", async () => {
  const service = new WorkspaceService({
    updateOne: async (query: unknown, update: unknown) => {
      expect(query).toMatchObject({
        _id: workspaceId,
        pending: {
          $elemMatch: {
            email: input.email,
            id: input.target,
            expires: { $gt: expect.any(Date) },
          },
        },
        "members.userId": { $ne: actorId },
        "members.9": { $exists: false },
      });
      expect(update).toEqual({
        $push: { members: { userId: actorId, role: "member" } },
        $pull: { pending: { email: input.email, id: input.target } },
      });
      return { modifiedCount: 1 };
    },
  } as never);
  expect(await service.manageTeam({ ...input, action: "accept" })).toEqual({
    message: "OK",
  });
});
test("owner actions require owner membership and deny missing matches", async () => {
  const service = new WorkspaceService({
    updateOne: async (query: unknown) => {
      expect(query).toMatchObject({
        _id: workspaceId,
        members: { $elemMatch: { userId: actorId, role: "owner" } },
      });
      return { modifiedCount: 0, matchedCount: 0 };
    },
  } as never);
  for (const action of ["invite", "revoke", "remove"])
    await expect(
      service.manageTeam({
        ...input,
        action,
        target: action === "remove" ? workspaceId : "recipient@example.com",
      }),
    ).rejects.toThrow();
});
test("expired, revoked and replayed invitations cannot be read, accepted or declined", async () => {
  const service = new WorkspaceService({
    updateOne: async () => ({ modifiedCount: 0, matchedCount: 0 }),
  } as never);
  for (const action of ["accept", "decline", "read"])
    await expect(service.manageTeam({ ...input, action })).rejects.toThrow();
});
test("only the owner sees pending email addresses", async () => {
  for (const role of ["member", "owner"]) {
    const service = new WorkspaceService({
      findOne: () => ({
        select: () => ({
          lean: async () => ({
            members: [{ userId: actorId, role }],
            pending: [
              {
                email: "new@example.com",
                expires: new Date(Date.now() + 60000),
              },
              { email: "old@example.com", expires: new Date(0) },
            ],
          }),
        }),
      }),
    } as never);
    expect((await service.listMembers(input)).pendingEmails).toEqual(
      role === "owner" ? ["new@example.com"] : [],
    );
  }
});
