import { describe, expect, it } from "vitest";
import { numberToWords, rublesInWords } from "@/domain/money-words";
import { gostPaymentString } from "@/domain/payment-qr";
import { contractMonthDate, lastMonths, monthKey, monthLabel, monthRange, projectMonthDate } from "@/domain/months";
import { mapInvoiceStatus, mapQrStatus } from "@/lib/payments/tbank-business";
import { invoiceAmount } from "@/services/invoices";

describe("сумма прописью", () => {
  it("склоняет рубли, тысячи и копейки", () => {
    expect(rublesInWords(1)).toBe("один рубль 00 копеек");
    expect(rublesInWords(2)).toBe("два рубля 00 копеек");
    expect(rublesInWords(11)).toBe("одиннадцать рублей 00 копеек");
    expect(rublesInWords(2001)).toBe("две тысячи один рубль 00 копеек");
    expect(rublesInWords(120000)).toBe("сто двадцать тысяч рублей 00 копеек");
    expect(rublesInWords(150000.5)).toBe("сто пятьдесят тысяч рублей 50 копеек");
    expect(numberToWords(1234567)).toBe("один миллион двести тридцать четыре тысячи пятьсот шестьдесят семь");
  });
});

describe("месяцы", () => {
  it("считает месяц по московскому времени", () => {
    // 31 октября 22:30 UTC — уже 1 ноября в Москве
    expect(monthKey(new Date("2026-10-31T22:30:00Z"))).toBe("2026-11");
    expect(monthLabel("2026-10")).toBe("Октябрь 2026");
    expect(monthRange("2026-10").from.toISOString()).toBe("2026-09-30T21:00:00.000Z");
    expect(lastMonths(3, new Date("2026-01-15T10:00:00Z"))).toEqual(["2026-01", "2025-12", "2025-11"]);
  });
  it("относит проект к месяцу подписания договора, иначе — к созданию", () => {
    const createdAt = new Date("2026-11-05T10:00:00Z");
    expect(monthKey(projectMonthDate({ createdAt, contracts: [{ signedAt: new Date("2026-10-01T09:00:00Z"), accountingMonth: null }] }))).toBe("2026-10");
    expect(monthKey(projectMonthDate({ createdAt, contracts: [{ signedAt: null, accountingMonth: null }] }))).toBe("2026-11");
  });
  it("переносит договор и проект на выбранный месяц учёта", () => {
    const createdAt = new Date("2026-11-05T10:00:00Z");
    const signedAt = new Date("2026-11-18T10:00:00Z");
    expect(monthKey(contractMonthDate({ signedAt, accountingMonth: "2026-12" })!)).toBe("2026-12");
    expect(monthKey(projectMonthDate({ createdAt, contracts: [{ signedAt, accountingMonth: "2026-12" }] }))).toBe("2026-12");
    // без подписания перенос не действует — проект по дате создания
    expect(monthKey(projectMonthDate({ createdAt, contracts: [{ signedAt: null, accountingMonth: "2026-12" }] }))).toBe("2026-11");
  });
});

describe("оплата по счёту и СБП", () => {
  it("QR по ГОСТ Р 56042: сумма в копейках, без символа-разделителя в значениях", () => {
    const s = gostPaymentString({ name: "ИП Левонидских Е.О.", account: "40802810200001244202", bankName: "АО «ТБанк»", bik: "044525974", corrAccount: "30101810145250000974", inn: "481303880005" }, 60000.5, "Предоплата | по договору");
    expect(s.startsWith("ST00012|Name=ИП Левонидских Е.О.|PersonalAcc=40802810200001244202|")).toBe(true);
    expect(s).toContain("|Sum=6000050|");
    expect(s.endsWith("|Purpose=Предоплата по договору")).toBe(true);
  });
  it("сумма счёта: предоплата — половина, окончательный — остаток", () => {
    expect(invoiceAmount("prepay", 120000, 0, null)).toBe(60000);
    expect(invoiceAmount("final", 120000, 60000, null)).toBe(60000);
    expect(invoiceAmount("final", 120000, 120000, null)).toBe(0);
    expect(invoiceAmount("custom", 120000, 0, 15000.555)).toBe(15000.56);
  });
  it("статусы Т-Бизнеса", () => {
    expect(mapInvoiceStatus("EXECUTED")).toBe("paid");
    expect(mapInvoiceStatus("SUBMITTED")).toBe("pending");
    expect(mapQrStatus("Paid")).toBe("paid");
    expect(mapQrStatus("Expired")).toBe("cancelled");
    expect(mapQrStatus("Failed")).toBe("failed");
    expect(mapQrStatus("Ready")).toBe("pending");
  });
});

