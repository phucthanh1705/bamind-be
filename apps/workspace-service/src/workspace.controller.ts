import { Controller, UseGuards } from "@nestjs/common";
import { GrpcAuthGuard } from "../../../libs/shared/grpc-auth";
import { GrpcMethod } from "@nestjs/microservices";
import { WorkspaceService } from "./workspace.service";
@Controller()
@UseGuards(GrpcAuthGuard)
export class WorkspaceController {
  constructor(private readonly service: WorkspaceService) {}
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
}
