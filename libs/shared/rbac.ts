/** System roles never imply workspace membership. */
export enum SystemRole {
  Admin = "admin",
}
export enum WorkspaceRole {
  Owner = "owner",
  Member = "member",
}
export enum WorkspacePermission {
  Read = "workspace:read",
  Manage = "workspace:manage",
  Invite = "member:invite",
  ManageMembers = "member:manage",
  EditNotes = "note:write",
  EditTasks = "task:write",
}
const rolePermissions: Record<WorkspaceRole, readonly WorkspacePermission[]> = {
  [WorkspaceRole.Owner]: Object.values(WorkspacePermission),
  [WorkspaceRole.Member]: [
    WorkspacePermission.Read,
    WorkspacePermission.EditNotes,
    WorkspacePermission.EditTasks,
  ],
};
export function hasWorkspacePermission(
  role: string | undefined,
  permission: WorkspacePermission,
): boolean {
  return (
    (role === WorkspaceRole.Owner || role === WorkspaceRole.Member) &&
    rolePermissions[role].includes(permission)
  );
}
export function hasSystemRole(
  roles: readonly string[],
  role: SystemRole,
): boolean {
  return roles.includes(role);
}
