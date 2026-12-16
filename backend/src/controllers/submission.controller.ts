import { loadCcEmails, parseCcEmails, saveCcEmails } from "../utils/ccEmails.js";
import { loadSubmissionDetails, parseSubmissionDetails, saveSubmissionDetails, type SubmissionDetails } from "../utils/submissionDetails.js";
import { pageClashMessage } from "../utils/pageClash.js";
import { alreadySubmittedDetails, findTitleOwner, normalizeTitle, TitleTakenError, titleTakenMessage } from "../utils/duplicateTitle.js";
import type { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import path from "node:path";
import fs from "node:fs";
import { prisma } from "../config/prisma.js";
import { generateSubmissionId } from "../utils/generateId.js";
import { handleAcceptance } from "../services/invoiceDraft.service.js";
import {
  sendMail,
  sendRejectedEmail,
  sendSubmissionConfirmationEmail,
  sendUnderReviewEmail
} from "../services/email.service.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { writeAuditLog } from "../utils/auditLog.js";
import type { AuthRequest } from "../middlewares/auth.middleware.js";
import { uploadToR2 } from "../utils/r2Upload.js";
import { PRODUCTION_STAGES, statusChangeData } from "../utils/submissionStatus.js";

export const listPublishedArticles = async (_req: Request, res: Response): Promise<void> => {
  const rows = await prisma.submission.findMany({
    where: { status: "Published" },
    include: { journal: true, doiRecord: true },
    orderBy: { updatedAt: "desc" }
  });
  res.json(rows);
};

export const updatePublishedArticle = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const { title, authorName, coAuthors, abstract, keywords, pdfPublicPath, country, affiliations, pageStart, pageEnd, slug } = req.body as {
    title?: string; authorName?: string; coAuthors?: string; abstract?: string; keywords?: string;
    pdfPublicPath?: string; country?: string; affiliations?: string;
    pageStart?: number | null; pageEnd?: number | null; slug?: string;
  };
  const data: Record<string, unknown> = {};
  if (title !== undefined) data.title = title;
  if (authorName !== undefined) data.authorName = authorName;
  if (coAuthors !== undefined) data.coAuthors = coAuthors || null;
  if (abstract !== undefined) data.abstract = abstract;
  if (keywords !== undefined) data.keywords = keywords;
  // Only touch pdfPublicPath when a real value is sent — an empty string here almost
  // always means the client failed to pick up the just-uploaded file's URL, so treat
  // it as "unchanged" rather than wiping out the existing PDF link.
  if (pdfPublicPath) data.pdfPublicPath = pdfPublicPath;
  if (country !== undefined) data.country = country || null;
  if (affiliations !== undefined) data.affiliations = affiliations || null;
  if (pageStart !== undefined) data.pageStart = pageStart;
  if (pageEnd !== undefined) data.pageEnd = pageEnd;

  // Checked only when the pages change, so other fields stay editable on older overlapping articles.
  if (pageStart != null) {
    const current = await prisma.submission.findUnique({ where: { id }, select: { issueId: true, pageStart: true, pageEnd: true } });
    const end = pageEnd ?? pageStart;
    if (current?.issueId && (current.pageStart !== pageStart || (current.pageEnd ?? current.pageStart) !== end)) {
      const clash = await pageClashMessage(current.issueId, pageStart, end, id);
      if (clash) {
        res.status(409).json({ message: clash });
        return;
      }
    }
  }
  if (slug !== undefined) data.slug = slug || null;
  const updated = await prisma.submission.update({ where: { id }, data });
  void writeAuditLog({
    adminId: (req as AuthRequest).admin?.adminId,
    action: "update_published_article",
    resource: "submission",
    resourceId: id,
    details: data,
    ipAddress: req.ip
  });
  res.json(updated);
};

