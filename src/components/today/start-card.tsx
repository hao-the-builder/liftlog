"use client";

import { useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { Barbell, CalendarBlank, CaretRight } from "@phosphor-icons/react/dist/ssr";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { db } from "@/lib/db/schema";
import { listTemplates } from "@/lib/db/repo";
import type { TemplateRow } from "@/lib/types/database";

interface Props {
  next: TemplateRow | null;
  hasTemplates: boolean;
  /** The active plan's id. The picker only ever offers that plan's days. */
  planId: string | null;
  /** What the active plan is called, for when it turns out to be empty. */
  planName: string | null;
  /** True when a plan that is not the active one does have days. */
  daysElsewhere: boolean;
  onStart: (templateId: string) => void;
  onRestDone: (templateId: string) => void;
}

/**
 * What the Today screen shows when nothing is in progress.
 *
 * Two actions, both full width: start the day the rotation is on, or pick a
 * different one. There is no third. An empty session used to sit here as a
 * text link, and it was the wrong thing to offer at the moment someone walks
 * into a gym with a plan already written -- the screen asked a question when
 * it already knew the answer.
 */
export function StartCard({
  next,
  hasTemplates,
  planId,
  planName,
  daysElsewhere,
  onStart,
  onRestDone,
}: Props) {
  const [picking, setPicking] = useState(false);
  const templates = useLiveQuery(() => listTemplates(planId), [planId]);

  if (!hasTemplates) {
    // Two different empty states, because they have two different fixes.
    // Today follows one plan, so an empty active plan looks identical to
    // having no plan at all -- and telling someone with a 42-exercise split
    // to "build your split first" is the app being wrong out loud.
    return (
      <section className="pane rounded-surface px-5 py-8 text-center">
        <CalendarBlank size={28} weight="duotone" className="mx-auto text-accent" />
        <h2 className="mt-3 text-lg font-medium">
          {daysElsewhere ? `${planName ?? "This plan"} has no days` : "Nothing planned yet"}
        </h2>
        <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">
          {daysElsewhere
            ? "Today follows the active plan, and this one is empty. Switch to another plan, or add days to this one."
            : "Build your split first. Any number of days, any order, rest days wherever you want them."}
        </p>
        <Link href="/plan" className="mt-5 block">
          <Button variant="primary" size="lg" block>
            {daysElsewhere ? "Choose a plan" : "Build your first day"}
          </Button>
        </Link>
      </section>
    );
  }

  const dayCount = templates?.length ?? 0;

  return (
    <>
      <section className="pane rounded-surface p-5">
        <p className="font-mono text-label font-light uppercase text-faint">Next up</p>

        {next?.is_rest_day ? (
          <>
            <h2 className="mt-1.5 text-[1.75rem] font-light leading-none tracking-tight">{next.name}</h2>
            <p className="mt-1.5 text-sm text-muted">
              Nothing scheduled. Mark it done to move the rotation on, or pick a day to train
              instead.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <Button variant="primary" size="lg" block onClick={() => onRestDone(next.id)}>
                Mark rest day done
              </Button>
              <PickDayButton count={dayCount} onClick={() => setPicking(true)} />
            </div>
          </>
        ) : (
          <>
            <h2 className="mt-1.5 text-[1.75rem] font-light leading-none tracking-tight">
              {next?.name ?? "Your plan"}
            </h2>
            <TemplateSummary templateId={next?.id} />
            <div className="mt-5 flex flex-col gap-2">
              <Button
                variant="primary"
                size="lg"
                block
                disabled={!next}
                onClick={() => next && onStart(next.id)}
              >
                <Barbell size={18} weight="fill" />
                Start {next?.name ?? "workout"}
              </Button>
              <PickDayButton count={dayCount} onClick={() => setPicking(true)} />
            </div>
          </>
        )}
      </section>

      <Sheet open={picking} title="Pick a day" onClose={() => setPicking(false)}>
        <ul className="divide-y divide-line">
          {(templates ?? []).map((template) => (
            <li key={template.id}>
              <button
                type="button"
                onClick={() => {
                  setPicking(false);
                  if (template.is_rest_day) onRestDone(template.id);
                  else onStart(template.id);
                }}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 ease-out hover:bg-surface-2"
              >
                <span className="text-sm font-medium">{template.name}</span>
                <span className="flex shrink-0 items-center gap-2">
                  {template.is_rest_day ? (
                    <span className="text-xs text-faint">Rest</span>
                  ) : (
                    <TemplateCount templateId={template.id} />
                  )}
                  <CaretRight size={14} className="text-faint" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}

/**
 * The second action, at the same size as the first.
 *
 * It was a text link, which on a six-day split is the control most used after
 * the start button: the rotation guesses, and the guess is wrong every time
 * life moves a session. A guess the user has to correct should not be harder
 * to reach than the guess itself.
 */
function PickDayButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <Button size="lg" block disabled={count === 0} onClick={onClick}>
      Pick another day
    </Button>
  );
}

function TemplateSummary({ templateId }: { templateId?: string }) {
  // Tagged with the day it was read for, because useLiveQuery keeps returning
  // its previous result while it re-runs. Untagged, the empty array from the
  // pass before the day resolved is still on screen for a beat, and the card
  // says "No exercises in this day yet" about a day with six of them.
  const result = useLiveQuery(
    async () =>
      templateId
        ? {
            forTemplate: templateId,
            rows: await db().templateExercises.where("template_id").equals(templateId).toArray(),
          }
        : undefined,
    [templateId],
  );

  const rows = result && result.forTemplate === templateId ? result.rows : undefined;

  if (!rows) return <p className="mt-1.5 h-5" />;
  if (rows.length === 0) {
    return <p className="mt-1.5 text-sm text-muted">No exercises in this day yet.</p>;
  }

  const sets = rows.reduce((total, row) => total + row.sets, 0);
  return (
    <p className="mt-1.5 text-sm text-muted">
      <span className="tnum">{rows.length}</span> exercises,{" "}
      <span className="tnum">{sets}</span> sets
    </p>
  );
}

function TemplateCount({ templateId }: { templateId: string }) {
  const count = useLiveQuery(
    () => db().templateExercises.where("template_id").equals(templateId).count(),
    [templateId],
  );
  return <span className="tnum text-xs text-faint">{count ?? 0} exercises</span>;
}
