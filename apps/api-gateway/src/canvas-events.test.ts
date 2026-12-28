import { describe, expect, test } from "bun:test";
import { CanvasEvents } from "./canvas-events";

describe("canvas events", () => {
  test("delivers events only to subscribers of the matching workspace and stops after unsubscribe", () => {
    const events = new CanvasEvents();
    const first: string[] = [];
    const second: string[] = [];
    const unsubscribe = events.subscribe("workspace-a", (event) =>
      first.push(event.type),
    );
    events.subscribe("workspace-b", (event) => second.push(event.type));
    events.publish("workspace-a", { type: "layout", version: 2 });
    expect(first).toEqual(["layout"]);
    expect(second).toEqual([]);
    unsubscribe();
    events.publish("workspace-a", { type: "notes" });
    expect(first).toEqual(["layout"]);
  });
});