/** Admin form: tells whether a paper title is already taken. */
export const checkTitle = async (req: Request, res: Response): Promise<void> => {
  const owner = await findTitleOwner(String(req.query.title ?? ""));
  res.json(
    owner
      ? { taken: true, authorName: owner.authorName, submissionId: owner.id, message: titleTakenMessage(owner) }
      : { taken: false }
  );
};

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Rows of the admin alert for the answers of the detailed submit form. */
const detailRows = (
  submission: { authorPhone: string | null; affiliations: string | null; country: string | null; articleType: string },
  details: SubmissionDetails | null
) => {
  const coAuthors = (details?.coAuthors ?? []).map((c) =>
    [c.name, c.designation, c.university, c.phone, c.email].filter(Boolean).join(", ")
  );
  const rows: [string, string | null | undefined][] = [
    ["Designation", details?.designation],
    ["University/College", submission.affiliations],
    ["Contact No", submission.authorPhone],
    ["Country", submission.country],
    ["Article Type", submission.articleType],
    ["Research Area", details?.researchArea],
    ["Co-Authors", coAuthors.join("\n")],
    ["Message for Editor", details?.editorMessage]
  ];
  return rows
    .filter(([, value]) => value)
    .map(([label, value]) => `<tr><td style="padding:6px 12px;color:#555;vertical-align:top;">${label}</td><td style="padding:6px 12px;white-space:pre-line;">${escapeHtml(String(value))}</td></tr>`)
    .join("");
};

export const createSubmission = async (req: Request, res: Response): Promise<void> => {
  const data = req.body as Record<string, string>;
  if (!data.journalId || !data.title || !data.authorName || !data.authorEmail) {
    res.status(400).json({ message: "Missing required submission fields" });
    return;
  }

  const authorEmail = data.authorEmail.trim().toLowerCase();
  const journalId = data.journalId.trim().toUpperCase();
  const title = data.title.trim();
  const authorName = String(data.authorName ?? "").trim();
  const authorPhone = String(data.authorPhone ?? "").trim();
  const country = String(data.country ?? "").trim();
  const affiliations = String(data.affiliations ?? "").replace(/[<>]/g, "").trim(); // shown as HTML in admin
  const coAuthors = String(data.coAuthors ?? "").trim();
  const abstract = String(data.abstract ?? "").trim();
  const keywords = String(data.keywords ?? "").trim();
  const duplicateWindowMs = 10 * 60 * 1000;
  const duplicateKey = normalizeTitle(title);
  const details = parseSubmissionDetails(data.details);

  // Read the upload now: uploadToR2 deletes the temp file, and the admin alert attaches it.
  const manuscriptAttachment = req.file
    ? { filename: req.file.originalname, content: fs.readFileSync(req.file.path), contentType: req.file.mimetype }
    : null;

  let result;
  try {
  result = await prisma.$transaction(async (tx) => {
    // Serialize duplicate checks for the same paper so double-click / retry requests can't create twins.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${duplicateKey}))`;

    const recentDuplicate = await tx.submission.findFirst({
      where: {
        authorEmail,
        journalId,
        title,
        createdAt: { gte: new Date(Date.now() - duplicateWindowMs) }
      }
    });
    if (recentDuplicate) {
      return { created: recentDuplicate, duplicate: true as const };
    }

    const owner = await findTitleOwner(title, tx);
    if (owner) throw new TitleTakenError(owner);

    const linkedAuthor = await tx.author.findUnique({ where: { email: authorEmail } });
    const submissionId = generateSubmissionId(new Date());

    let manuscriptPath: string | null = null;
    if (req.file) {
      const ext = path.extname(req.file.originalname).toLowerCase() || ".pdf";
      const r2Key = `manuscripts/${submissionId}${ext}`;
      try {
        manuscriptPath = await uploadToR2(req.file.path, r2Key);
      } catch {
        manuscriptPath = req.file.path.replace(/\\/g, "/");
      }
    }

    let addonsJson: object | null = null;
    if (data.addons) {
      try { addonsJson = JSON.parse(data.addons) as object; } catch { addonsJson = null; }
    }

    const submission = await tx.submission.create({
      data: {
        id: submissionId,
        journalId,
        authorUserId: linkedAuthor?.id ?? null,
        title,
        country: country || linkedAuthor?.country || null,
        authorName,
        authorEmail,
        authorPhone: authorPhone || linkedAuthor?.phone || null,
        affiliations: affiliations || linkedAuthor?.affiliations || null,
        coAuthors: coAuthors || null,
        abstract,
        keywords,
        articleType: data.articleType ?? "Research",
        manuscriptPath,
        addons: addonsJson ?? Prisma.JsonNull
      }
    });

    return { created: submission, duplicate: false as const };
  });
  } catch (err) {
    if (err instanceof TitleTakenError) {
      res.status(409).json({ message: err.message, titleTaken: true, existing: alreadySubmittedDetails(err.owner, authorEmail) });
      return;
    }
    throw err;
  }
  const { created, duplicate } = result;
  const ccEmails = parseCcEmails(data.ccEmails, created.authorEmail);
  if (!duplicate) {
    await saveCcEmails(created.id, ccEmails);
    await saveSubmissionDetails(created.id, details);
  }

  if (duplicate) {
    // Same paper sent again moments later: report it as already submitted.
    const owner = await findTitleOwner(created.title);
    res.status(409).json({
      message: "You have already submitted this manuscript.",
      titleTaken: true,
      existing: owner ? alreadySubmittedDetails(owner, authorEmail) : undefined
    });
    return;
  }
  try {
    const jrnl = await prisma.journal.findUnique({ where: { id: created.journalId }, select: { name: true } }).catch(() => null);
    await sendSubmissionConfirmationEmail(created.authorEmail, created.authorName, created.id, jrnl?.name ?? undefined);
  } catch (err) {
    logger.warn({ message: "Author confirmation email failed", submissionId: created.id, err });
  }
  try {
    await sendMail({
      to: env.ADMIN_EMAIL,
      subject: `New Paper Submission: ${created.id}`,
      replyTo: created.authorEmail,
      html: `
        <p>A new manuscript has been submitted.</p>
        <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
          <tr><td style="padding:6px 12px;color:#555;">Submission ID</td><td style="padding:6px 12px;font-weight:bold;">${created.id}</td></tr>
          <tr><td style="padding:6px 12px;color:#555;">Author Name</td><td style="padding:6px 12px;">${created.authorName}</td></tr>
          <tr><td style="padding:6px 12px;color:#555;">Author Email</td><td style="padding:6px 12px;"><a href="mailto:${created.authorEmail}">${created.authorEmail}</a></td></tr>
          ${ccEmails.length ? `<tr><td style="padding:6px 12px;color:#555;">CC Emails</td><td style="padding:6px 12px;">${ccEmails.join(", ")}</td></tr>` : ""}
          <tr><td style="padding:6px 12px;color:#555;">Title</td><td style="padding:6px 12px;">${created.title}</td></tr>
          <tr><td style="padding:6px 12px;color:#555;">Journal</td><td style="padding:6px 12px;">${created.journalId}</td></tr>
          ${detailRows(created, details)}
          <tr><td style="padding:6px 12px;color:#555;">Submitted At</td><td style="padding:6px 12px;">${created.createdAt.toUTCString()}</td></tr>
        </table>
        <p style="margin-top:16px;color:#888;font-size:12px;">Replying to this email will go directly to the author.</p>
      `,
      ...(manuscriptAttachment ? { attachments: [manuscriptAttachment] } : {})
    });
  } catch (err) {
    logger.warn({ message: "Admin alert email failed", submissionId: created.id, err });
  }
  res.status(201).json({
    submissionId: created.id,
    id: created.id,
    title: created.title,
    submittedAt: created.createdAt,
    message: "Submitted successfully"
  });
};

