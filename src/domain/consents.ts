// Документы, на которые пользователь даёт согласие. Меняется текст документа — меняется CONSENT_VERSION,
// и в таблице Consent видно, какую редакцию принял каждый пользователь.

export const CONSENT_VERSION = "2026-12-09";

export type ConsentKind = "pd" | "pep" | "offer";

export const CONSENT_DOCS: Record<ConsentKind, { href: string; label: string }> = {
  pd: { href: "/consent", label: "обработку персональных данных" },
  pep: { href: "/pep", label: "соглашение об использовании простой электронной подписи" },
  offer: { href: "/offer", label: "условия оферты на оказание услуг «Быстрый заказ»" },
};
