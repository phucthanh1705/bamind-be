import { Schema } from "mongoose";

export const UserSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    googleSub: { type: String, unique: true, sparse: true },
    passwordHash: {
      type: String,
      required: function (this: { googleSub?: string }) {
        return !this.googleSub;
      },
      select: false,
    },
    emailVerifiedAt: { type: Date, default: null },
    verificationTokenHash: { type: String, select: false },
    verificationExpiresAt: { type: Date, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    tokenVersion: { type: Number, default: 0 },
    refreshTokenHash: { type: String, select: false, index: true },
    refreshExpiresAt: { type: Date, select: false },
    systemRoles: { type: [String], default: [] },
  },
  { timestamps: true, versionKey: false },
);
