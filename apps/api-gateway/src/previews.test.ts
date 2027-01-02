import { test, expect } from "bun:test";
import { type AddressInfo } from "node:net";
import { createServer as httpServer } from "node:http";
import { once } from "node:events";
import { JwtService } from "@nestjs/jwt";
import { WebSocket } from "ws";
import { attachPreviews, workspaceTracker } from "./previews";

test("different signed users behind one IP have independent budgets", () => {
  const old = process.env.JWT_ACCESS_SECRET;
  try {
    const secret = "x".repeat(32);
    process.env.JWT_ACCESS_SECRET = secret;
    const track = (token: string) =>
      workspaceTracker({
        ip: "127.0.0.1",
        headers: { authorization: "Bearer " + token },
      });
    const sign = (sub: string) => new JwtService().sign({ sub }, { secret });
    expect(track(sign("a".repeat(24)))).not.toBe(track(sign("b".repeat(24))));
    expect(track("invalid")).toBe("ip:127.0.0.1");
  } finally {
    if (old === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = old;
  }
});
test("relays only validated coordinates to authorized peers", async () => {
  const old = process.env.APP_WEB_URL;
  const origin = "http://localhost:3000";
  process.env.APP_WEB_URL = origin;
  const server = httpServer();
  const room = "a".repeat(24);
  const sockets = attachPreviews(server, async (auth, id) => {
    if (auth !== "Bearer valid" || id !== room) throw new Error();
    return "actor";
  });
  const clients: WebSocket[] = [];
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    async function join(workspaceId: string) {
      const ws = new WebSocket(
        "ws://127.0.0.1:" +
          (server.address() as AddressInfo).port +
          "/canvas-preview",
        { headers: { Origin: origin } },
      );
      clients.push(ws);
      await once(ws, "open");
      const result = once(ws, workspaceId === room ? "message" : "close");
      ws.send(JSON.stringify({ workspaceId, token: "valid" }));
      const [frame] = await result;
      if (workspaceId === room)
        expect(JSON.parse(frame.toString())).toEqual({ ready: true });
      else expect(frame).toBe(1008);
      return ws;
    }
    await join("b".repeat(24));
    const sender = await join(room);
    const peer = await join(room);
    const received = once(peer, "message");
    const point = { id: "c".repeat(24), x: 1, y: 2 };
    sender.send(JSON.stringify({ ...point, content: "ignored" }));
    expect(JSON.parse((await received)[0].toString())).toEqual({
      ...point,
      workspaceId: room,
    });
  } finally {
    for (const ws of clients) ws.terminate();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    server.close();
    if (old === undefined) delete process.env.APP_WEB_URL;
    else process.env.APP_WEB_URL = old;
  }
});
