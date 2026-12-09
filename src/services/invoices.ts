import type { Payment, PaymentStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { logger } from "@/lib/logger";
import { randomToken } from "@/lib/crypto";
import { NotFoundError, UserError } from "@/lib/errors";
import type { SessionUser } from "@/lib/auth";
import { invoicePdf } from "@/lib/invoice-pdf";
import { tbankBusiness, type BankPaymentState } from "@/lib/payments/tbank-business";
import { can, ForbiddenError } from "@/domain/rbac";
import { canApplyPaymentStatus } from "@/domain/tbank";
import { companyRequisites } from "./contracts";
import { saveGenerated } from "./files";

// Оплата по договору проекта: счёт (Т-Бизнес или собственный PDF с QR по ГОСТ) и QR-ссылка СБП.
// Предоплата 50% и окончательный расчёт — по условиям договора подряда компании.

export type InvoiceKind = "prepay" | "final" | "custom";
export type InvoiceMethod = "invoice" | "sbp";
export const BANK_PROVIDERS = ["tbank-invoice", "tbank-sbp"] as const;

const KIND_LABEL: Record<InvoiceKind, string> = { prepay: "Предоплата 50%", final: "Окончательный расчёт", custom: "Оплата" };
const QR_TTL_DAYS = 10;
const DUE_DAYS = 5;

export function canIssueInvoices(user: SessionUser) {
  return can(user.role, "contracts.manage") || can(user.role, "projects.manage");
}

const toDateStr = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
const rub = (kop: number) => (kop / 100).toLocaleString("ru-RU");

/** Сумма к выставлению: предоплата — половина договора, окончательный расчёт — остаток после оплаченных счетов. */
export function invoiceAmount(kind: InvoiceKind, contractAmount: number, paidRub: number, custom: number | null): number {
  if (kind === "prepay") return Math.round(contractAmount / 2);
  if (kind === "final") return Math.max(0, contractAmount - paidRub);
  return Math.round((custom ?? 0) * 100) / 100;
}

/** Покупатель в счёте: организация заказчика (наименование и адрес из формы счёта сохраняются в её карточку), а не контактное лицо. */
async function payerCompany(customer: { name: string; companyId: string | null; company: { name: string; inn: string | null; kpp: string | null; legalAddress: string | null } | null }, input: { name?: string; address?: string }) {
  const c = customer.company;
  const data = { name: input.name?.trim() || c?.name || customer.name, legalAddress: input.address?.trim() || c?.legalAddress || null };
  if (customer.companyId) await db.company.update({ where: { id: customer.companyId }, data });
  return { ...data, inn: c?.inn ?? null, kpp: c?.kpp ?? null };
}

export async function issueContractPayment(user: SessionUser, input: { contractId: string; kind: InvoiceKind; method: InvoiceMethod; amount?: number | null; payerName?: string; payerAddress?: string }) {
  if (!canIssueInvoices(user)) throw new ForbiddenError("Выставлять счета может менеджер, руководитель проекта или директор");
  const contract = await db.contract.findUnique({
    where: { id: input.contractId },
    include: { payments: true, project: { select: { id: true, number: true, title: true } }, lead: { select: { title: true, companyName: true } } },
  });
  if (!contract) throw new NotFoundError("Договор");
  if (contract.status === "CANCELLED") throw new UserError("Договор аннулирован");
  if (contract.quickOrderId) throw new UserError("Быстрый заказ оплачивается заказчиком из карточки заказа");
  const customer = await db.user.findUniqueOrThrow({ where: { id: contract.customerId }, include: { company: true } });

  const paidRub = contract.payments.filter((p) => p.status === "paid").reduce((s, p) => s + p.amount, 0) / 100;
  const amount = invoiceAmount(input.kind, contract.amount, paidRub, input.amount ?? null);
  if (!(amount > 0)) throw new UserError(input.kind === "final" ? "Договор уже оплачен полностью" : "Укажите сумму", { amount: "Укажите сумму" });
  if (paidRub + amount > contract.amount * 1.0001 && input.kind !== "custom") throw new UserError("Сумма превышает остаток по договору");

  const r = await companyRequisites();
  const subject = contract.project?.title ?? contract.lead?.title ?? "проектные работы";
  const purpose = `${KIND_LABEL[input.kind]} по договору подряда № ${contract.number} (${subject}). НДС не облагается`;
  const bank = tbankBusiness();
  const provider = input.method === "sbp" ? "tbank-sbp" : "tbank-invoice";
  if (input.method === "sbp" && bank.name === "tbank-business-mock") {
    throw new UserError("QR-ссылка СБП выставляется через Т-Бизнес — подключите токен T-API. Сейчас используйте счёт: в нём есть QR-код для оплаты по реквизитам.");
  }
  const orderId = `INV-${contract.number}-${randomToken(4)}`;
  const payment = await db.payment.create({
    data: {
      orderId,
      idempotencyKey: `${contract.id}:${orderId}`,
      provider,
      kind: input.kind,
      amount: Math.round(amount * 100),
      description: purpose,
      testMode: bank.testMode,
      contractId: contract.id,
      projectId: contract.project?.id ?? null,
      payerId: customer.id,
    },
  });

  try {
    if (input.method === "invoice") {
      const due = new Date(Date.now() + DUE_DAYS * 86400_000);
      const company = await payerCompany(customer, { name: input.payerName, address: input.payerAddress });
      // Т-Бизнес печатает «Покупатель: <name>, ИНН, КПП» — адреса в API нет, поэтому он идёт в наименование
      const payer = { name: [company.name, company.legalAddress].filter(Boolean).join(", "), inn: company.inn ?? undefined, kpp: company.kpp ?? undefined };
      const res = await bank.createInvoice({
        invoiceNumber: String(payment.number),
        dueDate: toDateStr(due),
        accountNumber: r.account || undefined,
        payer,
        items: [{ name: `${KIND_LABEL[input.kind]}: ${subject} (договор № ${contract.number})`, price: amount, amount: 1, unit: "усл." }],
        email: customer.email,
        purpose,
      });
      // PDF банка (ссылка живёт 10 дней) сохраняем в хранилище; без него — собственный счёт по реквизитам
      const pdf =
        (res.pdfUrl ? await bank.downloadPdf(res.pdfUrl) : null) ??
        (await invoicePdf({
          number: payment.number,
          date: new Date(),
          requisites: r,
          payer: { name: company.name, inn: payer.inn, kpp: payer.kpp, address: company.legalAddress },
          basis: `Договор подряда № ${contract.number}`,
          items: [{ name: `${KIND_LABEL[input.kind]}: ${subject}`, qty: 1, unit: "усл.", price: amount }],
          purpose,
        }));
      const file = await saveGenerated(pdf, `Счёт_${payment.number}_${contract.number}.pdf`, "application/pdf", { projectId: contract.project?.id ?? null, leadId: contract.project ? null : contract.leadId, category: "DOCUMENT" }, user.id);
      await db.payment.update({
        where: { id: payment.id },
        data: { providerPaymentId: bank.name === "tbank-business" ? res.invoiceId : null, paymentUrl: res.incomingInvoiceUrl, fileId: file.id, expiresAt: due },
      });
    } else {
      const res = await bank.createQr({ sum: amount, purpose, accountNumber: r.account, ttlDays: QR_TTL_DAYS, redirectUrl: `${env.APP_URL}/cabinet/contracts/${contract.id}` });
      await db.payment.update({
        where: { id: payment.id },
        data: { providerPaymentId: res.qrId, paymentUrl: res.paymentUrl, qrImage: res.image, expiresAt: new Date(Date.now() + QR_TTL_DAYS * 86400_000) },
      });
    }
  } catch (err) {
    await db.payment.update({ where: { id: payment.id }, data: { status: "failed", errorMessage: err instanceof Error ? err.message.slice(0, 300) : "error" } });
    logger.error("invoice.issue_failed", { orderId, err });
    throw new UserError(err instanceof Error && err.message.startsWith("Т-Бизнес") ? err.message : "Не удалось выставить счёт. Попробуйте позже.");
  }

  await audit({ actorId: user.id, action: "payment.create", entityType: "Payment", entityId: payment.id, projectId: contract.project?.id, meta: { orderId, kind: input.kind, method: input.method, amount, provider: bank.name } });
  await notify(
    [customer.id],
    "payment.invoice",
    input.method === "sbp" ? `QR-код для оплаты по договору ${contract.number}` : `Счёт № ${payment.number} по договору ${contract.number}`,
    `${KIND_LABEL[input.kind]}: ${amount.toLocaleString("ru-RU")} ₽. ${input.method === "sbp" ? `Оплата по СБП, ссылка действует ${QR_TTL_DAYS} дней.` : `Оплатить в течение ${DUE_DAYS} рабочих дней.`}`,
    `/cabinet/contracts/${contract.id}`,
  );
  return payment;
}

/**
 * Зачисление платежа (из банка или вручную): статус paid, событие, уведомления.
 * Идемпотентно: повторный вызов по уже оплаченному платежу ничего не меняет.
 */
export async function applyPaymentState(payment: Payment, next: PaymentStatus, source: string, actorId: string | null = null): Promise<boolean> {
  const eventKey = `${payment.provider}:${payment.providerPaymentId ?? payment.id}:${next}`;
  const changed = await db.$transaction(async (tx) => {
    if (await tx.paymentEvent.findUnique({ where: { eventKey } })) return false;
    const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (!canApplyPaymentStatus(current.status, next)) return false;
    await tx.paymentEvent.create({ data: { paymentId: payment.id, eventKey, status: next, payload: { source } } });
    await tx.payment.update({ where: { id: payment.id }, data: { status: next, ...(next === "paid" ? { paidAt: new Date() } : {}) } });
    if (next === "paid" && current.quickOrderId) await tx.quickOrder.update({ where: { id: current.quickOrderId }, data: { status: "PAID" } });
    return true;
  });
  if (!changed) return false;
  await audit({ actorId, action: "payment.status", entityType: "Payment", entityId: payment.id, projectId: payment.projectId, meta: { from: payment.status, to: next, source } });
  if (next === "paid") {
    const link = payment.quickOrderId ? `/cabinet/quick-orders/${payment.quickOrderId}` : payment.contractId ? `/cabinet/contracts/${payment.contractId}` : "/cabinet/payments";
    await notify([payment.payerId], "payment.completed", "Оплата получена", `Платёж на ${rub(payment.amount)} ₽ зачислен. Спасибо!`, link);
    if (payment.projectId) {
      const p = await db.project.findUnique({ where: { id: payment.projectId }, select: { number: true, managerId: true, salesManagerId: true } });
      await notify([p?.managerId, p?.salesManagerId], "payment.completed", `Оплата по проекту №${p?.number}`, `${payment.description}: ${rub(payment.amount)} ₽ зачислено.`, link, { exceptUserId: actorId ?? undefined });
    }
    if (payment.quickOrderId) {
      const { startPackageGeneration } = await import("./quick-orders");
      await startPackageGeneration(payment.quickOrderId);
    }
  }
  return true;
}

const STATE_TO_STATUS: Record<BankPaymentState, PaymentStatus> = { pending: "pending", paid: "paid", cancelled: "cancelled", failed: "failed" };

/** Сверка ожидающих счетов и QR с банком (воркер, раз в 5 минут). Возвращает число изменённых платежей. */
export async function syncBankPayments(): Promise<number> {
  const bank = tbankBusiness();
  const pending = await db.payment.findMany({ where: { status: "pending", provider: { in: [...BANK_PROVIDERS] } }, orderBy: { createdAt: "asc" }, take: 100 });
  let changed = 0;
  for (const p of pending) {
    try {
      let state: BankPaymentState = "pending";
      if (p.providerPaymentId && bank.name === "tbank-business") {
        state = p.provider === "tbank-sbp" ? await bank.qrState(p.providerPaymentId) : await bank.invoiceState(p.providerPaymentId);
      }
      // Истёкшая QR-ссылка без оплаты закрывается
      if (state === "pending" && p.provider === "tbank-sbp" && p.expiresAt && p.expiresAt < new Date()) state = "cancelled";
      if (state !== "pending" && (await applyPaymentState(p, STATE_TO_STATUS[state], "bank-sync"))) changed++;
    } catch (err) {
      logger.warn("invoice.sync_failed", { paymentId: p.id, err });
    }
  }
  return changed;
}

/** Ручная отметка оплаты — платёж пришёл на расчётный счёт, а счёт выставлен без Т-Бизнеса (или оплачен иначе). */
export async function markPaidManually(user: SessionUser, paymentId: string, comment: string) {
  if (!canIssueInvoices(user)) throw new ForbiddenError();
  if (comment.trim().length < 3) throw new UserError("Укажите основание: номер платёжного поручения или дату поступления");
  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new NotFoundError("Платёж");
  if (payment.status !== "pending") throw new UserError("Платёж уже обработан");
  await applyPaymentState(payment, "paid", `manual: ${comment}`, user.id);
  await audit({ actorId: user.id, action: "payment.manual", entityType: "Payment", entityId: payment.id, projectId: payment.projectId, meta: { comment } });
}

/** Отмена неоплаченного счёта или QR в кабинете (в банке ссылка истечёт сама). */
export async function cancelInvoice(user: SessionUser, paymentId: string) {
  if (!canIssueInvoices(user)) throw new ForbiddenError();
  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new NotFoundError("Платёж");
  if (payment.status !== "pending") throw new UserError("Отменить можно только неоплаченный счёт");
  await applyPaymentState(payment, "cancelled", "manual-cancel", user.id);
}

/** ИНН: 10 цифр (организация) или 12 (ИП, физлицо). */
export const isInn = (v: string) => /^(\d{10}|\d{12})$/.test(v);

/**
 * Счёт по быстрому заказу: заказчик сам вписывает реквизиты плательщика, сумма — стоимость заказа.
 * Доступен после подтверждения договора; повторный запрос с теми же реквизитами возвращает действующий счёт.
 */
export async function issueQuickOrderInvoice(user: SessionUser, input: { quickOrderId: string; payerName: string; payerInn: string; payerKpp?: string; payerAddress: string }) {
  const qo = await db.quickOrder.findUnique({
    where: { id: input.quickOrderId },
    include: { contract: { include: { acceptances: { include: { version: true } } } }, payments: true },
  });
  if (!qo) throw new NotFoundError("Заказ");
  if (qo.customerId !== user.id) throw new ForbiddenError("Счёт может запросить только заказчик");
  const { canPay } = await import("@/domain/access");
  const accepted = qo.contract?.acceptances.map((a) => a.version.version).sort((a, b) => b - a)[0] ?? null;
  const gate = canPay({ contractStatus: qo.contract?.status ?? null, acceptedVersion: accepted, currentVersion: qo.contract?.currentVersion ?? null, alreadyPaid: qo.payments.some((p) => p.status === "paid") });
  if (!gate.ok) throw new UserError(gate.reasons.join(". "));
  if (!qo.price) throw new UserError("Стоимость заказа не определена");

  const name = input.payerName.trim();
  const inn = input.payerInn.replace(/\s/g, "");
  const kpp = input.payerKpp?.replace(/\s/g, "") || undefined;
  const address = input.payerAddress.trim();
  const errors: Record<string, string> = {};
  if (name.length < 3) errors.payerName = "Укажите наименование плательщика";
  if (!isInn(inn)) errors.payerInn = "ИНН — 10 или 12 цифр";
  if (kpp && !/^\d{9}$/.test(kpp)) errors.payerKpp = "КПП — 9 цифр";
  if (address.length < 5) errors.payerAddress = "Укажите юридический адрес";
  if (Object.keys(errors).length) throw new UserError("Проверьте реквизиты", errors);

  const amountKop = qo.price * 100;
  const contract = qo.contract!;
  const reusable = qo.payments.find((p) => p.status === "pending" && p.provider === "tbank-invoice" && p.amount === amountKop && p.fileId && p.expiresAt && p.expiresAt > new Date() && p.description.includes(`ИНН ${inn}`));
  if (reusable) return reusable;

  const r = await companyRequisites();
  const subject = `быстрый заказ № ${qo.number}`;
  const purpose = `Оплата по договору-оферте № ${contract.number}, ${subject}, плательщик ИНН ${inn}. НДС не облагается`;
  const bank = tbankBusiness();
  const orderId = `QI${qo.number}-${randomToken(4)}`;
  const payment = await db.payment.create({
    data: { orderId, idempotencyKey: `${qo.id}:${orderId}`, provider: "tbank-invoice", kind: "quick_order", amount: amountKop, description: purpose, testMode: bank.testMode, contractId: contract.id, quickOrderId: qo.id, payerId: user.id },
  });
  try {
    const due = new Date(Date.now() + DUE_DAYS * 86400_000);
    const items = [{ name: `Проектные работы: ${subject} (договор № ${contract.number})`, price: qo.price, amount: 1, unit: "усл." }];
    // Т-Бизнес печатает «Покупатель: <name>, ИНН, КПП» — адреса в API нет, поэтому он идёт в наименование
    const res = await bank.createInvoice({ invoiceNumber: String(payment.number), dueDate: toDateStr(due), accountNumber: r.account || undefined, payer: { name: `${name}, ${address}`, inn, kpp }, items, email: user.email, purpose });
    const pdf =
      (res.pdfUrl ? await bank.downloadPdf(res.pdfUrl) : null) ??
      (await invoicePdf({ number: payment.number, date: new Date(), requisites: r, payer: { name, inn, kpp, address }, basis: `Договор-оферта № ${contract.number}`, items: [{ name: items[0].name, qty: 1, unit: "усл.", price: qo.price }], purpose }));
    const file = await saveGenerated(pdf, `Счёт_${payment.number}_${contract.number}.pdf`, "application/pdf", { quickOrderId: qo.id, category: "DOCUMENT" }, user.id);
    const saved = await db.payment.update({
      where: { id: payment.id },
      data: { providerPaymentId: bank.name === "tbank-business" ? res.invoiceId : null, paymentUrl: res.incomingInvoiceUrl, fileId: file.id, expiresAt: due },
    });
    await audit({ actorId: user.id, action: "payment.create", entityType: "Payment", entityId: payment.id, meta: { orderId, method: "invoice", amount: qo.price, provider: bank.name } });
    return saved;
  } catch (err) {
    await db.payment.update({ where: { id: payment.id }, data: { status: "failed", errorMessage: err instanceof Error ? err.message.slice(0, 300) : "error" } });
    logger.error("invoice.quick_failed", { orderId, err });
    throw new UserError("Не удалось выставить счёт. Попробуйте позже — заказ сохранён.");
  }
}