describe("ЭДО СБИС: стороны документа", () => {
  it("организация — СвЮЛ с КПП, ИП — СвФЛ с ФИО", async () => {
    const { sbisParty } = await import("@/lib/edo/sbis");
    const { fioFrom } = await import("@/services/edo");
    expect(sbisParty({ inn: "4800000003", kpp: "480001001", name: "ООО «Ромашка»" })).toEqual({ СвЮЛ: { ИНН: "4800000003", КПП: "480001001", Название: "ООО «Ромашка»" } });
    expect(fioFrom("индивидуальный предприниматель Левонидских Евгений Олегович")).toEqual({ last: "Левонидских", first: "Евгений", middle: "Олегович" });
    expect(sbisParty({ inn: "481303880005", name: "ИП", fio: fioFrom("ИП Левонидских Евгений Олегович") })).toEqual({ СвФЛ: { ИНН: "481303880005", Фамилия: "Левонидских", Имя: "Евгений", Отчество: "Олегович" } });
  });
});

describe("финансы директора", () => {
  it("ноябрь из таблицы учёта: руководитель 10% (не менее 50 000), менеджер 30 000 + 3%, налог 8%, прибыль", async () => {
    const { computeFinance } = await import("@/domain/finance");
    const r = computeFinance({ revenue: 635000, designers: 330000, managerBases: [635000], sro: 0, ads: 5000, adsPlatforms: 45000, other: 37985 });
    expect([r.pm, r.managers, r.tax, r.profit]).toEqual([63500, 49050, 50800, 53665]);
    // Мало выручки — руководитель получает минимум 50 000; редакции не входят в базу менеджера
    expect(computeFinance({ revenue: 100000, designers: 0, managerBases: [0], sro: 0, ads: 0, adsPlatforms: 0, other: 0 })).toMatchObject({ pm: 50000, managers: 30000, tax: 8000 });
  });
});

describe("реквизиты в две колонки из текста Word", () => {
  it("строки с табуляцией делятся на колонки, строки с отступом — продолжение правой", async () => {
    const { tabColumns, normalizeNewlines } = await import("@/lib/doc-markup");
    const block = normalizeNewlines("ЗАКАЗЧИК:\t\t\t\t\t\tИСПОЛНИТЕЛЬ: \r\nИП Будницкий Г.Е.\t        ИП Левонидских Е.О.\r\nР/с: 40802810920001149347\r\nТел. 8-928-043-22-20\t      Адрес: 398001, г. Липецк,\r\n                                      ул. 8 Марта 17/2");
    expect(tabColumns(block)).toEqual([
      ["ЗАКАЗЧИК:", "ИСПОЛНИТЕЛЬ:"],
      ["ИП Будницкий Г.Е.", "ИП Левонидских Е.О."],
      ["Р/с: 40802810920001149347", ""],
      ["Тел. 8-928-043-22-20", "Адрес: 398001, г. Липецк,"],
      ["", "ул. 8 Марта 17/2"],
    ]);
    expect(tabColumns("Обычный абзац\tс одной табуляцией")).toBeNull();
  });
});

