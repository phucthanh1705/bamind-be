import { Injectable } from "@nestjs/common";

export type CanvasEvent = {
  type: "layout" | "notes" | "attachments" | "tasks" | "membership";
  version?: number;
  noteId?: string;
};

@Injectable()
export class CanvasEvents {
  private readonly rooms = new Map<string, Set<(event: CanvasEvent) => void>>();

  subscribe(
    workspaceId: string,
    listener: (event: CanvasEvent) => void,
  ): () => void {
    const room = this.rooms.get(workspaceId) ?? new Set();
    room.add(listener);
    this.rooms.set(workspaceId, room);
    return () => {
      room.delete(listener);
      if (room.size === 0) this.rooms.delete(workspaceId);
    };
  }

  publish(workspaceId: string, event: CanvasEvent): void {
    for (const listener of this.rooms.get(workspaceId) ?? []) listener(event);
  }
}
