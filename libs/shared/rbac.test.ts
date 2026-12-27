import { describe, expect, test } from "bun:test";
import {
  hasSystemRole,
  hasWorkspacePermission,
  SystemRole,
  WorkspacePermission,
  WorkspaceRole,
} from "./rbac";

describe("role permissions", () => {
  test("owner manages workspace and member can edit ideas but not invite", () => {
    expect(
      hasWorkspacePermission(WorkspaceRole.Owner, WorkspacePermission.Invite),
    ).toBe(true);
    expect(
      hasWorkspacePermission(
        WorkspaceRole.Member,
        WorkspacePermission.EditNotes,
      ),
    ).toBe(true);
    expect(
      hasWorkspacePermission(WorkspaceRole.Member, WorkspacePermission.Invite),
    ).toBe(false);
  });
  test("unknown roles fail closed and admin is separate from workspace roles", () => {
    expect(hasWorkspacePermission("admin", WorkspacePermission.Read)).toBe(
      false,
    );
    expect(hasWorkspacePermission(undefined, WorkspacePermission.Read)).toBe(
      false,
    );
    expect(hasSystemRole(["admin"], SystemRole.Admin)).toBe(true);
    expect(hasSystemRole(["member"], SystemRole.Admin)).toBe(false);
  });
});
