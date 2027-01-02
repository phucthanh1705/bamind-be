import { Controller, UseGuards } from "@nestjs/common";
import { GrpcAuthGuard } from "../../../libs/shared/grpc-auth";
import { GrpcMethod } from "@nestjs/microservices";
import { WorkspaceService } from "./workspace.service";
@Controller()
@UseGuards(GrpcAuthGuard)
export class WorkspaceController {
  constructor(private readonly service: WorkspaceService) {}
  @GrpcMethod("WorkspaceService", "Inbox") inbox(
    data: Parameters<WorkspaceService["inbox"]>[0],
  ) {
    return this.service.inbox(data);
  }
  @GrpcMethod("WorkspaceService", "ManageTeam") manageTeam(
    data: Parameters<WorkspaceService["manageTeam"]>[0],
  ) {
    return this.service.manageTeam(data);
  }
  @GrpcMethod("WorkspaceService", "ListAttachments") listAttachments(
    data: Parameters<WorkspaceService["listAttachments"]>[0],
  ) {
    return this.service.listAttachments(data);
  }
  @GrpcMethod("WorkspaceService", "CreateAttachment") createAttachment(
    data: Parameters<WorkspaceService["createAttachment"]>[0],
  ) {
    return this.service.createAttachment(data);
  }
  @GrpcMethod("WorkspaceService", "DeleteAttachment") deleteAttachment(
    data: Parameters<WorkspaceService["deleteAttachment"]>[0],
  ) {
    return this.service.deleteAttachment(data);
  }
  @GrpcMethod("WorkspaceService", "GetCanvasLayout") getCanvasLayout(
    data: Parameters<WorkspaceService["getCanvasLayout"]>[0],
  ) {
    return this.service.getCanvasLayout(data);
  }
  @GrpcMethod("WorkspaceService", "PutCanvasLayout") putCanvasLayout(
    data: Parameters<WorkspaceService["putCanvasLayout"]>[0],
  ) {
    return this.service.putCanvasLayout(data);
  }
  @GrpcMethod("WorkspaceService", "ListMembers") listMembers(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.listMembers(data);
  }
  @GrpcMethod("WorkspaceService", "CreateInvitation") createInvitation(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.createInvitation(data);
  }
  @GrpcMethod("WorkspaceService", "RevokeInvitation") revokeInvitation(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.revokeInvitation(data);
  }
  @GrpcMethod("WorkspaceService", "AcceptInvitation") acceptInvitation(data: {
    actorId: string;
    token: string;
  }) {
    return this.service.acceptInvitation(data);
  }
  @GrpcMethod("WorkspaceService", "GetWorkspace") get(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.get(data);
  }
  @GrpcMethod("WorkspaceService", "UpdateWorkspace") update(data: {
    actorId: string;
    workspaceId: string;
    name: string;
    goal: string;
    description: string;
  }) {
    return this.service.update(data);
  }
  @GrpcMethod("WorkspaceService", "CreateWorkspace") create(data: {
    actorId: string;
    name: string;
    goal: string;
    description: string;
  }) {
    return this.service.create(data);
  }
  @GrpcMethod("WorkspaceService", "ListWorkspaces") list(data: {
    actorId: string;
  }) {
    return this.service.list(data);
  }
  @GrpcMethod("WorkspaceService", "ListNotes") listNotes(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.listNotes(data);
  }
  @GrpcMethod("WorkspaceService", "ConfirmSuggestion")
  confirmSuggestion(
    data: Parameters<WorkspaceService["confirmSuggestion"]>[0],
  ) {
    return this.service.confirmSuggestion(data);
  }
  @GrpcMethod("WorkspaceService", "CreateNote") createNote(
    data: Parameters<WorkspaceService["createNote"]>[0],
  ) {
    return this.service.createNote(data);
  }
  @GrpcMethod("WorkspaceService", "UpdateNote") updateNote(
    data: Parameters<WorkspaceService["updateNote"]>[0],
  ) {
    return this.service.updateNote(data);
  }
  @GrpcMethod("WorkspaceService", "DeleteNote") deleteNote(
    data: Parameters<WorkspaceService["deleteNote"]>[0],
  ) {
    return this.service.deleteNote(data);
  }
  @GrpcMethod("WorkspaceService", "ListTasks") listTasks(data: {
    actorId: string;
    workspaceId: string;
  }) {
    return this.service.listTasks(data);
  }
  @GrpcMethod("WorkspaceService", "CreateTask") createTask(
    data: Parameters<WorkspaceService["createTask"]>[0],
  ) {
    return this.service.createTask(data);
  }
  @GrpcMethod("WorkspaceService", "UpdateTask") updateTask(
    data: Parameters<WorkspaceService["updateTask"]>[0],
  ) {
    return this.service.updateTask(data);
  }
  @GrpcMethod("WorkspaceService", "DeleteTask") deleteTask(
    data: Parameters<WorkspaceService["deleteTask"]>[0],
  ) {
    return this.service.deleteTask(data);
  }
  @GrpcMethod("WorkspaceService", "ConvertNoteToTask") convertNoteToTask(
    data: Parameters<WorkspaceService["convertNoteToTask"]>[0],
  ) {
    return this.service.convertNoteToTask(data);
  }
}
