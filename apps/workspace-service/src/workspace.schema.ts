import { Schema } from "mongoose";

export const WorkspaceSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    goal: { type: String, required: true, maxlength: 2000 },
    description: { type: String, default: "", maxlength: 4000 },
    pendingAiNode: String,
    aiReceipts: [{ _id: false, id: String, until: Number }],
    canvasLayout: { type: String, default: "" },
    canvasVersion: { type: Number, default: 0 },
    pending: [
      {
        _id: false,
        id: String,
        email: String,
        expires: Date,
        created: Date,
        read: Boolean,
      },
    ],
    receipts: [{ _id: false, userId: String, id: String }],
    invitationHash: { type: String, select: false },
    invitationExpiresAt: { type: Date, select: false },
    members: [
      {
        _id: false,
        userId: { type: String, required: true },
        role: { type: String, enum: ["owner", "member"], required: true },
      },
    ],
  },
  { timestamps: true, versionKey: false },
);
WorkspaceSchema.index({ "members.userId": 1, updatedAt: -1 });
WorkspaceSchema.index({ "pending.email": 1 });
WorkspaceSchema.index({ invitationHash: 1 }, { unique: true, sparse: true });

export const NoteSchema = new Schema(
  {
    workspaceId: { type: String, required: true, index: true },
    authorId: { type: String, required: true },
    title: { type: String, required: true, maxlength: 200 },
    content: { type: String, default: "", maxlength: 10000 },
    provenance: { type: String, enum: ["user", "confirmed"], default: "user" },
    aiParentId: String,
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    version: { type: Number, required: true, default: 1 },
  },
  { timestamps: true, versionKey: false },
);
NoteSchema.index({ workspaceId: 1, updatedAt: -1 });

export const TaskSchema = new Schema(
  {
    workspaceId: { type: String, required: true, index: true },
    sourceNoteId: { type: String, default: "", index: true },
    title: { type: String, required: true, maxlength: 200 },
    description: { type: String, default: "", maxlength: 10000 },
    assigneeId: { type: String, default: "", index: true },
    dueDate: { type: Date, default: null, index: true },
    status: {
      type: String,
      enum: ["todo", "in_progress", "done"],
      default: "todo",
      index: true,
    },
    version: { type: Number, required: true, default: 1 },
  },
  { timestamps: true, versionKey: false },
);
TaskSchema.index({ workspaceId: 1, status: 1, dueDate: 1 });

export const AttachmentSchema = new Schema(
  {
    workspaceId: { type: String, required: true },
    noteId: { type: String, required: true },
    name: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true },
    slot: { type: Number, required: true, min: 0, max: 2 },
    data: { type: Buffer, required: true },
  },
  { timestamps: true, versionKey: false },
);
AttachmentSchema.index({ workspaceId: 1, noteId: 1, createdAt: 1 });
AttachmentSchema.index(
  { workspaceId: 1, noteId: 1, slot: 1 },
  { unique: true },
);
