import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { RpcException } from "@nestjs/microservices";
import { Metadata, status } from "@grpc/grpc-js";
import { createHash, timingSafeEqual } from "node:crypto";
import { required } from "./config";

export function internalSecret(): string {
  const secret = required("INTERNAL_GRPC_SECRET");
  if (secret.length < 32)
    throw new Error("INTERNAL_GRPC_SECRET must be at least 32 characters");
  return secret;
}
export function authenticatedClient<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, property, receiver) {
      const method: unknown = Reflect.get(target, property, receiver);
      if (typeof method !== "function") return method;
      return (request: unknown) => {
        const metadata = new Metadata();
        metadata.set("x-internal-key", internalSecret());
        return Reflect.apply(method, target, [request, metadata]);
      };
    },
  });
}
@Injectable()
export class GrpcAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const metadata = context.switchToRpc().getContext<Metadata>();
    const value = metadata?.get("x-internal-key");
    const supplied =
      value?.length === 1 && typeof value[0] === "string" ? value[0] : "";
    const hash = (s: string) => createHash("sha256").update(s).digest();
    if (!supplied || !timingSafeEqual(hash(supplied), hash(internalSecret())))
      throw new RpcException({
        code: status.UNAUTHENTICATED,
        message: "UNAUTHENTICATED_SERVICE",
      });
    return true;
  }
}
