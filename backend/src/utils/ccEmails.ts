import { prisma } from "../config/prisma.js";

/** Extra author emails that are CC'd on a submission's mails, kept in Setting rows (no schema change). */
export const MAX_CC_EMAILS = 5;

const key = (submissionId: string) => `submission_cc:${submissionId}`;
const isEmail = (value: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value);

/** Splits a comma/semicolon separated list into valid, unique addresses other than the primary one. */
export const parseCcEmails = (raw: unknown, primary: string): string[] => {
  const list = String(raw ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => isEmail(e) && e !== primary.trim().toLowerCase());
  return [...new Set(list)].slice(0, MAX_CC_EMAILS);
};

export const saveCcEmails = async (submissionId: string, emails: string[]): Promise<void> => {
  if (!emails.length) return;
  const value = emails.join(",");
  await prisma.setting.upsert({
    where: { key: key(submissionId) },
    update: { value },
    create: { key: key(submissionId), value }
  });
};

export const loadCcEmails = async (submissionId: string): Promise<string[]> => {
  const row = await prisma.setting.findUnique({ where: { key: key(submissionId) } });
  return row?.value ? row.value.split(",") : [];
};
