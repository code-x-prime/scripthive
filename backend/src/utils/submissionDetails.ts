import { prisma } from "../config/prisma.js";

/** Extra answers from the public submit form, kept in Setting rows (no schema change). */
export interface CoAuthorDetail {
  name: string;
  designation: string;
  university: string;
  phone: string;
  email: string;
}

export interface SubmissionDetails {
  designation: string;
  researchArea: string;
  editorMessage: string;
  coAuthors: CoAuthorDetail[];
}

const key = (submissionId: string) => `submission_details:${submissionId}`;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

/** Reads the JSON sent by the form; returns null when there is nothing worth keeping. */
export const parseSubmissionDetails = (raw: unknown): SubmissionDetails | null => {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(String(raw ?? "")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;

  const coAuthors = (Array.isArray(data.coAuthors) ? data.coAuthors : [])
    .slice(0, 20)
    .map((c: Record<string, unknown> | null) => ({
      name: text(c?.name, 200),
      designation: text(c?.designation, 200),
      university: text(c?.university, 250),
      phone: text(c?.phone, 50),
      email: text(c?.email, 200)
    }))
    .filter((c) => c.name);

  const details = {
    designation: text(data.designation, 150),
    researchArea: text(data.researchArea, 200),
    editorMessage: text(data.editorMessage, 2000),
    coAuthors
  };
  return details.designation || details.researchArea || details.editorMessage || coAuthors.length ? details : null;
};

export const saveSubmissionDetails = async (submissionId: string, details: SubmissionDetails | null): Promise<void> => {
  if (!details) return;
  const value = JSON.stringify(details);
  await prisma.setting.upsert({
    where: { key: key(submissionId) },
    update: { value },
    create: { key: key(submissionId), value }
  });
};

export const loadSubmissionDetails = async (submissionId: string): Promise<SubmissionDetails | null> => {
  const row = await prisma.setting.findUnique({ where: { key: key(submissionId) } });
  return row?.value ? parseSubmissionDetails(row.value) : null;
};
