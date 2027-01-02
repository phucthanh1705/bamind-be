import { test, expect, spyOn } from "bun:test";
import { Meetings, type Media } from "./meetings";
import { cloudMedia } from "./livekit";
import { TokenVerifier } from "livekit-server-sdk";

const member = { workspace: "a", user: "1", check: async () => true };
function setup() {
  const removed: string[] = [];
  const media: Media = {
    issue: async (room, id) => ({ url: room, token: id }),
    count: async () => 2,
    remove: async (room, id) => {
      removed.push(room + ":" + id);
    },
    participants: async () => [],
  };
  return { service: new Meetings(media), media, removed };
}
test("isolates workspaces and refuses concurrent joins", async () => {
  const { service } = setup();
  const first = service.join(member);
  await expect(service.join(member)).rejects.toThrow("MEETING_ALREADY_JOINED");
  expect((await first).url).toBe("bamind-a");
  expect((await service.join({ ...member, workspace: "b" })).url).toBe(
    "bamind-b",
  );
  expect(await service.status(member)).toEqual({ participantCount: 2 });
});
test("heartbeats and leave require the correct owner and session", async () => {
  const { service, removed } = setup();
  const { sessionId } = await service.join(member);
  const other = { ...member, user: "2" };
  expect(() => service.heartbeat(other, sessionId)).toThrow(
    "MEETING_SESSION_EXPIRED",
  );
  await service.leave(other, sessionId);
  expect(removed).toEqual([]);
  service.heartbeat(member, sessionId);
  await service.leave(member, sessionId);
  const next = await service.join(member);
  await service.leave(member, sessionId);
  service.heartbeat(member, next.sessionId);
  expect(removed).toEqual(["bamind-a:" + sessionId]);
});
test("evicts revoked, orphaned and expired participants", async () => {
  const { service, media, removed } = setup();
  const revoked = await service.join({ ...member, check: async () => false });
  media.participants = async () => [{ room: "bamind-b", id: "orphan" }];
  await service.reconcile();
  expect(removed).toEqual(["bamind-a:" + revoked.sessionId, "bamind-b:orphan"]);
  const next = await service.join(member);
  const now = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(now + 46000);
  try {
    expect(() => service.heartbeat(member, next.sessionId)).toThrow();
    await service.reconcile();
    expect(removed).toContain("bamind-a:" + next.sessionId);
  } finally {
    clock.mockRestore();
  }
});
test("failed issue releases reservation", async () => {
  const { service, media } = setup();
  const issue = media.issue;
  media.issue = async () => {
    throw new Error("offline");
  };
  await expect(service.join(member)).rejects.toThrow("offline");
  media.issue = issue;
  expect((await service.join(member)).sessionId).toBeTruthy();
});
test("signed grant is limited to camera and microphone in one room", async () => {
  const key = "test-key",
    secret = "x".repeat(40);
  const media = cloudMedia({
    LIVEKIT_URL: "wss://test.livekit.cloud",
    LIVEKIT_API_KEY: key,
    LIVEKIT_API_SECRET: secret,
  })!;
  const { token } = await media.issue("bamind-a", "session", "1");
  const grant = await new TokenVerifier(key, secret).verify(token);
  expect(grant).toMatchObject({ sub: "session" });
  expect(grant.video).toMatchObject({
    room: "bamind-a",
    roomJoin: true,
    canPublishData: false,
    canSubscribe: true,
    canPublishSources: ["microphone", "camera"],
  });
  expect(grant.video?.roomAdmin).toBeUndefined();
  expect(cloudMedia({})).toBeUndefined();
});
test("rejoins after expiry before the next sweep without allowing concurrent joins", async () => {
  const { service, removed } = setup();
  const old = await service.join(member);
  const now = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(now + 45001);
  try {
    const joining = service.join(member);
    await expect(service.join(member)).rejects.toThrow(
      "MEETING_ALREADY_JOINED",
    );
    const current = await joining;
    await service.leave(member, old.sessionId);
    service.heartbeat(member, current.sessionId);
    expect(removed).toEqual(["bamind-a:" + old.sessionId]);
  } finally {
    clock.mockRestore();
  }
});
