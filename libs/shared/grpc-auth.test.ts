import { describe, expect, test } from "bun:test";
import { Metadata } from "@grpc/grpc-js";
import { GrpcAuthGuard } from "./grpc-auth";

describe("internal gRPC guard", () => {
  test("accepts only the configured service credential", () => {
    const previous = process.env.INTERNAL_GRPC_SECRET;
    process.env.INTERNAL_GRPC_SECRET =
      "a-test-secret-with-more-than-32-characters";
    try {
      const guard = new GrpcAuthGuard();
      const metadata = new Metadata();
      const context = { switchToRpc: () => ({ getContext: () => metadata }) };
      expect(() => guard.canActivate(context as never)).toThrow();
      metadata.set("x-internal-key", "incorrect");
      expect(() => guard.canActivate(context as never)).toThrow();
      metadata.set("x-internal-key", process.env.INTERNAL_GRPC_SECRET);
      expect(guard.canActivate(context as never)).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.INTERNAL_GRPC_SECRET;
      else process.env.INTERNAL_GRPC_SECRET = previous;
    }
  });
});
