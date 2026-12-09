import { db } from "@/lib/db";
import { CONSENT_VERSION, type ConsentKind } from "@/domain/consents";

/** Фиксация согласий: вид, редакция документа, пользователь/заявка/договор, IP и браузер. */
export async function recordConsents(
  kinds: ConsentKind[],
  at: { userId?: string | null; leadId?: string | null; contractId?: string | null; ip?: string | null; userAgent?: string | null },
) {
  await db.consent.createMany({
    data: kinds.map((kind) => ({
      kind,
      version: CONSENT_VERSION,
      userId: at.userId ?? null,
      leadId: at.leadId ?? null,
      contractId: at.contractId ?? null,
      ip: at.ip ?? null,
      userAgent: at.userAgent?.slice(0, 500) ?? null,
    })),
  });
}
