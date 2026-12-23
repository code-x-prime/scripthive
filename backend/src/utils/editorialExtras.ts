import { prisma } from "../config/prisma.js";

/** Manual designation + free-text detail lines per board member, kept in Setting rows (no schema change). */
export interface EditorialExtras {
  designation: string;
  details: string[];
}

const key = (memberId: string) => `editorial_extra:${memberId}`;
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export const parseEditorialExtras = (body: Record<string, unknown>): EditorialExtras => ({
  designation: clean(body.designation, 200),
  details: (Array.isArray(body.details) ? body.details : []).map((d) => clean(d, 1000)).filter(Boolean).slice(0, 10)
});

export const saveEditorialExtras = async (memberId: string, extras: EditorialExtras): Promise<void> => {
  if (!extras.designation && !extras.details.length) {
    await prisma.setting.deleteMany({ where: { key: key(memberId) } });
    return;
  }
  const value = JSON.stringify(extras);
  await prisma.setting.upsert({ where: { key: key(memberId) }, update: { value }, create: { key: key(memberId), value } });
};

export const deleteEditorialExtras = async (memberId: string): Promise<void> => {
  await prisma.setting.deleteMany({ where: { key: key(memberId) } });
};

/** Adds `designation` and `details` to each member. */
export const withEditorialExtras = async <T extends { id: string }>(members: T[]): Promise<(T & EditorialExtras)[]> => {
  if (!members.length) return [];
  const rows = await prisma.setting.findMany({ where: { key: { in: members.map((m) => key(m.id)) } } });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return members.map((m) => {
    let x: Partial<EditorialExtras> = {};
    try { x = JSON.parse(byKey.get(key(m.id)) ?? "{}") as Partial<EditorialExtras>; } catch { /* ignore bad row */ }
    return { ...m, designation: x.designation ?? "", details: Array.isArray(x.details) ? x.details : [] };
  });
};
