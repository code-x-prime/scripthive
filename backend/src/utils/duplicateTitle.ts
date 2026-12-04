import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const normalizeTitle = (title: string): string => title.trim().replace(/\s+/g, " ").toLowerCase();

export interface TitleOwner {
  id: string;
  authorName: string;
}

/** The earliest non-rejected submission with the same title, ignoring case and extra spaces. */
export const findTitleOwner = async (
  title: string,
  db: Prisma.TransactionClient = prisma
): Promise<TitleOwner | null> => {
  const wanted = normalizeTitle(title);
  if (!wanted) return null;
  const rows = await db.$queryRaw<TitleOwner[]>`
    SELECT "id", "authorName" FROM "Submission"
    WHERE lower(regexp_replace(btrim("title"), '\\s+', ' ', 'g')) = ${wanted}
      AND "status"::text <> 'Rejected'
    ORDER BY "createdAt" ASC
    LIMIT 1`;
  return rows[0] ?? null;
};

export const titleTakenMessage = (owner: TitleOwner): string =>
  `A paper with this title has already been submitted by ${owner.authorName} (Submission ID: ${owner.id}). You cannot submit it again with the same title.`;

export class TitleTakenError extends Error {
  constructor(public owner: TitleOwner) {
    super(titleTakenMessage(owner));
  }
}
