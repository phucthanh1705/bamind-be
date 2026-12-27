import { describe, expect, test } from "bun:test";
import { hashPassword, newToken, tokenHash, verifyPassword } from "./crypto";

describe("identity credentials", () => {
  test("hashes passwords with unique salts and verifies them", async () => {
    const first = await hashPassword("example-password");
    expect(first).not.toBe(await hashPassword("example-password"));
    expect(await verifyPassword("example-password", first)).toBe(true);
    expect(await verifyPassword("wrong-password", first)).toBe(false);
  });
  test("generates unique tokens and stable hashes", () => {
    const token = newToken();
    expect(token).not.toBe(newToken());
    expect(tokenHash(token)).toBe(tokenHash(token));
    expect(tokenHash(token)).not.toBe(token);
  });
});