export const trackSubmission = async (req: Request, res: Response): Promise<void> => {
  const s = await prisma.submission.findUnique({ where: { id: String(req.params.id) } });
  if (!s) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }
  res.json({ id: s.id, status: s.status, reviewNotes: s.reviewNotes, updatedAt: s.updatedAt });
};

export const listSubmissions = async (req: Request, res: Response): Promise<void> => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const journalId =
    typeof req.query.journalId === "string"
      ? req.query.journalId
      : typeof req.query.journal === "string"
        ? req.query.journal
        : undefined;
  const productionStatus = typeof req.query.productionStatus === "string" ? req.query.productionStatus : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

  const where: Prisma.SubmissionWhereInput = {};
  if (status) where.status = status;
  if (journalId) where.journalId = journalId;
  if (productionStatus) where.productionStatus = productionStatus;
  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { title: { contains: search, mode: "insensitive" } },
      { authorName: { contains: search, mode: "insensitive" } },
      { authorEmail: { contains: search, mode: "insensitive" } }
    ];
  }

  const rows = await prisma.submission.findMany({
    where,
    include: { journal: true, invoices: true },
    orderBy: { createdAt: "desc" }
  });
  res.json(rows);
};

export const getSubmission = async (req: Request, res: Response): Promise<void> => {
  const row = await prisma.submission.findUnique({
    where: { id: String(req.params.id) },
    include: { journal: true, invoices: true, doiRecord: true }
  });
  if (!row) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }
  res.json({ ...row, ccEmails: await loadCcEmails(row.id), details: await loadSubmissionDetails(row.id) });
};

