import { join } from "node:path";

export const identityAddress = () =>
  process.env.IDENTITY_GRPC_ADDRESS || "127.0.0.1:50051";
export const protoPath = () => join(process.cwd(), "proto/identity.proto");
export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
}

export function mongoUri(databaseVariable: string): string {
  const host = required("MONGODB_HOST");
  const database = required(databaseVariable);
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) throw new Error("Invalid MONGODB_HOST");
  if (!/^[a-zA-Z0-9_-]+$/.test(database))
    throw new Error(`Invalid ${databaseVariable}`);
  const srv = process.env.MONGODB_SRV === "true";
  const port = process.env.MONGODB_PORT;
  if (srv && port) throw new Error("MONGODB_PORT must be empty for SRV");
  if (port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535))
    throw new Error("Invalid MONGODB_PORT");
  const username = process.env.MONGODB_USERNAME || "";
  const password = process.env.MONGODB_PASSWORD || "";
  if (Boolean(username) !== Boolean(password))
    throw new Error("MongoDB username and password must be provided together");
  const credentials = username
    ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
    : "";
  const params = new URLSearchParams();
  if (process.env.MONGODB_AUTH_SOURCE)
    params.set("authSource", process.env.MONGODB_AUTH_SOURCE);
  if (process.env.MONGODB_APP_NAME)
    params.set("appName", process.env.MONGODB_APP_NAME);
  const query = params.toString();
  return `mongodb${srv ? "+srv" : ""}://${credentials}${host}${port ? `:${port}` : ""}/${database}${query ? `?${query}` : ""}`;
}
