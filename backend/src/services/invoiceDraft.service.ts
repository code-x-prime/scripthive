import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { apcAmountForCurrency, loadApcRates } from "./apcSettings.service.js";
import { sendAcceptedEmail, sendPaymentLinkEmail } from "./email.service.js";
import { env } from "../config/env.js";

/** Creates advance invoice immediately after submission (before accept/reject). */
export async function createAdvanceInvoice(submissionId: string): Promise<{ invoiceId: string; total: number; currency: string }> {
  const existing = await prisma.invoice.findFirst({
    where: { submissionId },
    orderBy: { createdAt: "desc" }
  });
  if (existing) return { invoiceId: existing.id, total: existing.total, currency: existing.currency };

  const sub = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!sub) throw new Error("Submission not found");

  const apc = await loadApcRates();
  const country = (sub.country ?? "").trim().toLowerCase();
  const isIndia = country === "india" || country === "in";
  const currency = isIndia ? "INR" : "USD";
  const apcAmount = apcAmountForCurrency(currency, apc);

  let addonsTotal = 0;
  const addonItems: { description: string; amount: number }[] = [];
  if (sub.addons && Array.isArray(sub.addons)) {
    for (const addon of sub.addons as { label?: string; price?: number; priceUsd?: number }[]) {
      if (addon.price && addon.label) {
        const addonAmt = isIndia ? addon.price : (addon.priceUsd ?? Math.round((addon.price / 83) * 100) / 100);
        addonItems.push({ description: addon.label, amount: addonAmt });
        addonsTotal += addonAmt;
      }
    }
  }

  const total = apcAmount + addonsTotal;
  const lineItems = [
    { description: "Article Processing Charge (APC)", amount: apcAmount },
    ...addonItems
  ] as unknown as Prisma.InputJsonValue;

  const invoice = await prisma.invoice.create({
    data: {
      id: `DRAFT-${sub.id}-${Date.now()}`,
      submissionId: sub.id,
      customerName: sub.authorName,
      customerEmail: sub.authorEmail,
      items: lineItems,
      subtotal: total,
      tax: 0,
      total,
      currency,
      status: "Pending"
    }
  });

  return { invoiceId: invoice.id, total, currency };
}

/** Sends the acceptance email, only once the submission is both accepted and paid. */
export async function sendAcceptanceIfPaid(submissionId: string): Promise<void> {
  const sub = await prisma.submission.findUnique({ where: { id: submissionId }, include: { journal: true } });
  if (!sub || sub.status !== "Accepted" || sub.paymentStatus !== "Paid") return;
  await sendAcceptedEmail(sub.authorEmail, sub.authorName, sub.title, sub.id, sub.journal?.name);
}

/** On accept: unpaid authors get the payment link; already-paid authors get the acceptance. */
export async function handleAcceptance(submissionId: string): Promise<void> {
  const sub = await prisma.submission.findUnique({ where: { id: submissionId }, include: { journal: true } });
  if (!sub) return;
  if (sub.paymentStatus === "Paid") {
    if (!sub.productionStatus) {
      await prisma.submission.update({ where: { id: submissionId }, data: { productionStatus: "ReadyForPreparation" } });
    }
    await sendAcceptanceIfPaid(submissionId);
    return;
  }
  const existing = await prisma.invoice.findFirst({ where: { submissionId } });
  if (!existing) {
    await ensureDraftInvoiceForSubmission(submissionId); // creates the invoice and emails the link
    return;
  }
  await sendPaymentLinkEmail(
    sub.authorEmail,
    sub.authorName,
    sub.id,
    `${env.FRONTEND_URL}/pay/${sub.id}`,
    sub.journal?.name,
    sub.journal?.issn,
    sub.journal?.eIssn
  );
}

/** Creates a Draft APC invoice when a submission is accepted, if none exists yet. */
export async function ensureDraftInvoiceForSubmission(submissionId: string): Promise<void> {
  const existing = await prisma.invoice.findFirst({
    where: { submissionId },
    orderBy: { createdAt: "desc" }
  });
  if (existing) return;

  const sub = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!sub) return;

  const apc = await loadApcRates();
  const country = (sub.country ?? "").trim().toLowerCase();
  const isIndia = country === "india" || country === "in";
  const currency = isIndia ? "INR" : "USD";
  const apcAmount = apcAmountForCurrency(currency, apc);

  // Parse addons from submission — addons stored in INR, convert if USD
  let addonsTotal = 0;
  const addonItems: { description: string; amount: number }[] = [];
  if (sub.addons && Array.isArray(sub.addons)) {
    for (const addon of sub.addons as { label?: string; price?: number; priceUsd?: number; currency?: string }[]) {
      if (addon.price && addon.label) {
        const addonAmt = isIndia
          ? addon.price
          : (addon.priceUsd ?? Math.round((addon.price / 83) * 100) / 100);
        addonItems.push({ description: addon.label, amount: addonAmt });
        addonsTotal += addonAmt;
      }
    }
  }

  const total = apcAmount + addonsTotal;
  const lineItems = [
    { description: "Article Processing Charge (APC)", amount: apcAmount },
    ...addonItems
  ] as unknown as Prisma.InputJsonValue;

  await prisma.invoice.create({
    data: {
      id: `DRAFT-${sub.id}-${Date.now()}`,
      submissionId: sub.id,
      customerName: sub.authorName,
      customerEmail: sub.authorEmail,
      items: lineItems,
      subtotal: total,
      tax: 0,
      total,
      currency,
      status: "Pending"
    }
  });

  // Auto-send payment link email
  const paymentLink = `${env.FRONTEND_URL}/pay/${sub.id}`;
  const journalRec = await prisma.journal.findUnique({ where: { id: sub.journalId } }).catch(() => null);
  void sendPaymentLinkEmail(
    sub.authorEmail,
    sub.authorName,
    sub.id,
    paymentLink,
    journalRec?.name,
    journalRec?.issn,
    journalRec?.eIssn
  ).catch(() => { /* non-blocking */ });
}
