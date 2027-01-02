type RecordValue = Record<string, unknown>;
const obj = (v: unknown): v is RecordValue =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) =>
  typeof v === "string" && v.length <= max;
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1_000_000;
const keys = (v: RecordValue, allowed: string[]) =>
  Object.keys(v).every((key) => allowed.includes(key));
const id = (v: unknown) => str(v, 100) && !!v;
const list = (v: unknown, max: number, valid: (item: unknown) => boolean) =>
  Array.isArray(v) && v.length <= max && v.every(valid);
const position = (v: unknown) =>
  obj(v) && keys(v, ["x", "y"]) && num(v.x) && num(v.y);
const accent = (v: unknown) =>
  ["default", "explore", "idea", "decision", "ai"].includes(v as string);
const criterion = (v: unknown) =>
  obj(v) &&
  keys(v, ["id", "text", "done", "blocker"]) &&
  (v.blocker === undefined || typeof v.blocker === "boolean") &&
  id(v.id) &&
  str(v.text, 1000) &&
  typeof v.done === "boolean";
const link = (v: unknown) => {
  if (
    !obj(v) ||
    !keys(v, ["id", "label", "url"]) ||
    !id(v.id) ||
    !str(v.label, 200) ||
    !str(v.url, 2048)
  )
    return false;
  try {
    return ["http:", "https:"].includes(new URL(v.url as string).protocol);
  } catch {
    return false;
  }
};
const meta = (v: unknown) =>
  obj(v) &&
  keys(v, [
    "parentId",
    "milestone",
    "confirmedAi",
    "kind",
    "accent",
    "emoji",
    "criteria",
    "links",
    "attachments",
    "votes",
  ]) &&
  ["idea", "decision", "next_step", "question"].includes(v.kind as string) &&
  (v.parentId === undefined ||
    v.parentId === "__goal__" ||
    (typeof v.parentId === "string" && /^[a-f0-9]{24}$/.test(v.parentId))) &&
  (v.milestone === undefined || typeof v.milestone === "boolean") &&
  (v.confirmedAi === undefined || typeof v.confirmedAi === "boolean") &&
  accent(v.accent) &&
  str(v.emoji, 32) &&
  list(v.criteria, 100, criterion) &&
  list(v.links, 100, link) &&
  Array.isArray(v.attachments) &&
  v.attachments.length === 0 &&
  Number.isSafeInteger(v.votes) &&
  (v.votes as number) >= 0 &&
  (v.votes as number) <= 1000000;
const connector = (v: unknown) =>
  obj(v) &&
  keys(v, ["id", "fromId", "toId", "label", "style", "showArrow"]) &&
  id(v.id) &&
  id(v.fromId) &&
  id(v.toId) &&
  (v.label === undefined || str(v.label, 200)) &&
  ["solid", "dashed"].includes(v.style as string) &&
  (v.showArrow === undefined || typeof v.showArrow === "boolean");
const zone = (v: unknown) =>
  obj(v) &&
  keys(v, ["id", "title", "x", "y", "width", "height", "tone"]) &&
  id(v.id) &&
  str(v.title, 200) &&
  num(v.x) &&
  num(v.y) &&
  num(v.width) &&
  num(v.height) &&
  (v.width as number) > 0 &&
  (v.height as number) > 0 &&
  accent(v.tone);
const text = (v: unknown) =>
  obj(v) &&
  keys(v, ["id", "text", "x", "y"]) &&
  id(v.id) &&
  str(v.text, 10000) &&
  num(v.x) &&
  num(v.y);
export function validCanvasLayout(v: unknown): boolean {
  if (
    !obj(v) ||
    !keys(v, [
      "goalPosition",
      "nodeMeta",
      "connectors",
      "zones",
      "freeTexts",
    ]) ||
    !position(v.goalPosition) ||
    !obj(v.nodeMeta)
  )
    return false;
  const entries = Object.entries(v.nodeMeta);
  return (
    entries.length <= 500 &&
    entries.every(
      ([key, value]) => /^[a-f0-9]{24}$/i.test(key) && meta(value),
    ) &&
    validHierarchy(v.nodeMeta as Record<string, WorkNode>) &&
    list(v.connectors, 2000, connector) &&
    list(v.zones, 200, zone) &&
    list(v.freeTexts, 200, text)
  );
}

export type WorkNode = { parentId?: string; criteria: { done: boolean }[] };
function validHierarchy(nodes: Record<string, WorkNode>) {
  for (const id of Object.keys(nodes)) {
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && current !== "__goal__") {
      if (seen.has(current) || !nodes[current]) return false;
      seen.add(current);
      current = nodes[current].parentId;
    }
  }
  return true;
}
export function readyToClose(
  nodes: Record<string, WorkNode>,
  id: string,
  tasks: { sourceNoteId?: unknown; status?: unknown }[],
): boolean {
  if (nodes[id]?.criteria.some((c) => !c.done)) return false;
  return Object.entries(nodes)
    .filter(([, n]) => n.parentId === id)
    .every(([key, n]) => {
      const linked = tasks.filter((t) => t.sourceNoteId === key);
      return (
        (linked.length > 0 ||
          n.criteria.length > 0 ||
          Object.values(nodes).some((c) => c.parentId === key)) &&
        linked.every((t) => t.status === "done") &&
        readyToClose(nodes, key, tasks)
      );
    });
}
