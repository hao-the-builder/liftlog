/**
 * Turning a preset into rows.
 *
 * Pure on purpose: it takes a preset and what the exercise library already
 * contains, and returns the rows to write. No database, no network, so the
 * part that is easy to get wrong -- the name resolution and the ordering --
 * is testable on its own, and the caller in repo.ts is a loop that writes
 * what it is handed.
 *
 * Every id is derived rather than random, so importing the same preset twice,
 * or on two devices, writes the same rows. The second import upserts over the
 * first instead of producing a duplicate plan. See derived-id.ts.
 */

import { derivedId } from "@/lib/db/derived-id";
import type {
  ExerciseRow,
  PlanRow,
  TemplateExerciseRow,
  TemplateRow,
} from "@/lib/types/database";
import type { PlanPreset } from "./presets";

export interface PlanImport {
  plan: PlanRow;
  /** Custom exercises the preset needs. Write these before the day rows. */
  exercises: ExerciseRow[];
  templates: TemplateRow[];
  templateExercises: TemplateExerciseRow[];
}

export interface BuildPlanImportInput {
  preset: PlanPreset;
  userId: string;
  /** Where the plan sits on the Plan screen. */
  planOrder: number;
  /** Lowercased exercise name to id, for everything already available. */
  knownExercises: Map<string, string>;
  /** One timestamp for the whole import, so the rows share a created_at. */
  now: string;
  /** What the user called it, if they renamed it. Defaults to the preset name. */
  planName?: string;
}

export async function buildPlanImport(input: BuildPlanImportInput): Promise<PlanImport> {
  const { preset, userId, planOrder, knownExercises, now } = input;

  const planId = derivedId(userId, `plan:preset:${preset.key}`);

  // Resolve every name up front. A preset that cannot be fully resolved is
  // not imported at all: half a plan is harder to notice and harder to fix
  // than a refusal, and the most likely cause is that the shared exercise
  // library has not synced to this device yet, which fixes itself.
  const byName = new Map(knownExercises);
  const newRows: ExerciseRow[] = [];

  for (const definition of preset.newExercises) {
    const key = definition.name.toLowerCase();
    if (byName.has(key)) continue;
    const id = derivedId(userId, `exercise:${key}`);
    byName.set(key, id);
    newRows.push({
      id,
      owner_id: userId,
      name: definition.name,
      equipment: definition.equipment,
      primary_muscle: definition.primaryMuscle,
      secondary_muscles: [...definition.secondaryMuscles],
      created_at: now,
      updated_at: now,
    });
  }

  const missing = [
    ...new Set(
      preset.days
        .flatMap((day) => day.exercises)
        .map((exercise) => exercise.exercise)
        .filter((name) => !byName.has(name.toLowerCase())),
    ),
  ];

  if (missing.length > 0) {
    // Named, but not all of them. The usual cause is a device that has not
    // pulled the library yet, which misses nearly every name at once, and
    // twenty-two of them on screen is a wall of red that says less than three
    // and a count.
    const named = missing.slice(0, 3).join(", ");
    const rest = missing.length - 3;
    throw new Error(
      `Cannot import "${preset.name}": ${missing.length} exercise${missing.length === 1 ? " is" : "s are"} ` +
        `not in your library (${named}${rest > 0 ? `, and ${rest} more` : ""}). ` +
        "That usually means the exercise library has not finished syncing. Try again in a moment.",
    );
  }

  const templates: TemplateRow[] = [];
  const templateExercises: TemplateExerciseRow[] = [];

  for (const [index, day] of preset.days.entries()) {
    // Keyed on the position rather than the name, so renaming a day in a
    // later release of the preset does not re-import it as a second day.
    const templateId = derivedId(planId, `day:${index}`);

    templates.push({
      id: templateId,
      owner_id: userId,
      plan_id: planId,
      name: day.name,
      day_order: index,
      is_rest_day: day.isRestDay,
      created_at: now,
      updated_at: now,
    });

    for (const [position, exercise] of day.exercises.entries()) {
      templateExercises.push({
        id: derivedId(templateId, `exercise:${position}`),
        template_id: templateId,
        exercise_id: byName.get(exercise.exercise.toLowerCase())!,
        position,
        sets: exercise.sets,
        rep_min: exercise.repMin,
        rep_max: exercise.repMax,
        rest_seconds: exercise.restSeconds,
        // Both left to the profile default. A preset knows the prescription;
        // it cannot know what the user's gym stocks or what they currently
        // lift, and inventing either would fight the progression hint.
        increment: null,
        start_weight: null,
        notes: exercise.notes,
        created_at: now,
        updated_at: now,
      });
    }
  }

  return {
    plan: {
      id: planId,
      owner_id: userId,
      name: input.planName?.trim() || preset.name,
      plan_order: planOrder,
      created_at: now,
      updated_at: now,
    },
    exercises: newRows,
    templates,
    templateExercises,
  };
}
