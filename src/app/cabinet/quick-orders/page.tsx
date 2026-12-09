import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { QUICK_ORDER_STATUS, STRUCTURE_TYPE } from "@/domain/labels";
import { quickOrderScope } from "@/services/scope";
import { QUICK_SERVICES } from "@/domain/quick-services";
import { Badge, Card, EmptyState, fmtDate, LinkButton, PageHeader, rub, StatusBadge, Table } from "@/components/ui";

export default async function QuickOrdersPage() {
  const user = await requireUser(["quick_orders.create", "quick_orders.view_all"]);
  const orders = await db.quickOrder.findMany({ where: quickOrderScope(user), include: { customer: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  return (
    <>
      <PageHeader
        title="Быстрые заказы"
        subtitle="Простые задачи проектирования с помощью нейросетей — выберите вид работ"
      />
      <ul className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {QUICK_SERVICES.map((s) => (
          <li key={s.code} className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">{s.title}</h2>
              {s.online ? <Badge tone="success">Онлайн-мастер</Badge> : <Badge tone="warning">Пилот: выполняет инженер</Badge>}
            </div>
            <p className="mb-4 flex-1 text-sm text-muted">{s.summary}</p>
            <LinkButton href={`/cabinet/quick-orders/service/${s.code}`} variant="secondary" size="sm" className="self-start">
              Подробнее и заказать
            </LinkButton>
          </li>
        ))}
      </ul>
      <Card title={user.role === "CUSTOMER" ? "Мои заказы" : "Заказы"}>
        {orders.length === 0 ? (
          <EmptyState title="Заказов пока нет" text="Выберите вид работ выше — онлайн-мастер или задание инженеру." />
        ) : (
          <Table head={["№", "Конструкция", ...(user.role === "CUSTOMER" ? [] : ["Заказчик"]), "Стоимость", "Статус", "Создан"]}>
            {orders.map((o) => {
              const p = o.params as { length: number; width: number };
              return (
                <tr key={o.id}>
                  <td className="font-mono text-muted">{o.number}</td>
                  <td>
                    <Link href={`/cabinet/quick-orders/${o.id}`} className="font-medium hover:text-accent-700">
                      {STRUCTURE_TYPE[o.structureType]} {p.length}×{p.width} м
                    </Link>
                  </td>
                  {user.role !== "CUSTOMER" && <td>{o.customer.name}</td>}
                  <td>{rub(o.price)}</td>
                  <td>
                    <StatusBadge map={QUICK_ORDER_STATUS} value={o.status} />
                  </td>
                  <td className="text-muted">{fmtDate(o.createdAt)}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
