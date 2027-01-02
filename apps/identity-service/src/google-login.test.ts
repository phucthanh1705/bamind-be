import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { IdentityService } from "./identity.service";
import { UserSchema } from "./user.schema";
import { Mongoose } from "mongoose";

describe("Google login", () => {
  const oldId = process.env.GOOGLE_CLIENT_ID,
    oldSecret = process.env.JWT_ACCESS_SECRET;
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "test-client";
    process.env.JWT_ACCESS_SECRET = "x".repeat(32);
  });
  afterEach(() => {
    for (const [key, value] of Object.entries({
      GOOGLE_CLIENT_ID: oldId,
      JWT_ACCESS_SECRET: oldSecret,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const profile = {
    sub: "123",
    email: "New@example.com",
    email_verified: true,
  };
  function setup(payload: typeof profile | null = profile, collision = false) {
    const records = new Map<string, Record<string, unknown>>();
    const service = new IdentityService(
      {
        findOne: ({ googleSub }: { googleSub: string }) => ({
          lean: async () => records.get(googleSub),
        }),
        create: async (row: { googleSub: string }) => {
          if (collision) throw { code: 11000 };
          const user = {
            ...row,
            _id: "a".repeat(24),
            tokenVersion: 0,
            systemRoles: [],
          };
          records.set(row.googleSub, user);
          return user;
        },
        updateOne: async () => ({ matchedCount: 1 }),
      } as never,
      { signAsync: async ({ sub }: { sub: string }) => sub } as never,
    );
    Object.assign(service, {
      google: {
        verifyIdToken: async ({
          audience,
          idToken,
        }: {
          audience: string;
          idToken: string;
        }) => {
          if (
            audience !== "test-client" ||
            idToken !== "test-token" ||
            !payload
          )
            throw new Error();
          return { getPayload: () => payload };
        },
      },
    });
    return {
      records,
      login: () => service.googleLogin({ token: "test-token" }),
    };
  }
  test("creates one passwordless profile and reuses its ID", async () => {
    const { records, login } = setup();
    const first = await login(),
      second = await login();
    expect(records.size).toBe(1);
    expect(records.get("123")?.email).toBe("new@example.com");
    expect(records.get("123")?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(records.get("123")).not.toHaveProperty("passwordHash");
    expect(second.accessToken).toBe(first.accessToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
  });
  test("rejects invalid credentials and unverified emails before creating a profile", async () => {
    for (const payload of [null, { ...profile, email_verified: false }]) {
      const { records, login } = setup(payload);
      await expect(login()).rejects.toThrow("GOOGLE_LOGIN_FAILED");
      expect(records.size).toBe(0);
    }
  });
  test("never signs into an existing account via an email collision", async () => {
    await expect(setup(profile, true).login()).rejects.toThrow(
      "GOOGLE_EMAIL_IN_USE",
    );
  });
  test("requires configured audience", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(setup().login()).rejects.toThrow("SERVICE_UNAVAILABLE");
  });
  test("requires a password for legacy users and isolates Google identities", async () => {
    const User = new Mongoose().model("GoogleProfileTest", UserSchema);
    const row = { email: "test@example.com", name: "Example" };
    await expect(new User(row).validate()).rejects.toThrow("passwordHash");
    await new User({ ...row, googleSub: "123" }).validate();
    expect(
      UserSchema.indexes().some(
        ([keys, opts]) => keys.googleSub === 1 && opts.unique && opts.sparse,
      ),
    ).toBe(true);
  });
});
