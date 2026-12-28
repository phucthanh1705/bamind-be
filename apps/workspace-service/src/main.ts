import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { MongooseModule } from "@nestjs/mongoose";
import { MicroserviceOptions, Transport } from "@nestjs/microservices";
import { join } from "node:path";
import { mongoUri } from "../../../libs/shared/config";
import { WorkspaceController } from "./workspace.controller";
import { WorkspaceService } from "./workspace.service";
import {
  AttachmentSchema,
  NoteSchema,
  TaskSchema,
  WorkspaceSchema,
} from "./workspace.schema";
import { internalSecret } from "../../../libs/shared/grpc-auth";

@Module({
  imports: [
    MongooseModule.forRoot(mongoUri("WORKSPACE_DB_NAME")),
    MongooseModule.forFeature([
      { name: "Workspace", schema: WorkspaceSchema },
      { name: "Note", schema: NoteSchema },
      { name: "Task", schema: TaskSchema },
      { name: "Attachment", schema: AttachmentSchema },
    ]),
  ],
  controllers: [WorkspaceController],
  providers: [WorkspaceService],
})
class WorkspaceModule {}
async function bootstrap() {
  internalSecret();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    WorkspaceModule,
    {
      transport: Transport.GRPC,
      options: {
        package: "workspace",
        protoPath: join(process.cwd(), "proto/workspace.proto"),
        url:
          process.env.WORKSPACE_GRPC_BIND ||
          process.env.WORKSPACE_GRPC_ADDRESS ||
          "127.0.0.1:50052",
      },
    },
  );
  await app.listen();
}
void bootstrap();
