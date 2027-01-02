import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";
import type { Media } from "./meetings";

export function cloudMedia(
  config: Record<string, string | undefined> = process.env,
): Media | undefined {
  const {
    LIVEKIT_URL: url,
    LIVEKIT_API_KEY: key,
    LIVEKIT_API_SECRET: secret,
  } = config;
  if (
    !url ||
    !/^wss:\/\/[a-z0-9-]+\.livekit\.cloud\/?$/i.test(url) ||
    !key ||
    !secret
  )
    return;
  const client = new RoomServiceClient(
    url.replace(/^wss:/, "https:"),
    key,
    secret,
    { requestTimeout: 5 },
  );
  return {
    async issue(room, id, user) {
      const token = new AccessToken(key, secret, {
        identity: id,
        ttl: 30,
        metadata: JSON.stringify({ userId: user }),
      });
      token.addGrant({
        roomJoin: true,
        room,
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
      });
      return { url, token: await token.toJwt() };
    },
    async count(room) {
      return (
        (await client.listRooms([room])).find((r) => r.name === room)
          ?.numParticipants ?? 0
      );
    },
    async remove(room, id) {
      try {
        await client.removeParticipant(room, id, {
          revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1),
        });
      } catch (error) {
        if ((error as { code?: string }).code !== "not_found") throw error;
      }
    },
    async participants() {
      const rooms = (await client.listRooms()).filter(
        (r) => /^bamind-[a-f0-9]{24}$/.test(r.name) && r.numParticipants,
      );
      const results = await Promise.allSettled(
        rooms.map(async (room) =>
          (await client.listParticipants(room.name)).map((p) => ({
            room: room.name,
            id: p.identity,
          })),
        ),
      );
      return results.flatMap((result) =>
        result.status === "fulfilled" ? result.value : [],
      );
    },
  };
}