export const updateSubmissionStatus = async (req: Request, res: Response): Promise<void> => {
  const { status } = req.body as { status: string };
  const allowed = ["Pending", "UnderReview", "Revision", "Accepted", "Rejected", "Published"];
  if (!allowed.includes(status)) {
    res.status(400).json({ message: "Invalid status" });
    return;
  }
  const id = String(req.params.id);
  const prev = await prisma.submission.findUnique({ where: { id }, include: { journal: true } });
  if (!prev) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }
  const row = await prisma.submission.update({
    where: { id },
    data: statusChangeData(status, prev.status)
  });
  const adminId = (req as AuthRequest).admin?.adminId;
  void writeAuditLog({
    adminId,
    action: "status_change",
    resource: "submission",
    resourceId: id,
    details: { from: prev.status, to: status },
    ipAddress: req.ip
  });
  if (prev.status !== status) {
    try {
      if (status === "UnderReview") {
        await sendUnderReviewEmail(row.authorEmail, row.authorName, row.title, row.id);
      } else if (status === "Accepted") {
        await handleAcceptance(id);
      } else if (status === "Rejected") {
        await sendRejectedEmail(row.authorEmail, row.authorName, row.title, row.id);
      }
    } catch (err) {
      logger.warn({ message: "Status notification email failed", submissionId: id, err });
    }
  }
  res.json(row);
};

export const downloadManuscript = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const s = await prisma.submission.findUnique({ where: { id } });
  if (!s?.manuscriptPath) {
    res.status(404).json({ message: "Manuscript not found" });
    return;
  }
  const raw = s.manuscriptPath;
  // R2 URL — return URL so frontend downloads directly (avoids CORS with auth headers)
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    res.json({ url: raw, filename: raw.split("/").pop() ?? `manuscript-${id}` });
    return;
  }
  const abs = path.normalize(path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw));
  const root = path.normalize(path.resolve(process.cwd(), "uploads", "manuscripts"));
  if (!abs.toLowerCase().startsWith(root.toLowerCase())) {
    res.status(403).json({ message: "Forbidden" });
    return;
  }
  if (!fs.existsSync(abs)) {
    res.status(404).json({ message: "File missing on server" });
    return;
  }
  const filename = path.basename(abs);
  res.download(abs, filename);
};

export const uploadManuscript = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  if (!req.file) { res.status(400).json({ message: "No file uploaded" }); return; }
  const s = await prisma.submission.findUnique({ where: { id } });
  if (!s) { res.status(404).json({ message: "Submission not found" }); return; }
  const ext = path.extname(req.file.originalname).toLowerCase() || ".pdf";
  const r2Key = `manuscripts/${id}${ext}`;
  let manuscriptPath: string;
  try {
    manuscriptPath = await uploadToR2(req.file.path, r2Key);
  } catch {
    manuscriptPath = req.file.path.replace(/\\/g, "/");
  }
  await prisma.submission.update({ where: { id }, data: { manuscriptPath } });
  res.json({ success: true, manuscriptPath });
};

export const updateProductionStatus = async (req: Request, res: Response): Promise<void> => {
  const { productionStatus } = req.body as { productionStatus: string | null };
  const allowed: string[] = [...PRODUCTION_STAGES];
  if (productionStatus !== null && productionStatus !== "" && !allowed.includes(productionStatus)) {
    res.status(400).json({ message: "Invalid production status" });
    return;
  }
  const id = String(req.params.id);
  // A published paper has left the pipeline — putting it back into a stage would
  // resurrect it in the production queues. Un-publish it first instead.
  const current = await prisma.submission.findUnique({ where: { id }, select: { status: true } });
  if (!current) { res.status(404).json({ message: "Submission not found" }); return; }
  if (current.status === "Published" && productionStatus) {
    res.status(409).json({
      message: "This paper is already published. Change its status away from Published before moving it back into the production pipeline."
    });
    return;
  }
  const row = await prisma.submission.update({
    where: { id },
    data: { productionStatus: productionStatus === null || productionStatus === "" ? null : productionStatus }
  });
  void writeAuditLog({
    adminId: (req as AuthRequest).admin?.adminId,
    action: "production_stage",
    resource: "submission",
    resourceId: id,
    details: { productionStatus },
    ipAddress: req.ip
  });
  res.json(row);
};

