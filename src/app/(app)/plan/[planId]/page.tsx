"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { CaretLeft, CaretRight, Plus, Trash } from "@phosphor-icons/react/dist/ssr";
import { Button } from "@/components/ui/button";
import { IconButton, IconLink } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { ReorderButtons } from "@/components/plan/reorder-buttons";
import { useSession } from "@/components/providers/session-provider";
import { db } from "@/lib/db/schema";
import { localPut, newId, nowIso } from "@/lib/db/outbox";
import { deletePlan, listTemplates, renamePlan, setActivePlan } from "@/lib/db/repo";
import type { TemplateRow } from "@/lib/types/database";

/**
 * One plan: its days, in rotation order.
 *
 * There is no built-in split. Days are whatever the user makes them, rest
 * days are days like any other, and the order on this screen is the order
 * Today walks through when this plan is the active one.
 */
export default function PlanDaysPage() {
  const router = useRouter();
  const { userId, profile } = useSession();
  const planId = String(useParams().planId ?? "");

  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const plan = useLiveQuery(() => db().plans.get(planId), [planId]);
  const templates = useLiveQuery(() => listTemplates(planId), [planId]);

  const counts = useLiveQuery(async () => {
    const rows = await db().templateExercises.toArray();
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.template_id, (map.get(row.template_id) ?? 0) + 1);
    return map;
  }, []);

  if (!userId) return null;

  if (plan === undefined) {
    return <div className="px-4 py-6 text-sm text-muted">Loading.</div>;
  }
  if (plan === null) {
    return (
      <div className="px-4 py-6">
        <p className="text-sm text-muted">That plan is gone.</p>
        <Link href="/plan" className="mt-4 inline-block">
          <Button>Back to your plans</Button>
        </Link>
      </div>
    );
  }

  const isActive = (profile?.active_plan_id ?? null) === plan.id;

  const addDay = async (isRestDay: boolean) => {
    setBusy(true);
    const order = templates?.length ?? 0;
    const row: TemplateRow = {
      id: newId(),
      owner_id: userId,
      plan_id: planId,
      name: isRestDay ? "Rest" : `Day ${order + 1}`,
      day_order: order,
      is_rest_day: isRestDay,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    await localPut("templates", row as never);
    setBusy(false);
  };

  /** Reorder by swapping day_order with the neighbour, so it survives sync. */
  const move = async (index: number, direction: -1 | 1) => {
    const list = templates ?? [];
    const target = index + direction;
    if (target < 0 || target >= list.length) return;

    const a = list[index];
    const b = list[target];
    await localPut("templates", { ...a, day_order: target } as never);
    await localPut("templates", { ...b, day_order: index } as never);
  };

  const removePlan = async () => {
    await deletePlan(planId);
    router.replace("/plan");
  };

  const empty = (templates?.length ?? 0) === 0;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-8">
      <header className="flex items-center gap-2 py-4">
        <IconLink href="/plan" label="Back to your plans" className="-ml-1">
          <CaretLeft size={18} />
        </IconLink>
        <input
          value={plan.name}
          onChange={(e) => void renamePlan(plan, e.target.value)}
          aria-label="Plan name"
          className="min-w-0 flex-1 rounded-ctl border border-transparent bg-transparent px-2 py-1.5 text-xl font-light tracking-tight text-text transition-colors duration-150 ease-out focus:border-line-strong focus:bg-surface-2 focus:outline-none"
        />
        <IconButton label="Delete this plan" destructive onClick={() => setConfirmDelete(true)}>
          <Trash size={17} />
        </IconButton>
      </header>

      {/* Switching plan is the point of having two, so it is on the plan
          itself rather than only on the list behind it. */}
      {isActive ? (
        <p className="pane rounded-surface px-4 py-3 text-xs text-muted">
          <span className="font-mono text-label font-light uppercase text-text">Active</span>
          <span className="px-1.5 text-faint">|</span>
          Today walks these days in order.
        </p>
      ) : (
        <div className="flex items-center justify-between gap-3 pane rounded-surface px-4 py-3">
          <p className="min-w-0 text-xs text-muted">Not the plan Today is following.</p>
          <Button size="sm" onClick={() => void setActivePlan(userId, plan.id)}>
            Make active
          </Button>
        </div>
      )}

      {empty ? (
        <section className="mt-4 pane rounded-surface px-5 py-8 text-center">
          <h2 className="text-lg font-medium">No days yet</h2>
          <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">
            Add a day, fill it with exercises, repeat. Three days or six, rest days wherever
            you want them. Nothing here is fixed.
          </p>
        </section>
      ) : (
        <ol className="mt-4 space-y-2">
          {(templates ?? []).map((template, index) => (
            <li
              key={template.id}
              className="flex items-center gap-1 pane rounded-surface pl-1 pr-2"
            >
              <ReorderButtons
                index={index}
                total={templates?.length ?? 0}
                label={template.name}
                onMove={(direction) => void move(index, direction)}
              />
              <Link
                href={`/plan/${planId}/${template.id}`}
                className="flex min-h-16 flex-1 items-center justify-between gap-3 py-3 pr-1"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text">{template.name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {template.is_rest_day ? (
                      "Rest day"
                    ) : (
                      <>
                        <span className="tnum">{counts?.get(template.id) ?? 0}</span> exercises
                      </>
                    )}
                  </p>
                </div>
                <CaretRight size={16} className="shrink-0 text-faint" />
              </Link>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-4 flex flex-col gap-2">
        <Button variant={empty ? "primary" : "secondary"} block disabled={busy} onClick={() => void addDay(false)}>
          <Plus size={16} weight="bold" />
          Add a training day
        </Button>
        <Button block disabled={busy} onClick={() => void addDay(true)}>
          <Plus size={16} weight="bold" />
          Add a rest day
        </Button>
      </div>

      <Sheet
        open={confirmDelete}
        title={`Delete ${plan.name}?`}
        onClose={() => setConfirmDelete(false)}
        footer={
          <div className="flex flex-col gap-2">
            <Button variant="danger" size="lg" block onClick={() => void removePlan()}>
              Delete this plan
            </Button>
            <Button size="lg" block onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
          </div>
        }
      >
        <p className="px-4 py-5 text-sm text-muted">
          The plan goes, and so do its{" "}
          <span className="tnum">{templates?.length ?? 0}</span> day
          {(templates?.length ?? 0) === 1 ? "" : "s"} and their exercise lists. Workouts you
          already logged stay in your history, under the names they were trained as.
        </p>
      </Sheet>
    </div>
  );
}
