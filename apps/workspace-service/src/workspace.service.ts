import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { RpcException } from "@nestjs/microservices";
import { status } from "@grpc/grpc-js";
import { isValidObjectId, Model } from "mongoose";
import { createHash, randomBytes } from "node:crypto";
import {
  validCanvasLayout,
  readyToClose,
  type WorkNode,
} from "./canvas-layout";

type Workspace = {
  _id: { toString(): string };
  name: string;
  goal: string;
  description: string;
  pending?: {
    id: string;
    email: string;
    created: Date;
    expires: Date;
    read: boolean;
  }[];
  receipts?: { userId: string; id: string }[];
  pendingAiNode?: string;
  aiReceipts?: { id: string; until: number }[];
  canvasLayout?: string;
  canvasVersion?: number;
  members: { userId: string; role: string }[];
};
type Entity = {
  _id: { toString(): string };
  workspaceId: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  [key: string]: unknown;
};
const invalid = (message: string) =>
  new RpcException({ code: status.INVALID_ARGUMENT, message });
const conflict = () =>
  new RpcException({ code: status.ABORTED, message: "VERSION_CONFLICT" });
@Injectable()
export class WorkspaceService {
  constructor(
    @InjectModel("Workspace") private readonly workspaces: Model<Workspace>,
    @InjectModel("Note")
    private readonly notes: Model<Entity> = {} as Model<Entity>,
    @InjectModel("Task")
    private readonly tasks: Model<Entity> = {} as Model<Entity>,
    @InjectModel("Attachment")
    private readonly attachments: Model<Entity> = {} as Model<Entity>,
  ) {}
  private validIds(...ids: string[]) {
    return ids.every((id) => isValidObjectId(id));
  }
  private validText(value: string, max: number, required = false) {
    return (
      typeof value === "string" &&
      value.length <= max &&
      (!required || Boolean(value.trim()))
    );
  }
  private validPosition(value: number) {
    return Number.isFinite(value) && Math.abs(value) <= 1_000_000;
  }
  private dueDate(value: string) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? undefined : date;
  }
  private async member(workspaceId: string, actorId: string) {
    if (!this.validIds(workspaceId, actorId))
      throw invalid("INVALID_WORKSPACE");
    const workspace = await this.workspaces
      .findOne({ _id: workspaceId, "members.userId": actorId })
      .lean();
    if (!workspace)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    return workspace;
  }
  private async assignee(workspace: Workspace, assigneeId: string) {
    if (
      assigneeId &&
      (!isValidObjectId(assigneeId) ||
        !workspace.members.some((member) => member.userId === assigneeId))
    )
      throw invalid("INVALID_ASSIGNEE");
  }
  private async attachmentNote(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (!this.validIds(input.noteId)) throw invalid("INVALID_NOTE");
    if (
      !(await this.notes.exists({
        _id: input.noteId,
        workspaceId: input.workspaceId,
      }))
    )
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "NOTE_NOT_FOUND",
      });
  }
  private attachmentReply(doc: Entity) {
    const raw = doc.data as Buffer | { buffer: Buffer };
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer);
    const mimeType = doc.mimeType as string;
    return {
      id: doc._id.toString(),
      name: doc.name as string,
      mimeType,
      sizeBytes: data.length,
      kind: mimeType.startsWith("image/") ? "image" : "document",
      dataUrl: `data:${mimeType};base64,${data.toString("base64")}`,
      addedAt: doc.createdAt.toISOString(),
    };
  }
  async listAttachments(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
  }) {
    await this.attachmentNote(input);
    const attachments = await this.attachments
      .find({ workspaceId: input.workspaceId, noteId: input.noteId })
      .sort({ createdAt: 1 })
      .limit(3)
      .lean();
    return {
      attachments: attachments.map((item) => this.attachmentReply(item)),
    };
  }
  async createAttachment(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
    name: string;
    mimeType: string;
    data: string;
  }) {
    await this.attachmentNote(input);
    if (
      !this.validText(input.name, 255, true) ||
      ![
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "application/pdf",
        "text/plain",
      ].includes(input.mimeType) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        input.data,
      ) ||
      input.data.length > 700000
    )
      throw invalid("INVALID_ATTACHMENT");
    const data = Buffer.from(input.data, "base64");
    if (!data.length || data.length > 512000)
      throw invalid("INVALID_ATTACHMENT");
    const validMime =
      input.mimeType === "image/png"
        ? data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
        : input.mimeType === "image/jpeg"
          ? data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
          : input.mimeType === "image/gif"
            ? /^GIF8[79]a$/.test(data.subarray(0, 6).toString("ascii"))
            : input.mimeType === "image/webp"
              ? data.subarray(0, 4).toString("ascii") === "RIFF" &&
                data.subarray(8, 12).toString("ascii") === "WEBP"
              : input.mimeType === "application/pdf"
                ? data.subarray(0, 5).toString("ascii") === "%PDF-"
                : !data.includes(0);
    if (!validMime) throw invalid("INVALID_ATTACHMENT");
    for (let slot = 0; slot < 3; slot++) {
      try {
        const doc = await this.attachments.create({
          workspaceId: input.workspaceId,
          noteId: input.noteId,
          name: input.name.trim(),
          mimeType: input.mimeType,
          data,
          slot,
        });
        return this.attachmentReply(doc);
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }
    throw invalid("ATTACHMENT_LIMIT_REACHED");
  }
  async deleteAttachment(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
    attachmentId: string;
  }) {
    await this.attachmentNote(input);
    if (!this.validIds(input.attachmentId)) throw invalid("INVALID_ATTACHMENT");
    const doc = await this.attachments
      .findOneAndDelete({
        _id: input.attachmentId,
        workspaceId: input.workspaceId,
        noteId: input.noteId,
      })
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "ATTACHMENT_NOT_FOUND",
      });
    return { message: "ATTACHMENT_DELETED" };
  }

  // Standalone Mongo: commit layout and a recoverable note write in the same
  // versioned workspace update. Replaying never overwrites later note edits.
  private async finishNode(workspaceId: string, pending?: string) {
    if (!pending) return;
    const { nodeId, ...fields } = JSON.parse(pending);
    await this.notes.updateOne(
      { _id: nodeId, workspaceId },
      {
        $setOnInsert: {
          ...fields,
          workspaceId,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true, timestamps: false },
    );
    await this.workspaces.updateOne(
      { _id: workspaceId, pendingAiNode: pending },
      { $unset: { pendingAiNode: 1 } },
    );
  }
  async confirmSuggestion(input: {
    actorId: string;
    workspaceId: string;
    nodeId: string;
    parentId: string;
    title: string;
    content: string;
    kind: string;
    criteria?: string[];
    x: number;
    y: number;
    expectedVersion: number;
  }) {
    const { actorId, workspaceId, nodeId, parentId, x, y, expectedVersion } =
      input;
    const ws = await this.member(workspaceId, actorId);
    if (
      !/^[a-f0-9]{24}$/.test(nodeId) ||
      !this.validPosition(x) ||
      !this.validPosition(y) ||
      !this.validText(input.title, 200, true) ||
      !this.validText(input.content, 1000, true) ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 0 ||
      !Array.isArray(input.criteria ?? []) ||
      (input.criteria ?? []).length > 10 ||
      (input.criteria ?? []).some((c) => !this.validText(c, 1000, true))
    )
      throw invalid("INVALID_AI_NODE");
    await this.finishNode(workspaceId, ws.pendingAiNode);
    const filter = {
      _id: nodeId,
      workspaceId,
      authorId: actorId,
      provenance: "confirmed",
    };
    const existing = await this.notes.findOne(filter).lean();
    if (existing)
      return {
        note: this.noteReply(existing),
        canvas: await this.getCanvasLayout(input),
      };
    const now = Date.now();
    const aiReceipts = (ws.aiReceipts ?? []).filter((r) => r.until > now);
    if (aiReceipts.some((r) => r.id === nodeId))
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "NOTE_NOT_FOUND",
      });
    aiReceipts.push({ id: nodeId, until: now + 900000 });
    if ((ws.canvasVersion ?? 0) !== expectedVersion) throw conflict();
    if (parentId !== "__goal__") {
      if (
        !/^[a-f0-9]{24}$/.test(parentId) ||
        !(await this.notes.exists({ _id: parentId, workspaceId }))
      )
        throw new RpcException({
          code: status.NOT_FOUND,
          message: "NOTE_NOT_FOUND",
        });
    }
    const layout = ws.canvasLayout
      ? JSON.parse(ws.canvasLayout)
      : {
          goalPosition: { x: 0, y: 0 },
          nodeMeta: {},
          connectors: [],
          zones: [],
          freeTexts: [],
        };
    const defaults = {
      kind: "idea",
      accent: "default",
      emoji: "",
      criteria: [],
      links: [],
      attachments: [],
      votes: 0,
    };
    if (parentId !== "__goal__" && !layout.nodeMeta[parentId])
      layout.nodeMeta[parentId] = defaults;
    if (layout.nodeMeta[nodeId]) throw conflict();
    layout.nodeMeta[nodeId] = {
      ...defaults,
      parentId,
      confirmedAi: true,
      kind: input.kind,
      accent: "ai",
      criteria: (input.criteria ?? []).map((text, i) => ({
        id: nodeId + "-" + i,
        text,
        done: false,
      })),
    };
    layout.connectors.push({
      id: "ai-" + nodeId,
      fromId: parentId,
      toId: nodeId,
      style: "solid",
      showArrow: true,
    });
    const serialized = JSON.stringify(layout);
    if (!validCanvasLayout(layout) || Buffer.byteLength(serialized) > 80000)
      throw invalid("INVALID_CANVAS_LAYOUT");
    const pendingAiNode = JSON.stringify({
      nodeId,
      authorId: actorId,
      title: input.title.trim(),
      content: input.content.trim(),
      x,
      y,
      provenance: "confirmed",
      aiParentId: parentId,
    });
    const saved = await this.workspaces
      .findOneAndUpdate(
        {
          _id: workspaceId,
          "members.userId": actorId,
          pendingAiNode: null,
          canvasVersion:
            expectedVersion === 0 ? { $in: [0, null] } : expectedVersion,
        },
        {
          $set: { canvasLayout: serialized, pendingAiNode, aiReceipts },
          $inc: { canvasVersion: 1 },
        },
        { new: true },
      )
      .lean();
    if (!saved) throw conflict();
    await this.finishNode(workspaceId, pendingAiNode);
    const note = await this.notes.findOne(filter).lean();
    if (!note) throw conflict();
    return {
      note: this.noteReply(note),
      canvas: { layout: serialized, version: expectedVersion + 1 },
    };
  }
  async getCanvasLayout(input: { actorId: string; workspaceId: string }) {
    const workspace = await this.member(input.workspaceId, input.actorId);
    await this.finishNode(input.workspaceId, workspace.pendingAiNode);
    return {
      layout: workspace.canvasLayout || "",
      version: workspace.canvasVersion || 0,
    };
  }
  async putCanvasLayout(input: {
    actorId: string;
    workspaceId: string;
    layout: string;
    expectedVersion: number;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (
      !Number.isInteger(input.expectedVersion) ||
      input.expectedVersion < 0 ||
      typeof input.layout !== "string" ||
      Buffer.byteLength(input.layout) > 80000
    )
      throw invalid("INVALID_CANVAS_LAYOUT");
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.layout);
    } catch {
      throw invalid("INVALID_CANVAS_LAYOUT");
    }
    if (!validCanvasLayout(parsed)) throw invalid("INVALID_CANVAS_LAYOUT");
    const versionFilter =
      input.expectedVersion === 0 ? { $in: [0, null] } : input.expectedVersion;
    const doc = await this.workspaces
      .findOneAndUpdate(
        {
          _id: input.workspaceId,
          "members.userId": input.actorId,
          pendingAiNode: null,
          canvasVersion: versionFilter,
        },
        { $set: { canvasLayout: input.layout }, $inc: { canvasVersion: 1 } },
        { new: true },
      )
      .lean();
    if (!doc) throw conflict();
    return { layout: doc.canvasLayout || "", version: doc.canvasVersion || 0 };
  }
  private noteReply(doc: Entity) {
    return {
      id: doc._id.toString(),
      workspaceId: doc.workspaceId,
      authorId: doc.authorId as string,
      title: doc.title as string,
      content: doc.content as string,
      x: doc.x as number,
      y: doc.y as number,
      version: doc.version,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }
  private taskReply(doc: Entity) {
    return {
      id: doc._id.toString(),
      workspaceId: doc.workspaceId,
      sourceNoteId: (doc.sourceNoteId as string) ?? "",
      title: doc.title as string,
      description: doc.description as string,
      assigneeId: (doc.assigneeId as string) ?? "",
      dueDate: doc.dueDate ? (doc.dueDate as Date).toISOString() : "",
      status: doc.status as string,
      version: doc.version,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }
  async listNotes(input: { actorId: string; workspaceId: string }) {
    const ws = await this.member(input.workspaceId, input.actorId);
    await this.finishNode(input.workspaceId, ws.pendingAiNode);
    const notes = await this.notes
      .find({ workspaceId: input.workspaceId })
      .sort({ updatedAt: -1 })
      .limit(500)
      .lean();
    return { notes: notes.map((note) => this.noteReply(note)) };
  }
  async createNote(input: {
    actorId: string;
    workspaceId: string;
    title: string;
    content: string;
    x: number;
    y: number;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (
      !this.validText(input.title, 200, true) ||
      !this.validText(input.content ?? "", 10000) ||
      !this.validPosition(input.x) ||
      !this.validPosition(input.y)
    )
      throw invalid("INVALID_NOTE");
    const note = await this.notes.create({
      workspaceId: input.workspaceId,
      authorId: input.actorId,
      title: input.title.trim(),
      content: input.content.trim(),
      x: input.x,
      y: input.y,
    });
    return this.noteReply(note);
  }
  async updateNote(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
    title: string;
    content: string;
    x: number;
    y: number;
    expectedVersion: number;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (
      !this.validIds(input.noteId) ||
      !Number.isInteger(input.expectedVersion) ||
      input.expectedVersion < 1 ||
      !this.validText(input.title, 200, true) ||
      !this.validText(input.content ?? "", 10000) ||
      !this.validPosition(input.x) ||
      !this.validPosition(input.y)
    )
      throw invalid("INVALID_NOTE");
    const note = await this.notes
      .findOneAndUpdate(
        {
          _id: input.noteId,
          workspaceId: input.workspaceId,
          version: input.expectedVersion,
        },
        {
          $set: {
            title: input.title.trim(),
            content: input.content.trim(),
            x: input.x,
            y: input.y,
          },
          $inc: { version: 1 },
        },
        { new: true },
      )
      .lean();
    if (!note) {
      const exists = await this.notes.exists({
        _id: input.noteId,
        workspaceId: input.workspaceId,
      });
      if (exists) throw conflict();
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "NOTE_NOT_FOUND",
      });
    }
    return this.noteReply(note);
  }
  async deleteNote(input: {
    actorId: string;
    workspaceId: string;
    entityId: string;
    expectedVersion: number;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (
      !this.validIds(input.entityId) ||
      !Number.isInteger(input.expectedVersion) ||
      input.expectedVersion < 1
    )
      throw invalid("INVALID_NOTE");
    const deleted = await this.notes
      .findOneAndDelete({
        _id: input.entityId,
        workspaceId: input.workspaceId,
        version: input.expectedVersion,
      })
      .lean();
    if (!deleted) {
      const exists = await this.notes.exists({
        _id: input.entityId,
        workspaceId: input.workspaceId,
      });
      if (exists) throw conflict();
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "NOTE_NOT_FOUND",
      });
    }
    await this.attachments.deleteMany({
      workspaceId: input.workspaceId,
      noteId: input.entityId,
    });
    return { message: "NOTE_DELETED" };
  }
  async listTasks(input: { actorId: string; workspaceId: string }) {
    await this.member(input.workspaceId, input.actorId);
    const tasks = await this.tasks
      .find({ workspaceId: input.workspaceId })
      .sort({ dueDate: 1, updatedAt: -1 })
      .limit(500)
      .lean();
    return { tasks: tasks.map((task) => this.taskReply(task)) };
  }
  private validTask(input: {
    title: string;
    description: string;
    assigneeId: string;
    dueDate: string;
    status?: string;
  }) {
    const dueDate = this.dueDate(input.dueDate);
    if (
      !this.validText(input.title, 200, true) ||
      !this.validText(input.description ?? "", 10000) ||
      dueDate === undefined ||
      (input.status !== undefined &&
        !["todo", "in_progress", "done"].includes(input.status))
    )
      throw invalid("INVALID_TASK");
    return dueDate;
  }
  async createTask(input: {
    actorId: string;
    workspaceId: string;
    title: string;
    description: string;
    assigneeId: string;
    dueDate: string;
  }) {
    const workspace = await this.member(input.workspaceId, input.actorId);
    const dueDate = this.validTask(input);
    await this.assignee(workspace, input.assigneeId);
    const task = await this.tasks.create({
      workspaceId: input.workspaceId,
      title: input.title.trim(),
      description: input.description.trim(),
      assigneeId: input.assigneeId,
      dueDate,
      status: "todo",
    });
    return this.taskReply(task);
  }
  async updateTask(input: {
    actorId: string;
    workspaceId: string;
    taskId: string;
    title: string;
    description: string;
    assigneeId: string;
    dueDate: string;
    status: string;
    expectedVersion: number;
  }) {
    const workspace = await this.member(input.workspaceId, input.actorId);
    if (
      !this.validIds(input.taskId) ||
      !Number.isInteger(input.expectedVersion) ||
      input.expectedVersion < 1
    )
      throw invalid("INVALID_TASK");
    const dueDate = this.validTask(input);
    await this.assignee(workspace, input.assigneeId);
    if (input.status === "done" && workspace.canvasLayout) {
      const nodes = (
        JSON.parse(workspace.canvasLayout) as {
          nodeMeta: Record<string, WorkNode>;
        }
      ).nodeMeta;
      const related = await this.tasks
        .find({ workspaceId: input.workspaceId })
        .select("sourceNoteId status")
        .lean();
      const source = related.find(
        (t) => String(t._id) === input.taskId,
      )?.sourceNoteId;
      if (
        typeof source === "string" &&
        source &&
        !readyToClose(
          nodes,
          source,
          related.map((t) => ({
            sourceNoteId: t.sourceNoteId,
            status: t.status,
          })),
        )
      )
        throw invalid("WORK_INCOMPLETE");
    }
    const task = await this.tasks
      .findOneAndUpdate(
        {
          _id: input.taskId,
          workspaceId: input.workspaceId,
          version: input.expectedVersion,
        },
        {
          $set: {
            title: input.title.trim(),
            description: input.description.trim(),
            assigneeId: input.assigneeId,
            dueDate,
            status: input.status,
          },
          $inc: { version: 1 },
        },
        { new: true },
      )
      .lean();
    if (!task) {
      const exists = await this.tasks.exists({
        _id: input.taskId,
        workspaceId: input.workspaceId,
      });
      if (exists) throw conflict();
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "TASK_NOT_FOUND",
      });
    }
    return this.taskReply(task);
  }
  async deleteTask(input: {
    actorId: string;
    workspaceId: string;
    entityId: string;
    expectedVersion: number;
  }) {
    await this.member(input.workspaceId, input.actorId);
    if (
      !this.validIds(input.entityId) ||
      !Number.isInteger(input.expectedVersion) ||
      input.expectedVersion < 1
    )
      throw invalid("INVALID_TASK");
    const deleted = await this.tasks
      .findOneAndDelete({
        _id: input.entityId,
        workspaceId: input.workspaceId,
        version: input.expectedVersion,
      })
      .lean();
    if (!deleted) {
      const exists = await this.tasks.exists({
        _id: input.entityId,
        workspaceId: input.workspaceId,
      });
      if (exists) throw conflict();
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "TASK_NOT_FOUND",
      });
    }
    return { message: "TASK_DELETED" };
  }
  async convertNoteToTask(input: {
    actorId: string;
    workspaceId: string;
    noteId: string;
    title: string;
    description: string;
    assigneeId: string;
    dueDate: string;
  }) {
    const workspace = await this.member(input.workspaceId, input.actorId);
    if (!this.validIds(input.noteId)) throw invalid("INVALID_NOTE");
    const dueDate = this.validTask(input);
    await this.assignee(workspace, input.assigneeId);
    const note = await this.notes
      .findOne({ _id: input.noteId, workspaceId: input.workspaceId })
      .lean();
    if (!note)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "NOTE_NOT_FOUND",
      });
    const task = await this.tasks.create({
      workspaceId: input.workspaceId,
      sourceNoteId: input.noteId,
      title: input.title.trim(),
      description: input.description.trim(),
      assigneeId: input.assigneeId,
      dueDate,
      status: "todo",
    });
    return this.taskReply(task);
  }
  async listMembers(input: { actorId: string; workspaceId: string }) {
    if (!isValidObjectId(input.actorId) || !isValidObjectId(input.workspaceId))
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    const doc = await this.workspaces
      .findOne({ _id: input.workspaceId, "members.userId": input.actorId })
      .select("members pending")
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    return {
      pendingEmails: doc.members.some(
        (m) => m.role === "owner" && m.userId === input.actorId,
      )
        ? (doc.pending ?? [])
            .filter((p) => p.expires > new Date())
            .map((p) => p.email)
        : [],
      members: doc.members.map((member) => ({
        userId: member.userId,
        role: member.role,
      })),
    };
  }
  async inbox({ actorId, email }: { actorId: string; email: string }) {
    if (!isValidObjectId(actorId) || !email) throw invalid("INVALID_ACCOUNT");
    const now = new Date();
    const docs = await this.workspaces
      .find({
        $or: [{ "members.userId": actorId }, { "pending.email": email }],
      })
      .sort({ updatedAt: -1 })
      .limit(200)
      .select("name members pending receipts")
      .lean();
    const memberDocs = docs.filter((d) =>
      d.members.some((m) => m.userId === actorId),
    );
    const items = docs.flatMap((d) =>
      (d.pending ?? [])
        .filter(
          (p) =>
            p.email === email &&
            p.expires > now &&
            !d.members.some((m) => m.userId === actorId),
        )
        .map((p) => ({
          id: p.id,
          workspaceId: String(d._id),
          at: p.created.toISOString(),
          title: d.name,
          kind: "invite",
          read: !!p.read,
        })),
    );
    const byId = new Map(memberDocs.map((d) => [String(d._id), d]));
    const tasks = await this.tasks
      .find({ workspaceId: { $in: [...byId.keys()] }, assigneeId: actorId })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    for (const t of tasks) {
      const d = byId.get(t.workspaceId);
      if (!d) continue;
      const id = String(t._id) + "-" + t.version;
      items.push({
        id,
        workspaceId: t.workspaceId,
        title: d.name + " · " + String(t.title),
        kind: t.version === 1 ? "assignment" : "update",
        at: t.updatedAt.toISOString(),
        read: !!d.receipts?.some((r) => r.userId === actorId && r.id === id),
      });
    }
    return {
      items: items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100),
    };
  }
  async manageTeam({
    actorId,
    email,
    workspaceId,
    action,
    target,
  }: {
    actorId: string;
    email: string;
    workspaceId: string;
    action: string;
    target: string;
  }) {
    if (
      !this.validIds(actorId, workspaceId) ||
      !email ||
      !target ||
      target.length > 254
    )
      throw invalid("INVALID_TEAM_REQUEST");
    const owner = {
      _id: workspaceId,
      members: { $elemMatch: { userId: actorId, role: "owner" } },
    };
    const now = new Date();
    const invitation = { id: target, email, expires: { $gt: now } };
    const recipient = { _id: workspaceId, pending: { $elemMatch: invitation } };
    let ok = false;
    if (action === "invite") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) || target === email)
        throw invalid("INVALID_EMAIL");
      const entry = {
        id: randomBytes(16).toString("hex"),
        email: target,
        created: now,
        expires: new Date(+now + 172800000),
        read: false,
      };
      await this.workspaces.updateOne(owner, {
        $pull: { pending: { expires: { $lte: now } } },
      });
      ok = !!(
        await this.workspaces.updateOne(
          {
            ...owner,
            "pending.19": { $exists: false },
            "members.9": { $exists: false },
            "pending.email": { $ne: target },
          },
          { $push: { pending: entry } },
        )
      ).modifiedCount;
    } else if (action === "revoke") {
      ok = !!(
        await this.workspaces.updateOne(
          { ...owner, "pending.email": target },
          { $pull: { pending: { email: target } } },
        )
      ).modifiedCount;
    } else if (
      action === "remove" &&
      isValidObjectId(target) &&
      target !== actorId
    ) {
      ok = !!(
        await this.workspaces.updateOne(
          { ...owner, "members.userId": target },
          {
            $pull: {
              members: { userId: target, role: "member" },
              receipts: { userId: target },
            },
          },
        )
      ).matchedCount;
    } else if (action === "accept") {
      ok = !!(
        await this.workspaces.updateOne(
          {
            ...recipient,
            "members.userId": { $ne: actorId },
            "members.9": { $exists: false },
          },
          {
            $pull: { pending: { id: target, email } },
            $push: { members: { userId: actorId, role: "member" } },
          },
        )
      ).modifiedCount;
    } else if (action === "decline") {
      ok = !!(
        await this.workspaces.updateOne(recipient, {
          $pull: { pending: { id: target, email } },
        })
      ).modifiedCount;
    } else if (action === "read" && /^[a-f0-9]{32}$/.test(target)) {
      ok = !!(
        await this.workspaces.updateOne(recipient, {
          $set: { "pending.$.read": true },
        })
      ).matchedCount;
    } else if (action === "read" && /^[a-f0-9]{24}-[0-9]+$/.test(target)) {
      const [id, version] = target.split("-");
      if (
        await this.tasks.exists({
          _id: id,
          workspaceId,
          version: Number(version),
          assigneeId: actorId,
        })
      )
        ok = !!(
          await this.workspaces.updateOne(
            { _id: workspaceId, "members.userId": actorId },
            {
              $push: {
                receipts: {
                  $each: [{ userId: actorId, id: target }],
                  $slice: -500,
                },
              },
            },
          )
        ).matchedCount;
    }
    if (!ok) throw invalid("TEAM_ACTION_UNAVAILABLE");
    return { message: "OK" };
  }
  async createInvitation(input: { actorId: string; workspaceId: string }) {
    if (!isValidObjectId(input.actorId) || !isValidObjectId(input.workspaceId))
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const doc = await this.workspaces
      .findOneAndUpdate(
        {
          _id: input.workspaceId,
          members: { $elemMatch: { userId: input.actorId, role: "owner" } },
        },
        {
          $set: {
            invitationHash: createHash("sha256").update(token).digest("hex"),
            invitationExpiresAt: expiresAt,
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
    return { token, expiresAt: expiresAt.toISOString() };
  }
  async revokeInvitation(input: { actorId: string; workspaceId: string }) {
    if (!isValidObjectId(input.actorId) || !isValidObjectId(input.workspaceId))
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    const doc = await this.workspaces
      .findOneAndUpdate(
        {
          _id: input.workspaceId,
          members: { $elemMatch: { userId: input.actorId, role: "owner" } },
        },
        { $unset: { invitationHash: 1, invitationExpiresAt: 1 } },
      )
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.NOT_FOUND,
        message: "WORKSPACE_NOT_FOUND",
      });
    return { message: "INVITATION_REVOKED" };
  }
  async acceptInvitation(input: { actorId: string; token: string }) {
    if (!isValidObjectId(input.actorId) || !/^[a-f0-9]{64}$/.test(input.token))
      throw new RpcException({
        code: status.INVALID_ARGUMENT,
        message: "INVITATION_INVALID_OR_EXPIRED",
      });
    const doc = await this.workspaces
      .findOneAndUpdate(
        {
          invitationHash: createHash("sha256")
            .update(input.token)
            .digest("hex"),
          invitationExpiresAt: { $gt: new Date() },
          "members.userId": { $ne: input.actorId },
          "members.9": { $exists: false },
        },
        {
          $push: { members: { userId: input.actorId, role: "member" } },
          $unset: { invitationHash: 1, invitationExpiresAt: 1 },
        },
        { new: true },
      )
      .lean();
    if (!doc)
      throw new RpcException({
        code: status.INVALID_ARGUMENT,
        message: "INVITATION_INVALID_OR_EXPIRED",
      });
    return {
      id: doc._id.toString(),
      name: doc.name,
      goal: doc.goal,
      description: doc.description,
      role: "member",
    };
  }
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
      .find(
        { "members.userId": input.actorId },
        { name: 1, goal: 1, description: 1, "members.$": 1 },
      )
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
