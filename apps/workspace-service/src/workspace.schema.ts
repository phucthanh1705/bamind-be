import { Schema } from "mongoose";

export const WorkspaceSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    goal: { type: String, required: true, maxlength: 2000 },
    description: { type: String, default: "", maxlength: 4000 },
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
