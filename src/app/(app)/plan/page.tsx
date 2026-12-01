"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { CaretRight, Gear, Plus } from "@phosphor-icons/react/dist/ssr";
import clsx from "clsx";
import { Button } from "@/components/ui/button";
import { IconLink } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { useSession } from "@/components/providers/session-provider";
import { db } from "@/lib/db/schema";
import {
  createPlan,
  ensurePlans,
  importPreset,
  listPlans,
  setActivePlan,
} from "@/lib/db/repo";
import { PLAN_PRESETS, type PlanPreset } from "@/lib/plans/presets";

/**
 * The plans.
 *
 * A plan is a named split; one of them is active, and Today rotates through
 * that one only. Two are useful more often than it sounds: a hypertrophy
 * block and a three-day travel week, a programme and the deload after it.
 * Switching between them used to mean deleting one, which also deleted the
 * days the history is grouped by.
 */
export default function PlanListPage() {
  const { userId, profile } = useSession();
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (userId) void ensurePlans(userId);
  }, [userId]);

  const plans = useLiveQuery(() => listPlans(), []);

  const counts = useLiveQuery(async () => {
    const [templates, rows] = await Promise.all([
      db().templates.toArray(),
      db().templateExercises.toArray(),
    ]);
    const perTemplate = new Map<string, number>();
    for (const row of rows) {
      perTemplate.set(row.template_id, (perTemplate.get(row.template_id) ?? 0) + 1);
    }

    const map = new Map<string, { days: number; exercises: number }>();
    for (const template of templates) {
      if (!template.plan_id) continue;
      const entry = map.get(template.plan_id) ?? { days: 0, exercises: 0 };
      entry.days += 1;
      entry.exercises += perTemplate.get(template.id) ?? 0;
      map.set(template.plan_id, entry);
    }
    return map;
  }, []);

  if (!userId) return null;

  const activeId = profile?.active_plan_id ?? plans?.[0]?.id ?? null;
  const empty = (plans?.length ?? 0) === 0;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-8">
      <header className="flex items-end justify-between gap-3 py-5">
        <div>
          <h1 className="text-[1.75rem] font-light leading-none tracking-tight">Plan</h1>
          <p className="mt-0.5 text-sm text-muted">
            {empty ? "Build your split." : "Today follows the active plan."}
          </p>
        </div>
        <IconLink href="/settings" label="Settings">
          <Gear size={18} />
        </IconLink>
      </header>

      {empty ? (
        <section className="pane rounded-surface px-5 py-8 text-center">
          <h2 className="text-lg font-medium">No plan yet</h2>
          <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">
            A plan is a list of days. Three or six, rest days wherever you want them. Start
            empty and fill it in, or take a ready-made one.
          </p>
          <div className="mt-5">
            <Button variant="primary" size="lg" block onClick={() => setAdding(true)}>
              Add your first plan
            </Button>
          </div>
        </section>
      ) : (
        <ul className="space-y-2">
          {(plans ?? []).map((plan) => {
            const count = counts?.get(plan.id);
            const isActive = plan.id === activeId;
            return (
              <li key={plan.id} className="flex items-center gap-1 pane rounded-surface pl-2 pr-2">
                <ActiveRadio
                  active={isActive}
                  name={plan.name}
                  onSelect={() => void setActivePlan(userId, plan.id)}
                />
                <Link
                  href={`/plan/${plan.id}`}
                  className="flex min-h-16 flex-1 items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text">{plan.name}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {isActive && (
                        <>
                          <span className="font-mono text-label font-light uppercase text-text">
                            Active
                          </span>
                          <span className="px-1.5 text-faint">|</span>
                        </>
                      )}
                      <span className="tnum">{count?.days ?? 0}</span> days,{" "}
                      <span className="tnum">{count?.exercises ?? 0}</span> exercises
                    </p>
                  </div>
                  <CaretRight size={16} className="shrink-0 text-faint" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {!empty && (
        <div className="mt-4">
          <Button block onClick={() => setAdding(true)}>
            <Plus size={16} weight="bold" />
            Add a plan
          </Button>
        </div>
      )}

      <AddPlanSheet
        open={adding}
        userId={userId}
        makeActive={empty}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}

/**
 * Which plan is live.
 *
 * A real radio, not a decorative marker: it is the control that switches
 * plans, so it has to be reachable from a keyboard and announce its state.
 * The row also says "Active" in words, because a filled circle alone is
 * identity by shape and the label costs nothing.
 */
function ActiveRadio({
  active,
  name,
  onSelect,
}: {
  active: boolean;
  name: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={active ? `${name} is the active plan` : `Make ${name} the active plan`}
      onClick={onSelect}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform duration-150 ease-out active:scale-[0.94]"
    >
      <span
        className={clsx(
          "flex h-5 w-5 items-center justify-center rounded-full border transition-colors duration-150 ease-out",
          active ? "border-accent" : "border-line-strong",
        )}
      >
        <span
          className={clsx(
            "h-2.5 w-2.5 rounded-full transition-[background-color] duration-150 ease-out",
            active ? "bg-accent emit-soft" : "bg-transparent",
          )}
        />
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------

type Choice = { key: string; name: string; summary: string; preset: PlanPreset | null };

const EMPTY_CHOICE: Choice = {
  key: "empty",
  name: "",
  summary: "Start with nothing and add your own days.",
  preset: null,
};

function AddPlanSheet({
  open,
  userId,
  makeActive,
  onClose,
}: {
  open: boolean;
  userId: string;
  /** True for a first plan, which becomes active with no further asking. */
  makeActive: boolean;
  onClose: () => void;
}) {
  const choices: Choice[] = [
    EMPTY_CHOICE,
    ...PLAN_PRESETS.map((preset) => ({
      key: preset.key,
      name: preset.name,
      summary: preset.summary,
      preset,
    })),
  ];

  const [choice, setChoice] = useState<Choice>(EMPTY_CHOICE);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (next: Choice) => {
    setChoice(next);
    setError(null);
    // The preset's own name is a sensible default and still editable: someone
    // running two blocks of the same programme needs to tell them apart.
    setName(next.name);
  };

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const plan = choice.preset
        ? await importPreset(userId, choice.preset, { planName: name })
        : await createPlan(userId, name);
      if (makeActive) await setActivePlan(userId, plan.id);
      onClose();
      setChoice(EMPTY_CHOICE);
      setName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add that plan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      title="Add a plan"
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" block disabled={busy} onClick={() => void add()}>
          {busy ? "Adding" : "Add plan"}
        </Button>
      }
    >
      <div className="space-y-4 px-4 py-4">
        <div role="radiogroup" aria-label="Start from" className="space-y-2">
          {choices.map((option) => {
            const selected = option.key === choice.key;
            return (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => pick(option)}
                className={clsx(
                  "w-full rounded-surface border px-4 py-3 text-left",
                  "transition-[border-color,background-color] duration-150 ease-out",
                  selected
                    ? "border-accent-dim bg-surface-2"
                    : "border-line bg-surface hover:border-line-strong",
                )}
              >
                <span className="block text-sm font-medium text-text">
                  {option.preset ? option.name : "Empty plan"}
                </span>
                <span className="mt-0.5 block text-xs text-muted">{option.summary}</span>
              </button>
            );
          })}
        </div>

        <label className="flex flex-col gap-2">
          <span className="font-mono text-label font-light uppercase text-muted">Plan name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Winter block"
            className="w-full rounded-ctl border border-line bg-surface-2 px-3.5 py-3 text-text placeholder:text-faint focus:border-accent-dim focus:outline-none"
          />
        </label>

        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Sheet>
  );
}
