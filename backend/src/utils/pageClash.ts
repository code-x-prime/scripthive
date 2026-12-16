import { prisma } from "../config/prisma.js";

/**
 * Two published articles of one issue must not share any page number.
 * Returns the message to show when `start`-`end` overlaps another article, else null.
 */
export const pageClashMessage = async (
  issueId: number,
  start: number,
  end: number,
  submissionId: string
): Promise<string | null> => {
  if (end < start) return "End page cannot be smaller than start page.";

  const others = await prisma.submission.findMany({
    where: { issueId, status: "Published", id: { not: submissionId }, pageStart: { not: null } },
    select: { id: true, pageStart: true, pageEnd: true }
  });
  const range = (from: number, to: number) => (from === to ? `${from}` : `${from}-${to}`);
  const clash = others.find((o) => start <= (o.pageEnd ?? o.pageStart!) && end >= o.pageStart!);
  if (!clash) return null;

  const nextFree = Math.max(...others.map((o) => o.pageEnd ?? o.pageStart!)) + 1;
  return `Page ${range(start, end)} overlaps with ${clash.id} (pages ${range(clash.pageStart!, clash.pageEnd ?? clash.pageStart!)}) in this issue. Next free page is ${nextFree}.`;
};
