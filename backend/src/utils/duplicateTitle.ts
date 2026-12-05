import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const normalizeTitle = (title: string): string => title.trim().replace(/\s+/g, " ").toLowerCase();

export interface TitleOwner {
  id: string;
  authorName: string;
  authorEmail: string;
  affiliations: string | null;
  country: string | null;
  title: string;
  status: string;
  journalId: string;
  journalName: string | null;
}

/** The earliest non-rejected submission with the same title, ignoring case and extra spaces. */
export const findTitleOwner = async (
  title: string,
  db: Prisma.TransactionClient = prisma
): Promise<TitleOwner | null> => {
  const wanted = normalizeTitle(title);
  if (!wanted) return null;
  const rows = await db.$queryRaw<TitleOwner[]>`
    SELECT s."id", s."authorName", s."authorEmail", s."affiliations", s."country", s."title",
           s."status"::text AS "status", s."journalId", j."name" AS "journalName"
    FROM "Submission" s LEFT JOIN "Journal" j ON j."id" = s."journalId"
    WHERE lower(regexp_replace(btrim(s."title"), '\\s+', ' ', 'g')) = ${wanted}
      AND s."status"::text <> 'Rejected'
    ORDER BY s."createdAt" ASC
    LIMIT 1`;
  return rows[0] ?? null;
};

export const titleTakenMessage = (owner: TitleOwner): string =>
  `A paper with this title has already been submitted by ${owner.authorName} (Submission ID: ${owner.id}). You cannot submit it again with the same title.`;

/** What the submit form shows when the manuscript is already on file. */
export const alreadySubmittedDetails = (owner: TitleOwner, submitterEmail: string) => ({
  own: owner.authorEmail.toLowerCase() === submitterEmail.trim().toLowerCase(),
  submissionId: owner.id,
  status: owner.status,
  title: owner.title,
  journal: owner.journalName ? `${owner.journalName} (${owner.journalId})` : owner.journalId,
  authorName: owner.authorName,
  affiliation: [owner.affiliations, owner.country].filter(Boolean).join(", ")
});

export class TitleTakenError extends Error {
  constructor(public owner: TitleOwner) {
    super(titleTakenMessage(owner));
  }
}
