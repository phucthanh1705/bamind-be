import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { RpcException } from "@nestjs/microservices";
import { status } from "@grpc/grpc-js";
import { isValidObjectId, Model } from "mongoose";

type Workspace = {
  _id: { toString(): string };
  name: string;
  goal: string;
  description: string;
  members: { userId: string; role: string }[];
};
@Injectable()
export class WorkspaceService {
  constructor(
    @InjectModel("Workspace") private readonly workspaces: Model<Workspace>,
  ) {}
  async get(input: { actorId: string; workspaceId: string }) {
    if (!isValidObjectId(input.actorId) || !isValidObjectId(input.workspaceId))
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    const doc = await this.workspaces
      .findOne({ _id: input.workspaceId, "members.userId": input.actorId })
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    return {
      id: doc._id.toString(),
      name: doc.name,
      goal: doc.goal,
      description: doc.description,
      role:
        doc.members.find((member) => member.userId === input.actorId)?.role ??
        "",
    };
  }
  async update(input: {
    actorId: string;
    workspaceId: string;
    name: string;
    goal: string;
    description: string;
  }) {
    if (
      !isValidObjectId(input.actorId) ||
      !isValidObjectId(input.workspaceId) ||
      !input.name?.trim() ||
      input.name.length > 100 ||
      !input.goal?.trim() ||
      input.goal.length > 2000 ||
      (input.description?.length ?? 0) > 4000
    )
      throw new RpcException({
        code: status.INVALID_ARGUMENT,
        message: "INVALID_WORKSPACE",
      });
    const doc = await this.workspaces
      .findOneAndUpdate(
        {
          _id: input.workspaceId,
          members: { $elemMatch: { userId: input.actorId, role: "owner" } },
        },
        {
          $set: {
            name: input.name.trim(),
            goal: input.goal.trim(),
            description: input.description?.trim() ?? "",
          },
        },
        { new: true },
      )
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    return {
      id: doc._id.toString(),
      name: doc.name,
      goal: doc.goal,
      description: doc.description,
      role: "owner",
    };
  }
  async create(input: {
    actorId: string;
    name: string;
    goal: string;
    description: string;
  }) {
    if (
      !isValidObjectId(input.actorId) ||
      !input.name?.trim() ||
      input.name.length > 100 ||
      !input.goal?.trim() ||
      input.goal.length > 2000 ||
      (input.description?.length ?? 0) > 4000
    ) {
      throw new RpcException({
        code: status.INVALID_ARGUMENT,
        message: "INVALID_WORKSPACE",
      });
    }
    const doc = await this.workspaces.create({
      name: input.name.trim(),
      goal: input.goal.trim(),
      description: input.description?.trim() ?? "",
      members: [{ userId: input.actorId, role: "owner" }],
    });
    return {
      id: doc._id.toString(),
      name: doc.name,
      goal: doc.goal,
      description: doc.description,
      role: "owner",
    };
  }
  async list(input: { actorId: string }) {
    if (!isValidObjectId(input.actorId))
      throw new RpcException({
        code: status.UNAUTHENTICATED,
        message: "INVALID_ACCESS_TOKEN",
      });
    const docs = await this.workspaces
      .find({ "members.userId": input.actorId })
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    return {
      workspaces: docs.map((doc) => ({
        id: doc._id.toString(),
        name: doc.name,
        goal: doc.goal,
        description: doc.description,
        role:
          doc.members.find((member) => member.userId === input.actorId)?.role ??
          "",
      })),
    };
  }
}
