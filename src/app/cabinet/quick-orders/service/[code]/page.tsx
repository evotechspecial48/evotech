import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/domain/rbac";
import { quickService, STEP_BY } from "@/domain/quick-services";
import { createLeadAction } from "@/app/actions/cabinet";
import { ActionForm, FieldError, SubmitButton } from "@/components/client";
import { Alert, Badge, Card, fieldClass, LinkButton, PageHeader } from "@/components/ui";

export default async function QuickServicePage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser(["quick_orders.create", "quick_orders.view_all"]);
  const s = quickService((await params).code);
  if (!s) notFound();
  const canOrder = user.role === "CUSTOMER" && can(user.role, "leads.create");
  return (
    <>
      <PageHeader title={s.title} subtitle={s.summary} back={{ href: "/cabinet/quick-orders", label: "К быстрым заказам" }} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Что нужно от вас">
          <List items={s.inputs} />
        </Card>
        <Card title="Что вы получите">
          <List items={s.outputs} />
        </Card>
        <Card title="Как выполняется" className="lg:col-span-2">
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {s.steps.map((st, i) => (
              <li key={st.title} className="flex items-start gap-3 text-sm">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-steel-100 font-mono text-xs">{i + 1}</span>
                <span className="min-w-0">
                  {st.title}
                  <Badge tone={st.by === "ai" ? "progress" : st.by === "engineer" ? "info" : "neutral"} className="ml-2">
                    {STEP_BY[st.by]}
                  </Badge>
                </span>
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Заказать" className="lg:col-span-2">
          {s.online ? (
            can(user.role, "quick_orders.create") ? (
              <LinkButton href={s.online} variant="signal">
                Открыть онлайн-мастер
              </LinkButton>
            ) : (
              <p className="text-sm text-muted">Заказ оформляет заказчик в онлайн-мастере.</p>
            )
          ) : (
            <>
              <Alert tone="info">Нейросеть для этого вида работ подключается. Сейчас задание выполняет инженер: опишите задачу — менеджер свяжется с вами, файлы приложите на странице заявки.</Alert>
              {canOrder ? (
                <ActionForm action={createLeadAction} className="mt-4 grid gap-4">
                  <input type="hidden" name="objectType" value={`Быстрый заказ: ${s.title}`} />
                  <div>
                    <label htmlFor="title" className="mb-1 block text-sm font-medium text-ink-soft">
                      Объект *
                    </label>
                    <input id="title" name="title" required minLength={3} maxLength={200} className={fieldClass} />
                    <FieldError name="title" />
                  </div>
                  <div>
                    <label htmlFor="description" className="mb-1 block text-sm font-medium text-ink-soft">
                      Описание задачи
                    </label>
                    <textarea id="description" name="description" rows={6} maxLength={4000} placeholder={s.inputs.join("; ")} className={fieldClass} />
                  </div>
                  <div>
                    <SubmitButton pendingText="Отправляем…">Отправить задание</SubmitButton>
                  </div>
                </ActionForm>
              ) : (
                <p className="mt-3 text-sm text-muted">Задание отправляет заказчик; оно приходит в «Заявки» с типом объекта «Быстрый заказ: {s.title}».</p>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}
