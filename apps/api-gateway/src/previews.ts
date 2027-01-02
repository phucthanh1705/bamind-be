import { JwtService } from "@nestjs/jwt";
import type { Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";

const jwt = new JwtService();
export function workspaceTracker(req: {
  headers?: { authorization?: string };
  ip?: string;
}) {
  const token = /^Bearer (\S+)$/.exec(req.headers?.authorization ?? "")?.[1];
  const secret = process.env.JWT_ACCESS_SECRET;
  if (token && secret && secret.length >= 32) {
    try {
      const { sub } = jwt.verify(token, { secret, algorithms: ["HS256"] });
      if (typeof sub === "string" && /^[a-f\d]{24}$/i.test(sub))
        return "user:" + sub;
    } catch {
      /* Invalid requests share the IP budget. */
    }
  }
  return "ip:" + req.ip;
}

export function attachPreviews(
  server: Server,
  authorize: (authorization: string, workspace: string) => Promise<string>,
) {
  const sockets = new WebSocketServer({
    server,
    path: "/canvas-preview",
    maxPayload: 4096,
    verifyClient: ({ origin }: { origin: string }) =>
      !!origin && origin === process.env.APP_WEB_URL,
  });
  const rooms = new Map<string, Set<WebSocket>>();
  const counts = new Map<string, number>();
  sockets.on("connection", (socket) => {
    socket.on("error", () => socket.terminate());
    const deadline = setTimeout(() => socket.terminate(), 10000);
    socket.once("close", () => clearTimeout(deadline));
    socket.once("message", async (data) => {
      try {
        const { token, workspaceId } = JSON.parse(data.toString());
        if (
          typeof token !== "string" ||
          typeof workspaceId !== "string" ||
          !/^[a-f\d]{24}$/i.test(workspaceId)
        )
          return socket.close(1008);
        const auth = "Bearer " + token;
        const actor = await authorize(auth, workspaceId);
        if (socket.readyState !== WebSocket.OPEN) return;
        clearTimeout(deadline);
        const count = counts.get(actor) ?? 0;
        if (count >= 6) return socket.close(1008);
        counts.set(actor, count + 1);
        const room = rooms.get(workspaceId) ?? new Set<WebSocket>();
        room.add(socket);
        rooms.set(workspaceId, room);
        let last = 0;
        const check = setInterval(() => {
          void authorize(auth, workspaceId).catch(() => socket.terminate());
        }, 30000);
        socket.once("close", () => {
          clearInterval(check);
          room.delete(socket);
          if (!room.size) rooms.delete(workspaceId);
          const remaining = (counts.get(actor) ?? 1) - 1;
          if (remaining) counts.set(actor, remaining);
          else counts.delete(actor);
        });
        socket.on("message", (frame) => {
          if (Date.now() - last < 50) return;
          last = Date.now();
          try {
            const { id, x, y } = JSON.parse(frame.toString());
            if (
              typeof id !== "string" ||
              !/^[a-f\d]{24}$/i.test(id) ||
              ![x, y].every((v) => Number.isInteger(v) && v >= 0 && v <= 100000)
            )
              return;
            const preview = JSON.stringify({ workspaceId, id, x, y });
            for (const peer of room)
              if (
                peer !== socket &&
                peer.readyState === WebSocket.OPEN &&
                peer.bufferedAmount < 8192
              )
                peer.send(preview);
          } catch {
            socket.close(1008);
          }
        });
        socket.send(JSON.stringify({ ready: true }));
      } catch {
        socket.close(1008);
      }
    });
  });
  return sockets;
}
