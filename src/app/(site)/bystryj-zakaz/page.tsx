import type { Metadata } from "next";
import Link from "next/link";
import { STRUCTURE_LIMITS } from "@/domain/quick-order";
import { STRUCTURE_TYPE } from "@/domain/labels";
import { PageHero } from "@/components/site/page-shell";
import { btnClass } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { QUICK_SERVICES } from "@/domain/quick-services";

export const metadata: Metadata = {
  title: "Быстрый заказ: КМ/КМД, эскиз, визуализация, смета, расчёт нагрузок",
  description: "Простые задачи проектирования с помощью нейросетей: КМ и КМД малых металлоконструкций, эскиз и 2D/3D-визуализация по описанию, проектно-сметная документация, расчёт нагрузок. Договор и оплата онлайн.",
};

const FLOW = [
  "Выберите вид работ",
  "Опишите задачу и приложите исходные данные: ТЗ, фото, эскизы",
  "Нейросеть готовит решение, инженер проверяет его",
  "Подпишите договор и согласия кодом из письма",
  "Оплатите по СБП (QR-код) или по счёту для организации",
  "Получите результат в личном кабинете",
];

export default async function QuickOrderLanding() {
  const user = await getSessionUser();
  const via = (target: string) => (user ? target : `/register?next=${encodeURIComponent(target)}`);
  const hrefFor = (type?: string) => via(`/cabinet/quick-orders/new${type ? `?type=${type}` : ""}`);
  const startHref = via("/cabinet/quick-orders");
  return (
    <>
      <PageHero eyebrow="Быстрый заказ" title="Простые задачи проектирования онлайн" lead="КМ и КМД малых металлоконструкций, эскизы и визуализации, сметы и расчёты нагрузок — нейросети ускоряют работу, инженер проверяет результат." />
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {QUICK_SERVICES.map((sv) => (
            <li key={sv.code} className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <p className="font-semibold">{sv.title}</p>
              <p className={`mt-1 text-xs ${sv.online ? "text-success-700" : "text-warning-700"}`}>{sv.online ? "Онлайн-мастер" : "Пилот: выполняет инженер"}</p>
              <p className="mt-3 flex-1 text-sm text-muted">{sv.summary}</p>
              <Link href={via(`/cabinet/quick-orders/service/${sv.code}`)} className={`${btnClass("secondary", "sm")} mt-4 self-start`}>
                Подробнее и заказать
              </Link>
            </li>
          ))}
        </ul>
        <h2 className="mt-12 mb-4 text-lg font-semibold">КМ, КМД малых конструкций — онлайн-мастер</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Object.entries(STRUCTURE_LIMITS).map(([k, v]) => (
            <Link key={k} href={hrefFor(k)} className="rounded-[var(--radius-card)] border border-line bg-surface p-5 transition hover:border-accent-500">
              <p className="font-semibold">{STRUCTURE_TYPE[k]}</p>
              <p className="mt-1 text-xs text-muted">
                до {v.maxLength}×{v.maxWidth} м
              </p>
              <p className="mt-3 text-sm">от {v.min.toLocaleString("ru-RU")} ₽</p>
            </Link>
          ))}
        </div>
        <div className="mt-12 grid gap-10 lg:grid-cols-2">
          <ol className="space-y-3">
            {FLOW.map((f, i) => (
              <li key={f} className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-600 font-mono text-xs text-white">{i + 1}</span>
                <span className="pt-0.5">{f}</span>
              </li>
            ))}
          </ol>
          <div className="rounded-[var(--radius-card)] border border-line bg-surface p-6">
            <p className="text-sm text-warning-700">◷ Сервис работает в пилотном режиме: нейросети подключаются поэтапно, пока часть задач выполняет инженер.</p>
            <p className="mt-3 text-sm text-muted">Для оформления заказа нужен личный кабинет — регистрация занимает минуту.</p>
            <Link href={startHref} className={`${btnClass("signal", "lg")} mt-5`}>
              Начать быстрый заказ
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
