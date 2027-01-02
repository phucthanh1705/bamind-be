import { randomUUID } from "node:crypto";

export interface Media {
  issue(
    room: string,
    id: string,
    user: string,
  ): Promise<{ url: string; token: string }>;
  count(room: string): Promise<number>;
  remove(room: string, id: string): Promise<void>;
  participants(): Promise<{ room: string; id: string }[]>;
}
export class MeetingError extends Error {}
type Member = {
  user: string;
  workspace: string;
  check: () => Promise<boolean>;
};
type Lease = Member & { id: string; expires: number };
const roomFor = (workspace: string) => "bamind-" + workspace;
export class Meetings {
  private leases = new Map<string, Lease>();
  private running = false;
  constructor(private media: Media) {}
  private key(member: Member) {
    return member.workspace + ":" + member.user;
  }
  status(member: Member) {
    return this.media
      .count(roomFor(member.workspace))
      .then((participantCount) => ({ participantCount }));
  }
  async join(member: Member) {
    const key = this.key(member);
    const previous = this.leases.get(key);
    if (previous && previous.expires > Date.now())
      throw new MeetingError("MEETING_ALREADY_JOINED");
    const lease = { ...member, id: randomUUID(), expires: Date.now() + 45000 };
    this.leases.set(key, lease);
    try {
      // Reserve the replacement before awaiting removal so competing joins lose.
      if (previous)
        await this.media.remove(roomFor(member.workspace), previous.id);
      const grant = await this.media.issue(
        roomFor(member.workspace),
        lease.id,
        member.user,
      );
      if (this.leases.get(key) !== lease || lease.expires <= Date.now())
        throw new MeetingError("MEETING_SESSION_EXPIRED");
      return { ...grant, sessionId: lease.id };
    } catch (error) {
      if (this.leases.get(key) === lease) this.leases.delete(key);
      throw error;
    }
  }
  heartbeat(member: Member, id: string) {
    const lease = this.leases.get(this.key(member));
    if (!lease || lease.id !== id || lease.expires <= Date.now())
      throw new MeetingError("MEETING_SESSION_EXPIRED");
    lease.expires = Date.now() + 45000;
    lease.check = member.check;
  }
  async leave(member: Member, id: string) {
    const key = this.key(member);
    if (this.leases.get(key)?.id !== id) return;
    this.leases.delete(key);
    await this.media.remove(roomFor(member.workspace), id);
  }
  async reconcile() {
    if (this.running) return;
    this.running = true;
    try {
      await Promise.allSettled(
        [...this.leases.values()].map(async (lease) => {
          const check = lease.check;
          if (
            lease.expires <= Date.now() ||
            (!(await check().catch(() => false)) && check === lease.check)
          )
            await this.leave(lease, lease.id);
        }),
      );
      // Also reclaim disconnected leases after a gateway restart or failed removal.
      const connected = await this.media.participants();
      const active = new Set(
        [...this.leases.values()].map((l) => roomFor(l.workspace) + ":" + l.id),
      );
      await Promise.all(
        connected
          .filter((p) => !active.has(p.room + ":" + p.id))
          .map((p) => this.media.remove(p.room, p.id)),
      );
    } finally {
      this.running = false;
    }
  }
}
