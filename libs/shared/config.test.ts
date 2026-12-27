import { describe, expect, test } from "bun:test";
import { mongoUri } from "./config";

describe("mongo configuration", () => {
  test("constructs SRV URI with encoded credentials and selected database", () => {
    const keys = [
      "MONGODB_HOST",
      "MONGODB_SRV",
      "MONGODB_PORT",
      "MONGODB_USERNAME",
      "MONGODB_PASSWORD",
      "MONGODB_AUTH_SOURCE",
      "MONGODB_APP_NAME",
      "AUTH_DB_NAME",
    ];
    const original = Object.fromEntries(
      keys.map((key) => [key, process.env[key]]),
    );
    try {
      Object.assign(process.env, {
        MONGODB_HOST: "cluster.example.net",
        MONGODB_SRV: "true",
        MONGODB_PORT: "",
        MONGODB_USERNAME: "user",
        MONGODB_PASSWORD: "p@ss",
        MONGODB_AUTH_SOURCE: "admin",
        MONGODB_APP_NAME: "bamind dev",
        AUTH_DB_NAME: "auth_services",
      });
      expect(mongoUri("AUTH_DB_NAME")).toBe(
        "mongodb+srv://user:p%40ss@cluster.example.net/auth_services?authSource=admin&appName=bamind+dev",
      );
      process.env.MONGODB_PORT = "27017";
      expect(() => mongoUri("AUTH_DB_NAME")).toThrow();
    } finally {
      for (const key of keys) {
        if (original[key] === undefined) delete process.env[key];
        else process.env[key] = original[key];
      }
    }
  });
});