export const updateRemark = async (req: Request, res: Response): Promise<void> => {
  const { remark } = req.body as { remark: string };
  const id = String(req.params.id);
  const row = await prisma.submission.update({
    where: { id },
    data: { editorNotes: remark ?? "" }
  });
  res.json(row);
};

export const updateReviewNotes = async (req: Request, res: Response): Promise<void> => {
  const { reviewNotes } = req.body as { reviewNotes: string };
  const row = await prisma.submission.update({ where: { id: String(req.params.id) }, data: { reviewNotes } });
  res.json(row);
};

export const deleteSubmission = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  // The DOI record would block the delete. Invoices are kept as payment history, only unlinked.
  await prisma.$transaction([
    prisma.doiRecord.deleteMany({ where: { submissionId: id } }),
    prisma.invoice.updateMany({ where: { submissionId: id }, data: { submissionId: null } }),
    prisma.submission.delete({ where: { id } })
  ]);
  res.json({ message: "Deleted" });
};

export const updatePriority = async (req: Request, res: Response): Promise<void> => {
  const { priority } = req.body as { priority: boolean };
  const row = await prisma.submission.update({
    where: { id: String(req.params.id) },
    data: { priority: Boolean(priority) }
  });
  res.json(row);
};

export const bulkUpdateStatus = async (req: Request, res: Response): Promise<void> => {
  const { ids, status } = req.body as { ids: string[]; status: string };
  const allowed = ["Pending", "UnderReview", "Revision", "Accepted", "Rejected", "Published"];
  if (!Array.isArray(ids) || ids.length === 0 || !allowed.includes(status)) {
    res.status(400).json({ message: "Invalid ids or status" });
    return;
  }
  const submissions = await prisma.submission.findMany({ where: { id: { in: ids } } });
  // productionStatus depends on each row's previous status, so group the ids by
  // the patch they need instead of issuing one blanket updateMany.
  const patchGroups = new Map<string, { data: { status: string; productionStatus?: string }; ids: string[] }>();
  for (const sub of submissions) {
    const data = statusChangeData(status, sub.status);
    const key = JSON.stringify(data);
    const group = patchGroups.get(key) ?? { data, ids: [] };
    group.ids.push(sub.id);
    patchGroups.set(key, group);
  }
  await prisma.$transaction(
    [...patchGroups.values()].map((group) =>
      prisma.submission.updateMany({ where: { id: { in: group.ids } }, data: group.data })
    )
  );
  const adminId = (req as AuthRequest).admin?.adminId;
  for (const sub of submissions) {
    void writeAuditLog({ adminId, action: "bulk_status_change", resource: "submission", resourceId: sub.id, details: { from: sub.status, to: status }, ipAddress: req.ip });
    if (sub.status === status) continue;
    try {
      if (status === "Accepted") {
        await handleAcceptance(sub.id);
      } else if (status === "Rejected") {
        await sendRejectedEmail(sub.authorEmail, sub.authorName, sub.title, sub.id);
      }
    } catch (err) {
      logger.warn({ message: "Bulk status email failed", submissionId: sub.id, err });
    }
  }
  res.json({ updated: ids.length });
};

// Upload production file (PDF or Word) and auto-advance to ReadyToPublished
export const uploadProductionFile = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  if (!req.file) { res.status(400).json({ message: "No file uploaded" }); return; }

  const s = await prisma.submission.findUnique({ where: { id } });
  if (!s) { res.status(404).json({ message: "Submission not found" }); return; }

  const ext = path.extname(req.file.originalname).toLowerCase() || ".pdf";
  const r2Key = `production/${id}${ext}`;
  let finalPath: string;
  try {
    finalPath = await uploadToR2(req.file.path, r2Key);
  } catch {
    finalPath = req.file.path.replace(/\\/g, "/");
  }

  await prisma.submission.update({
    where: { id },
    data: { productionStatus: "ReadyToPublished", pdfPublicPath: finalPath }
  });
  void writeAuditLog({
    adminId: (req as AuthRequest).admin?.adminId,
    action: "production_stage",
    resource: "submission",
    resourceId: id,
    details: { from: "ReadyForUpload", to: "ReadyToPublished", file: finalPath },
    ipAddress: req.ip
  });
  res.json({ success: true, productionStatus: "ReadyToPublished", filePath: finalPath });
};

