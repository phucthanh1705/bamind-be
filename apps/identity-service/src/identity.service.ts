import { OAuth2Client } from "google-auth-library";
import { Injectable, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { JwtService } from "@nestjs/jwt";
import { RpcException } from "@nestjs/microservices";
import { status } from "@grpc/grpc-js";
import { Model } from "mongoose";
import { isValidObjectId } from "mongoose";
import { EmailSender } from "./email-sender";
import { hashPassword, newToken, tokenHash, verifyPassword } from "./crypto";
import { required } from "../../../libs/shared/config";

type User = {
  _id: { toString(): string };
  name: string;
  email: string;
  passwordHash?: string;
  googleSub?: string;
  emailVerifiedAt: Date | null;
  systemRoles: string[];
  tokenVersion: number;
};
const fail = (code: number, message: string): never => {
  throw new RpcException({ code, message });
};

@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly google = new OAuth2Client();
  private mail!: EmailSender;
  constructor(
    @InjectModel("User") private readonly users: Model<User>,
    private readonly jwt: JwtService,
  ) {}
  onModuleInit() {
    const secret = required("JWT_ACCESS_SECRET");
    if (secret.length < 32)
      throw new Error("JWT_ACCESS_SECRET must be at least 32 characters");

    required("APP_WEB_URL");
    if (process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim())
      this.mail = new EmailSender(process.env.RESEND_API_KEY);
  }
  async register(input: { name: string; email: string; password: string }) {
    const email = input.email.trim().toLowerCase();
    const token = newToken();
    const passwordHash = await hashPassword(input.password);
    try {
      await this.users.create({
        name: input.name.trim(),
        email,
        passwordHash,
        verificationTokenHash: tokenHash(token),
        verificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        return fail(status.ALREADY_EXISTS, "EMAIL_ALREADY_REGISTERED");
      throw error;
    }
    try {
      const url = new URL("/verify-email", required("APP_WEB_URL"));
      url.searchParams.set("token", token);
      await this.mail.sendMail({
        from: required("EMAIL_FROM").trim(),
        to: email,
        subject: "Verify your Bamind email",
        text: `Verify your email: ${url.toString()}\nThis link expires in 24 hours.`,
      });
    } catch {
      await this.users.deleteOne({
        email,
        verificationTokenHash: tokenHash(token),
        emailVerifiedAt: null,
      });
      return fail(status.UNAVAILABLE, "EMAIL_DELIVERY_FAILED");
    }
    return { message: "VERIFICATION_EMAIL_SENT" };
  }
  async verifyEmail(input: { token: string }) {
    const result = await this.users.updateOne(
      {
        verificationTokenHash: tokenHash(input.token),
        verificationExpiresAt: { $gt: new Date() },
        emailVerifiedAt: null,
      },
      {
        $set: { emailVerifiedAt: new Date() },
        $unset: { verificationTokenHash: 1, verificationExpiresAt: 1 },
      },
    );
    if (!result.modifiedCount)
      return fail(
        status.INVALID_ARGUMENT,
        "VERIFICATION_TOKEN_INVALID_OR_EXPIRED",
      );
    return { message: "EMAIL_VERIFIED" };
  }
  async resendVerification(input: { email: string }) {
    const email = input.email.trim().toLowerCase();
    const token = newToken();
    const result = await this.users.updateOne(
      { email, emailVerifiedAt: null },
      {
        $set: {
          verificationTokenHash: tokenHash(token),
          verificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      },
    );
    if (result.modifiedCount) {
      const url = new URL("/verify-email", required("APP_WEB_URL"));
      url.searchParams.set("token", token);
      try {
        await this.mail.sendMail({
          from: required("EMAIL_FROM").trim(),
          to: email,
          subject: "Verify your Bamind email",
          text: `Verify your email: ${url.toString()}\nThis link expires in 24 hours.`,
        });
      } catch {
        return fail(status.UNAVAILABLE, "EMAIL_DELIVERY_FAILED");
      }
    }
    return { message: "IF_ELIGIBLE_EMAIL_SENT" };
  }
  async forgotPassword(input: { email: string }) {
    const email = input.email.trim().toLowerCase();
    const token = newToken();
    const result = await this.users.updateOne(
      { email, googleSub: { $exists: false }, emailVerifiedAt: { $ne: null } },
      {
        $set: {
          passwordResetTokenHash: tokenHash(token),
          passwordResetExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      },
    );
    if (result.modifiedCount) {
      const url = new URL("/reset-password", required("APP_WEB_URL"));
      url.searchParams.set("token", token);
      try {
        await this.mail.sendMail({
          from: required("EMAIL_FROM").trim(),
          to: email,
          subject: "Reset your Bamind password",
          text: `Reset your password: ${url.toString()}\nThis link expires in 30 minutes.`,
        });
      } catch {
        return fail(status.UNAVAILABLE, "EMAIL_DELIVERY_FAILED");
      }
    }
    return { message: "IF_ELIGIBLE_EMAIL_SENT" };
  }
  async resetPassword(input: { token: string; password: string }) {
    const passwordHash = await hashPassword(input.password);
    const result = await this.users.updateOne(
      {
        googleSub: { $exists: false },
        passwordResetTokenHash: tokenHash(input.token),
        passwordResetExpiresAt: { $gt: new Date() },
      },
      {
        $set: { passwordHash },
        $inc: { tokenVersion: 1 },
        $unset: {
          passwordResetTokenHash: 1,
          passwordResetExpiresAt: 1,
          refreshTokenHash: 1,
          refreshExpiresAt: 1,
        },
      },
    );
    if (!result.modifiedCount)
      return fail(status.INVALID_ARGUMENT, "RESET_TOKEN_INVALID_OR_EXPIRED");
    return { message: "PASSWORD_RESET" };
  }
  async login(input: { email: string; password: string }) {
    const user = await this.users
      .findOne({ email: input.email.trim().toLowerCase() })
      .select("+passwordHash")
      .lean();
    if (
      !user?.passwordHash ||
      user.googleSub ||
      !(await verifyPassword(input.password, user.passwordHash))
    )
      return fail(status.UNAUTHENTICATED, "INVALID_CREDENTIALS");
    if (!user.emailVerifiedAt)
      return fail(status.PERMISSION_DENIED, "EMAIL_NOT_VERIFIED");
    return this.issueSession(user);
  }

  async googleLogin(input: { token: string }) {
    const audience = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!audience) return fail(status.UNAVAILABLE, "SERVICE_UNAVAILABLE");
    let payload;
    try {
      const ticket = await this.google.verifyIdToken({
        idToken: input.token,
        audience,
      });
      payload = ticket.getPayload();
    } catch {
      return fail(status.UNAUTHENTICATED, "GOOGLE_LOGIN_FAILED");
    }
    if (!payload?.sub || !payload.email || payload.email_verified !== true)
      return fail(status.UNAUTHENTICATED, "GOOGLE_LOGIN_FAILED");
    const googleSub = payload.sub;
    const email = payload.email.trim().toLowerCase();
    const existing = await this.users.findOne({ googleSub }).lean();
    if (existing) return this.issueSession(existing);
    try {
      const user = await this.users.create({
        googleSub,
        email,
        name: payload.name?.trim().slice(0, 100) || email,
        emailVerifiedAt: new Date(),
      });
      return this.issueSession(user);
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const concurrent = await this.users.findOne({ googleSub }).lean();
      if (concurrent) return this.issueSession(concurrent);
      return fail(status.ALREADY_EXISTS, "GOOGLE_EMAIL_IN_USE");
    }
  }
  private async issueSession(user: User) {
    const expiresIn = 900;
    const accessToken = await this.jwt.signAsync(
      {
        sub: user._id.toString(),
        roles: user.systemRoles,
        tokenVersion: user.tokenVersion,
      },
      { secret: required("JWT_ACCESS_SECRET"), expiresIn },
    );
    const refreshToken = newToken();
    const saved = await this.users.updateOne(
      { _id: user._id, tokenVersion: user.tokenVersion },
      {
        $set: {
          refreshTokenHash: tokenHash(refreshToken),
          refreshExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      },
    );
    if (!saved.matchedCount)
      return fail(status.UNAUTHENTICATED, "INVALID_CREDENTIALS");
    return { accessToken, tokenType: "Bearer", expiresIn, refreshToken };
  }
  async refresh(input: { token: string }) {
    if (!/^[a-f0-9]{64}$/.test(input.token))
      return fail(status.UNAUTHENTICATED, "INVALID_REFRESH_TOKEN");
    const refreshToken = newToken();
    const user = await this.users
      .findOneAndUpdate(
        {
          refreshTokenHash: tokenHash(input.token),
          refreshExpiresAt: { $gt: new Date() },
          emailVerifiedAt: { $ne: null },
        },
        {
          $set: {
            refreshTokenHash: tokenHash(refreshToken),
            refreshExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
        },
        { new: true },
      )
      .lean();
    if (!user) return fail(status.UNAUTHENTICATED, "INVALID_REFRESH_TOKEN");
    const expiresIn = 900;
    const accessToken = await this.jwt.signAsync(
      {
        sub: user._id.toString(),
        roles: user.systemRoles,
        tokenVersion: user.tokenVersion,
      },
      { secret: required("JWT_ACCESS_SECRET"), expiresIn },
    );
    return { accessToken, tokenType: "Bearer", expiresIn, refreshToken };
  }
  async sendInvitation({ email }: { email: string }) {
    const url = new URL("/workspaces", required("APP_WEB_URL"));
    try {
      await this.mail.sendMail({
        from: required("EMAIL_FROM").trim(),
        to: email,
        subject: "Bamind workspace invitation",
        text:
          "Sign in with this email and open Notifications to review your invitation within 48 hours. " +
          url.toString(),
      });
    } catch {
      return fail(status.UNAVAILABLE, "EMAIL_DELIVERY_FAILED");
    }
    return { message: "SENT" };
  }
  async validateAccess(input: { accessToken: string }) {
    let claims: { sub?: string; tokenVersion?: number };
    try {
      claims = await this.jwt.verifyAsync(input.accessToken, {
        secret: required("JWT_ACCESS_SECRET"),
        algorithms: ["HS256"],
      });
    } catch {
      return fail(status.UNAUTHENTICATED, "INVALID_ACCESS_TOKEN");
    }
    if (
      !claims.sub ||
      !isValidObjectId(claims.sub) ||
      !Number.isInteger(claims.tokenVersion)
    )
      return fail(status.UNAUTHENTICATED, "INVALID_ACCESS_TOKEN");
    const user = await this.users
      .findOne({
        _id: claims.sub,
        emailVerifiedAt: { $ne: null },
        tokenVersion: claims.tokenVersion,
      })
      .lean();
    if (!user) return fail(status.UNAUTHENTICATED, "INVALID_ACCESS_TOKEN");
    return {
      userId: user._id.toString(),
      roles: user.systemRoles,
      email: user.email,
    };
  }
  async logout(input: { accessToken: string }) {
    const principal = await this.validateAccess(input);
    await this.users.updateOne(
      { _id: principal.userId },
      {
        $inc: { tokenVersion: 1 },
        $unset: { refreshTokenHash: 1, refreshExpiresAt: 1 },
      },
    );
    return { message: "LOGGED_OUT" };
  }
}
