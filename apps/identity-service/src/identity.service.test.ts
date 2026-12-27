import { describe, expect, test } from "bun:test";
import { IdentityService } from "./identity.service";
import { hashPassword, tokenHash } from "./crypto";

describe("identity service", () => {
  test("rejects invalid or previously consumed refresh tokens", async () => {
    const users = { findOneAndUpdate: () => ({ lean: async () => null }) };
    const service = new IdentityService(users as never, {} as never);
    await expect(service.refresh({ token: "invalid" })).rejects.toThrow();
    await expect(service.refresh({ token: "a".repeat(64) })).rejects.toThrow();
  });
  test("rejects tokens when user token version is no longer current", async () => {
    const jwt = {
      verifyAsync: async () => ({
        sub: "507f1f77bcf86cd799439011",
        tokenVersion: 2,
      }),
    };
    const users = { findOne: () => ({ lean: async () => null }) };
    const service = new IdentityService(users as never, jwt as never);
    const prior = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET =
      "test-secret-that-is-at-least-32-characters";
    try {
      await expect(
        service.validateAccess({ accessToken: "old-token" }),
      ).rejects.toThrow();
    } finally {
      if (prior === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = prior;
    }
  });
  test("blocks unverified users and incorrect passwords", async () => {
    const passwordHash = await hashPassword("example-password");
    const users = {
      findOne: () => ({
        select: () => ({
          lean: async () => ({ passwordHash, emailVerifiedAt: null }),
        }),
      }),
    };
    const service = new IdentityService(users as never, {} as never);
    await expect(
      service.login({ email: "test@example.com", password: "wrong-password" }),
    ).rejects.toThrow();
    await expect(
      service.login({
        email: "test@example.com",
        password: "example-password",
      }),
    ).rejects.toThrow();
  });
  test("uses an atomic expiry-checked update for verification", async () => {
    let filter: Record<string, unknown> = {};
    const users = {
      updateOne: async (query: Record<string, unknown>) => {
        filter = query;
        return { modifiedCount: 1 };
      },
    };
    const service = new IdentityService(users as never, {} as never);
    expect(await service.verifyEmail({ token: "test-token" })).toEqual({
      message: "EMAIL_VERIFIED",
    });
    expect(filter.verificationTokenHash).toBe(tokenHash("test-token"));
    expect(filter.emailVerifiedAt).toBeNull();
    expect(filter.verificationExpiresAt).toHaveProperty("$gt");
  });
  test("rejects invalid or already used verification tokens", async () => {
    const users = { updateOne: async () => ({ modifiedCount: 0 }) };
    const service = new IdentityService(users as never, {} as never);
    await expect(service.verifyEmail({ token: "invalid" })).rejects.toThrow();
  });
  test("rejects expired or already used password reset tokens", async () => {
    const users = { updateOne: async () => ({ modifiedCount: 0 }) };
    const service = new IdentityService(users as never, {} as never);
    await expect(
      service.resetPassword({ token: "invalid", password: "new-password" }),
    ).rejects.toThrow();
  });
  test("reset password consumes the token and increments token version", async () => {
    let filter: Record<string, unknown> = {};
    let update: Record<string, unknown> = {};
    const users = {
      updateOne: async (
        query: Record<string, unknown>,
        changes: Record<string, unknown>,
      ) => {
        filter = query;
        update = changes;
        return { modifiedCount: 1 };
      },
    };
    const service = new IdentityService(users as never, {} as never);
    expect(
      await service.resetPassword({
        token: "test-token",
        password: "new-password",
      }),
    ).toEqual({ message: "PASSWORD_RESET" });
    expect(filter.passwordResetTokenHash).toBe(tokenHash("test-token"));
    expect(filter.passwordResetExpiresAt).toHaveProperty("$gt");
    expect(update.$inc).toEqual({ tokenVersion: 1 });
    expect(update.$unset).toHaveProperty("passwordResetTokenHash");
  });
});
