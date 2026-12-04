import type { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import type { AuthRequest } from "../middlewares/auth.middleware.js";
import { buildCertificatePdf } from "./certificate.controller.js";
import { buildInvoicePdf } from "./invoice.controller.js";
import { sendArticleDocumentsEmail } from "../services/email.service.js";
import { writeAuditLog } from "../utils/auditLog.js";
import { logger } from "../utils/logger.js";

/** Re-sends any combination of publication notice, certificate, invoice and paper link in one email. */
export const resendArticleMail = async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  const { to, notice, certificate, invoice, paper, message } = req.body as {
    to?: string;
    notice?: boolean;
    certificate?: boolean;
    invoice?: boolean;
    paper?: boolean;
    message?: string;
  };

  const recipient = String(to ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    res.status(400).json({ message: "Enter a valid email address" });
    return;
  }
  if (!notice && !certificate && !invoice && !paper) {
    res.status(400).json({ message: "Select at least one item to send" });
    return;
  }

  const sub = await prisma.submission.findUnique({
    where: { id },
    include: { journal: true, doiRecord: true }
  });
  if (!sub || sub.status !== "Published") {
    res.status(404).json({ message: "Published article not found" });
    return;
  }

  const paperUrl = sub.pdfPublicPath?.startsWith("http") ? sub.pdfPublicPath : undefined;
  if (paper && !paperUrl) {
    res.status(400).json({ message: "No published paper PDF is available for this article" });
    return;
  }

  try {
    const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
    if (certificate) {
      const pdf = await buildCertificatePdf(id);
      if (pdf) attachments.push({ filename: `certificate-${id}.pdf`, content: pdf, contentType: "application/pdf" });
    }
    if (invoice) {
      const built = await buildInvoicePdf(id);
      if (!built) {
        res.status(400).json({ message: "No invoice exists for this article" });
        return;
      }
      attachments.push({ filename: built.filename, content: built.pdf, contentType: "application/pdf" });
    }

    const siteUrl = process.env.CLIENT_URL ?? "https://scripthive.org";
    await sendArticleDocumentsEmail({
      to: recipient,
      ccFor: recipient.toLowerCase() === sub.authorEmail.toLowerCase() ? sub.id : undefined,
      authorName: sub.authorName,
      submissionId: sub.id,
      title: sub.title,
      journalName: sub.journal?.name ?? sub.journalId,
      message: String(message ?? "").trim(),
      articleUrl: notice && sub.slug ? `${siteUrl}/article/${encodeURIComponent(sub.slug)}` : undefined,
      doiLink: notice && sub.doiRecord?.doi ? `https://www.doi.org/${sub.doiRecord.doi}` : undefined,
      paperUrl: paper ? paperUrl : undefined,
      published: Boolean(notice),
      attachments
    });
  } catch (err) {
    logger.warn({ message: "Resend article mail failed", submissionId: id, err });
    res.status(500).json({ message: "Email could not be sent" });
    return;
  }

  void writeAuditLog({
    adminId: (req as AuthRequest).admin?.adminId,
    action: "article_mail_resent",
    resource: "submission",
    resourceId: id,
    details: { to: recipient, notice: !!notice, certificate: !!certificate, invoice: !!invoice, paper: !!paper },
    ipAddress: req.ip
  });
  res.json({ success: true });
};
