import { spawn } from "node:child_process";

const services = [
  ["identity", "dist/apps/identity-service/src/main.js"],
  ["workspace", "dist/apps/workspace-service/src/main.js"],
  ["gateway", "dist/apps/api-gateway/src/main.js"],
];

const children = services.map(([name, path]) => ({
  name,
  process: spawn(process.execPath, [path], { stdio: "inherit", env: process.env }),
}));
let shuttingDown = false;

function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  for (const child of children) {
    if (child.process.exitCode === null && child.process.signalCode === null) {
      child.process.kill("SIGTERM");
    }
  }
}

for (const child of children) {
  child.process.once("error", () => {
    process.stderr.write(`${child.name} could not be started.\n`);
    shutdown(1);
  });
  child.process.once("exit", (code, signal) => {
    if (!shuttingDown) {
      process.stderr.write(`${child.name} stopped (${signal ?? code}); stopping other services.\n`);
      shutdown(1);
    }
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