describe("разбор номеров спецификаций из таблицы", async () => {
  const { parseSpec } = await import("../scripts/link-specs");
  it("номер договора и № спецификации в разных написаниях", () => {
    expect(parseSpec("Д-525 спец2")).toEqual({ base: "Д-525", n: 2 });
    expect(parseSpec("Д-466 спец №5")).toEqual({ base: "Д-466", n: 5 });
    expect(parseSpec("Д-460 спец№3")).toEqual({ base: "Д-460", n: 3 });
    expect(parseSpec("Д-спец 3 · ООО Ромашка")).toEqual({ base: null, n: 3 });
    expect(parseSpec("Д-530")).toBeNull();
  });
});

describe("лист «Проекты»: финансовые годы июнь–май", async () => {
  const { parseSheet, fieldOf } = await import("../scripts/import-finance-sheet");
  it("строки листа → статьи, год блока по порядку, суммирование «прочих»", () => {
    expect(fieldOf("З/П  Руководитель 2")).toBe("pm");
    expect(fieldOf("З/П фрилансерам")).toBe("designers");
    expect(fieldOf("Налог/СРО")).toBe("tax");
    expect(fieldOf("Прибыль Каждому")).toBeNull();
    const csv = `"EvoTech\n 2021-2022",Июнь,Июль,Август,Сентябрь,Октябрь,Ноябрь,Декабрь,Январь,Февраль,Март,Апрель,Май,Итог\nВыручка,100,,,,,,,,,,,"12 000",\nАренда,10,,,,,,,,,,,,\nИнтернет,5,,,,,,,,,,,,\n"EvoTech\n 2021-2022",Июнь\nВыручка,7`;
    const m = parseSheet(csv);
    expect(m[0]).toMatchObject({ month: "2021-06", revenue: 100, other: 15 });
    expect(m[11]).toMatchObject({ month: "2022-05", revenue: 12000 });
    expect(m[12]).toMatchObject({ month: "2022-06", revenue: 7 }); // повторная подпись года — следующий блок
  });
});

describe("проектировщику не видны договорные и финансовые файлы", async () => {
  const { isCommercialFile } = await import("@/domain/files");
  it("договор и документы вне этапа — скрыты; результаты этапов и исходные данные — видны", () => {
    expect(isCommercialFile({ category: "CONTRACT", stageCode: null, stageVersionId: null })).toBe(true);
    expect(isCommercialFile({ category: "DOCUMENT", stageCode: null, stageVersionId: null })).toBe(true); // счёт, акт, УПД, КП
    expect(isCommercialFile({ category: "DOCUMENT", stageCode: "delivery", stageVersionId: "v1" })).toBe(false); // выдача документации
    expect(isCommercialFile({ category: "TZ", stageCode: null, stageVersionId: null })).toBe(false);
    expect(isCommercialFile({ category: "DRAWING", stageCode: null, stageVersionId: null })).toBe(false);
  });
});

describe("сквозная нумерация договоров, как в таблице учёта", async () => {
  const { contractSeq } = await import("@/services/contracts");
  it("номер договора — число; спецификации и старый формат не участвуют", () => {
    expect(contractSeq("540")).toBe(540);
    expect(contractSeq("Д-525")).toBe(525); // импорт из таблицы
    expect(contractSeq("Д-2026-0006")).toBeNull(); // старый автономер
    expect(contractSeq("Д-525 спец2")).toBeNull();
    expect(contractSeq("535(2)")).toBeNull();
  });
});

describe("ИНН плательщика в счёте быстрого заказа", () => {
  it("принимает 10 и 12 цифр, отклоняет прочее", async () => {
    const { isInn } = await import("@/services/invoices");
    expect(isInn("4813038800")).toBe(true);
    expect(isInn("481303880005")).toBe(true);
    expect(isInn("48130388")).toBe(false);
    expect(isInn("48130388000a")).toBe(false);
  });
});