// Download the production-uploaded file (pdfPublicPath)
export const downloadProductionFile = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const s = await prisma.submission.findUnique({ where: { id }, select: { pdfPublicPath: true } });
  if (!s?.pdfPublicPath) { res.status(404).json({ message: "Production file not found" }); return; }

  const raw = s.pdfPublicPath;
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    res.json({ url: raw, filename: `article-${id}.pdf` });
    return;
  }
  const abs = path.normalize(path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw));
  const root = path.normalize(path.resolve(process.cwd(), "uploads"));
  if (!abs.toLowerCase().startsWith(root.toLowerCase())) { res.status(403).json({ message: "Forbidden" }); return; }
  if (!fs.existsSync(abs)) { res.status(404).json({ message: "File missing on server" }); return; }
  res.download(abs, path.basename(abs));
};

export const replacePdf = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  if (!req.file) { res.status(400).json({ message: "No file uploaded" }); return; }
  const r2Key = `articles/${id}.pdf`;
  let stored: string;
  try {
    stored = await uploadToR2(req.file.path, r2Key, "application/pdf");
  } catch {
    stored = req.file.path.replace(/\\/g, "/");
  }
  await prisma.submission.update({ where: { id }, data: { pdfPublicPath: stored } });
  void writeAuditLog({
    adminId: (req as AuthRequest).admin?.adminId,
    action: "replace_pdf",
    resource: "submission",
    resourceId: id,
    details: { stored },
    ipAddress: req.ip
  });
  res.json({ success: true, pdfPublicPath: stored });
};

// Sample journal template download — serves uploads/samples/<journalId>.docx (or .pdf)
export const downloadSample = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const s = await prisma.submission.findUnique({ where: { id }, select: { journalId: true } });
  if (!s) { res.status(404).json({ message: "Submission not found" }); return; }

  const samplesRoot = path.resolve(process.cwd(), "uploads", "samples");
  const exts = [".docx", ".doc", ".pdf"];
  let found: string | null = null;
  for (const ext of exts) {
    const candidate = path.join(samplesRoot, `${s.journalId}${ext}`);
    if (fs.existsSync(candidate)) { found = candidate; break; }
  }
  if (!found) { res.status(404).json({ message: "Sample template not found for this journal" }); return; }
  res.download(found, path.basename(found));
};

// Author manuscript download AND auto-advance production stage to ReadyForUpload
export const downloadManuscriptAndAdvance = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const s = await prisma.submission.findUnique({ where: { id } });
  if (!s?.manuscriptPath) { res.status(404).json({ message: "Manuscript not found" }); return; }

  // auto-advance from ReadyForPreparation → ReadyForUpload
  if (s.productionStatus === "ReadyForPreparation") {
    await prisma.submission.update({ where: { id }, data: { productionStatus: "ReadyForUpload" } });
    void writeAuditLog({
      adminId: (req as AuthRequest).admin?.adminId,
      action: "production_stage",
      resource: "submission",
      resourceId: id,
      details: { from: "ReadyForPreparation", to: "ReadyForUpload", trigger: "manuscript_download" },
      ipAddress: req.ip
    });
  }

  const raw = s.manuscriptPath;
  // R2 URL — return URL for direct download
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    res.json({ url: raw, filename: raw.split("/").pop() ?? `manuscript-${id}` });
    return;
  }
  const abs = path.normalize(path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw));
  const root = path.normalize(path.resolve(process.cwd(), "uploads", "manuscripts"));
  if (!abs.toLowerCase().startsWith(root.toLowerCase())) { res.status(403).json({ message: "Forbidden" }); return; }
  if (!fs.existsSync(abs)) { res.status(404).json({ message: "File missing on server" }); return; }

  res.download(abs, path.basename(abs));
};
