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
  keys(v, ["id", "text", "done"]) &&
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
    "kind",
    "accent",
    "emoji",
    "criteria",
    "links",
    "attachments",
    "votes",
  ]) &&
  ["idea", "decision", "next_step", "question"].includes(v.kind as string) &&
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
    list(v.connectors, 2000, connector) &&
    list(v.zones, 200, zone) &&
    list(v.freeTexts, 200, text)
  );
}
