"use client";

/**
 * Reads and domain writes against the local database.
 *
 * Everything the UI renders comes from here. No function in this file touches
 * the network: the sync engine keeps IndexedDB current in the background, and
 * the screens stay instant whether or not there is signal.
 */

import type {
  BodyweightLogRow,
  ExerciseRow,
  PlanRow,
  ProfileRow,
  ProteinLogRow,
  SetLogRow,
  TemplateExerciseRow,
  TemplateRow,
} from "@/lib/types/database";
import { buildPlanImport } from "@/lib/plans/import";
import { HYPERTROPHY_6DAY, type PlanPreset } from "@/lib/plans/presets";
import { db, getMeta, setMeta } from "./schema";
import { derivedId } from "./derived-id";
import { localDelete, localPut, localPutMany, newId, nowIso } from "./outbox";

// ---------------------------------------------------------------------------
// Dates. All day bucketing is local time: a 23:50 workout belongs to that day,
// not to tomorrow in UTC.
// ---------------------------------------------------------------------------

export function toLocalDateString(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export async function getProfile(userId: string): Promise<ProfileRow | undefined> {
  return db().profiles.get(userId);
}

export async function saveProfile(profile: ProfileRow): Promise<ProfileRow> {
  return localPut("profiles", profile as never) as Promise<ProfileRow>;
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

export async function listExercises(): Promise<ExerciseRow[]> {
  const all = await db().exercises.toArray();
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function exerciseMap(): Promise<Map<string, ExerciseRow>> {
  const all = await db().exercises.toArray();
  return new Map(all.map((e) => [e.id, e]));
}

export async function createCustomExercise(input: {
  ownerId: string;
  name: string;
  equipment: string | null;
  primaryMuscle: string;
  secondaryMuscles: string[];
}): Promise<ExerciseRow> {
  const row: ExerciseRow = {
    id: newId(),
    owner_id: input.ownerId,
    name: input.name.trim(),
    equipment: input.equipment,
    primary_muscle: input.primaryMuscle,
    secondary_muscles: input.secondaryMuscles,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  return localPut("exercises", row as never) as Promise<ExerciseRow>;
}

// ---------------------------------------------------------------------------
// Plans
//
// A plan is a named list of days, and exactly one of them is live at a time.
// Which one is live lives on the profile, not as a flag per plan, so the
// question has a single answer even when two devices change it offline.
// ---------------------------------------------------------------------------

export async function listPlans(): Promise<PlanRow[]> {
  const all = await db().plans.toArray();
  return all.sort(
    (a, b) => a.plan_order - b.plan_order || a.created_at.localeCompare(b.created_at),
  );
}

export async function getPlan(planId: string): Promise<PlanRow | undefined> {
  return db().plans.get(planId);
}

export async function createPlan(userId: string, name: string): Promise<PlanRow> {
  const plans = await listPlans();
  const row: PlanRow = {
    id: newId(),
    owner_id: userId,
    name: name.trim() || `Plan ${plans.length + 1}`,
    plan_order: plans.length,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  return localPut("plans", row as never) as Promise<PlanRow>;
}

export async function renamePlan(plan: PlanRow, name: string): Promise<PlanRow> {
  return localPut("plans", { ...plan, name } as never) as Promise<PlanRow>;
}

/**
 * Deletes a plan along with its days and their prescriptions.
 *
 * The children go first and one at a time, because each delete has to write
 * its own tombstone to reach the user's other devices. Postgres would cascade
 * them, but a cascaded delete leaves no tombstone, so the other phone would
 * keep showing days whose plan is gone.
 *
 * Logged workouts are untouched. They carry the plan and day names as
 * snapshots, so the history survives the plan it was trained under.
 */
export async function deletePlan(planId: string): Promise<void> {
  const days = await listTemplates(planId);
  for (const day of days) {
    for (const row of await listTemplateExercises(day.id)) {
      await localDelete("template_exercises", row.id);
    }
    await localDelete("templates", day.id);
  }
  await localDelete("plans", planId);
}

/** Which plan Today walks. Falls back to the first one if none is chosen. */
export async function activePlan(userId: string): Promise<PlanRow | null> {
  const plans = await listPlans();
  if (plans.length === 0) return null;

  const profile = await db().profiles.get(userId);
  const chosen = profile?.active_plan_id
    ? plans.find((plan) => plan.id === profile.active_plan_id)
    : undefined;

  return chosen ?? plans[0];
}

export async function setActivePlan(userId: string, planId: string): Promise<void> {
  const profile = await db().profiles.get(userId);
  if (!profile) return;
  if (profile.active_plan_id === planId) return;
  await localPut("profiles", { ...profile, active_plan_id: planId } as never);
}

/**
 * Writes a built-in plan into the user's own rows.
 *
 * Ordered deliberately: exercises, then the plan, then its days, then the
 * prescriptions. The outbox flushes in order and stops at the first failure,
 * so a prescription must never reach Supabase before the exercise and the day
 * it references exist.
 *
 * Every id is derived from the user and the preset, so this is an upsert
 * rather than an insert: importing twice, or on two devices, converges on one
 * plan instead of two.
 */
export async function importPreset(
  userId: string,
  preset: PlanPreset,
  options: { planName?: string } = {},
): Promise<PlanRow> {
  const plans = await listPlans();
  const existing = plans.find((plan) => plan.name === preset.name);

  const knownExercises = new Map(
    (await db().exercises.toArray()).map((exercise) => [exercise.name.toLowerCase(), exercise.id]),
  );

  const rows = await buildPlanImport({
    preset,
    userId,
    planOrder: existing?.plan_order ?? plans.length,
    knownExercises,
    now: nowIso(),
    planName: options.planName,
  });

  if (rows.exercises.length > 0) await localPutMany("exercises", rows.exercises as never[]);
  const plan = (await localPut("plans", rows.plan as never)) as PlanRow;
  await localPutMany("templates", rows.templates as never[]);
  await localPutMany("template_exercises", rows.templateExercises as never[]);

  return plan;
}

/** Set once the first-run plan setup has had its one go on this device. */
const PLANS_READY_KEY = "plans:bootstrapped";

/**
 * Gives every day a plan, once.
 *
 * Migration 0009 adds templates.plan_id but deliberately does not backfill it,
 * because a server-side backfill would race this: it would mint a plan with a
 * random id for days a phone had already adopted, and leave one of the two
 * plans empty. Doing it here instead, with an id derived from the user id,
 * means two devices adopting at the same time write the same plan row and the
 * second upsert is a no-op.
 *
 * The built-in hypertrophy plan is imported alongside, and only for a user who
 * already had days: a brand-new account gets an empty Plan screen and chooses
 * for itself, which is the whole premise of the app. It is also skipped once
 * this device has done it, so deleting the plan does not bring it back.
 */
export async function ensurePlans(userId: string): Promise<void> {
  const templates = await db().templates.toArray();
  const orphans = templates.filter((template) => !template.plan_id);
  const alreadyRun = (await getMeta<boolean>(PLANS_READY_KEY)) === true;

  if (orphans.length === 0 && alreadyRun) {
    await ensureActivePlan(userId);
    return;
  }

  let plans = await listPlans();

  if (orphans.length > 0) {
    // Adopt into the plan the user already has, if any, so a day pulled late
    // from another device joins the split rather than starting a second one.
    let target = plans[0];
    if (!target) {
      target = (await localPut("plans", {
        id: derivedId(userId, "plan:default"),
        owner_id: userId,
        name: "My split",
        plan_order: 0,
        created_at: nowIso(),
        updated_at: nowIso(),
      } as never)) as PlanRow;
      plans = [target, ...plans];
    }

    await localPutMany(
      "templates",
      orphans.map((template) => ({ ...template, plan_id: target.id })) as never[],
    );
  }

  // The second plan, for an account that was already training before plans
  // existed. Failure here is not fatal and not final: the most likely cause is
  // a device that has not pulled the shared exercise library yet, so leave the
  // flag unset and let the next load try again.
  if (!alreadyRun && orphans.length > 0) {
    try {
      await importPreset(userId, HYPERTROPHY_6DAY);
      await setMeta(PLANS_READY_KEY, true);
    } catch {
      // Tried, not ready. The preset is still offered under Add a plan.
    }
  } else if (!alreadyRun) {
    await setMeta(PLANS_READY_KEY, true);
  }

  await ensureActivePlan(userId);
}

/** Points the profile at a plan when it points at nothing, or at one that is gone. */
async function ensureActivePlan(userId: string): Promise<void> {
  const profile = await db().profiles.get(userId);
  if (!profile) return;

  const plans = await listPlans();
  if (plans.length === 0) return;
  if (profile.active_plan_id && plans.some((plan) => plan.id === profile.active_plan_id)) return;

  await localPut("profiles", { ...profile, active_plan_id: plans[0].id } as never);
}

// ---------------------------------------------------------------------------
// Templates and the rotation
// ---------------------------------------------------------------------------

/**
 * The days of one plan, in rotation order.
 *
 * `planId` is required rather than optional on purpose. Before plans existed
 * this function returned the whole table, and every caller wanted "the days I
 * train"; now that there can be two splits, a call with no plan would quietly
 * return both and put another plan's day on Today.
 */
export async function listTemplates(planId: string | null): Promise<TemplateRow[]> {
  if (!planId) return [];
  const all = await db().templates.toArray();
  return all
    .filter((template) => template.plan_id === planId)
    .sort((a, b) => a.day_order - b.day_order || a.created_at.localeCompare(b.created_at));
}

export async function listTemplateExercises(templateId: string): Promise<TemplateExerciseRow[]> {
  const rows = await db().templateExercises.where("template_id").equals(templateId).toArray();
  return rows.sort((a, b) => a.position - b.position);
}

/**
 * The next day in the user's rotation.
 *
 * The rotation is just the templates in day_order, and a rest day is one of
 * them. Position is derived from the last finished workout rather than stored,
 * so it stays correct no matter which device logged it. Marking a rest day
 * done writes a zero-set workout, which is what moves the rotation past it.
 */
export async function nextTemplate(planId: string | null): Promise<TemplateRow | null> {
  const templates = await listTemplates(planId);
  if (templates.length === 0) return null;

  // The last finished session that belongs to this plan. Scoped, because a
  // session logged under a different split says nothing about where this one
  // is: switching plans should resume this plan where it was left, not start
  // from whichever day happened to come after the other plan's last one.
  const ids = new Set(templates.map((t) => t.id));
  const finished = await db()
    .workouts.orderBy("started_at")
    .reverse()
    .filter((w) => w.finished_at !== null && w.template_id !== null && ids.has(w.template_id))
    .first();

  if (!finished?.template_id) return templates[0];

  const index = templates.findIndex((t) => t.id === finished.template_id);
  if (index === -1) return templates[0];
  return templates[(index + 1) % templates.length];
}

// ---------------------------------------------------------------------------
// Workouts
// ---------------------------------------------------------------------------

export async function activeWorkout() {
  return db().workouts.filter((w) => w.finished_at === null).first();
}

/**
 * Reads the plan and day names as they are right now.
 *
 * Snapshotted onto the workout rather than joined on read, so that renaming or
 * deleting a template or a plan later cannot rewrite or orphan the history the
 * per-day volume trend is built from. Resolving it here rather than at the call
 * site means no caller can forget to stamp it or pass a stale one.
 *
 * The plan name matters as much as the day name, because day names are not
 * unique across plans: two splits can each have a "Legs B" holding different
 * exercises. Keyed on the day alone, those two histories average into one line
 * that describes neither.
 */
async function namesFor(
  templateId: string | null,
): Promise<{ day_name: string | null; plan_name: string | null }> {
  if (!templateId) return { day_name: null, plan_name: null };
  const template = await db().templates.get(templateId);
  if (!template) return { day_name: null, plan_name: null };
  const plan = template.plan_id ? await db().plans.get(template.plan_id) : undefined;
  return { day_name: template.name, plan_name: plan?.name ?? null };
}

export async function startWorkout(userId: string, templateId: string | null) {
  const row = {
    id: newId(),
    user_id: userId,
    template_id: templateId,
    ...(await namesFor(templateId)),
    started_at: nowIso(),
    finished_at: null,
    notes: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  return localPut("workouts", row as never);
}

export async function finishWorkout(workoutId: string) {
  const workout = await db().workouts.get(workoutId);
  if (!workout) return null;
  return localPut("workouts", { ...workout, finished_at: nowIso() } as never);
}

export async function setWorkoutNotes(workoutId: string, notes: string) {
  const workout = await db().workouts.get(workoutId);
  if (!workout) return null;
  return localPut("workouts", { ...workout, notes: notes || null } as never);
}

/** Records a completed rest day so the rotation moves on. */
export async function completeRestDay(userId: string, templateId: string) {
  const at = nowIso();
  const row = {
    id: newId(),
    user_id: userId,
    template_id: templateId,
    ...(await namesFor(templateId)),
    started_at: at,
    finished_at: at,
    notes: null,
    created_at: at,
    updated_at: at,
  };
  return localPut("workouts", row as never);
}

// ---------------------------------------------------------------------------
// Sets
// ---------------------------------------------------------------------------

export async function setsForWorkout(workoutId: string): Promise<SetLogRow[]> {
  const rows = await db().setLogs.where("workout_id").equals(workoutId).toArray();
  return rows.sort(
    (a, b) => a.set_index - b.set_index || a.completed_at.localeCompare(b.completed_at),
  );
}

export async function allSetsForExercise(exerciseId: string): Promise<SetLogRow[]> {
  const rows = await db().setLogs.where("exercise_id").equals(exerciseId).toArray();
  return rows.sort((a, b) => a.completed_at.localeCompare(b.completed_at));
}

/**
 * The sets from the most recent completed session for this exercise, which is
 * what the Today screen prefills from and what the progression hint reads.
 * The workout in progress is excluded so a half-finished session never becomes
 * its own reference.
 */
export async function lastSessionSets(
  exerciseId: string,
  excludeWorkoutId?: string,
): Promise<{ sets: SetLogRow[]; performedAt: string | null }> {
  const rows = await db().setLogs.where("exercise_id").equals(exerciseId).toArray();
  const candidates = rows.filter((r) => r.workout_id !== excludeWorkoutId);
  if (candidates.length === 0) return { sets: [], performedAt: null };

  candidates.sort((a, b) => b.completed_at.localeCompare(a.completed_at));
  const mostRecentWorkout = candidates[0].workout_id;

  const sets = candidates
    .filter((r) => r.workout_id === mostRecentWorkout)
    .sort((a, b) => a.set_index - b.set_index);

  return { sets, performedAt: sets[0]?.completed_at ?? null };
}

export interface LogSetInput {
  id?: string;
  userId: string;
  workoutId: string;
  exerciseId: string;
  setIndex: number;
  weight: number;
  reps: number;
  rir?: number | null;
  isWarmup?: boolean;
  isDropSet?: boolean;
}

export async function logSet(input: LogSetInput): Promise<SetLogRow> {
  const row: SetLogRow = {
    id: input.id ?? newId(),
    workout_id: input.workoutId,
    user_id: input.userId,
    exercise_id: input.exerciseId,
    set_index: input.setIndex,
    weight: input.weight,
    reps: input.reps,
    rir: input.rir ?? null,
    is_warmup: input.isWarmup ?? false,
    is_drop_set: input.isDropSet ?? false,
    completed_at: nowIso(),
    updated_at: nowIso(),
  };
  return localPut("set_logs", row as never) as Promise<SetLogRow>;
}

export async function updateSet(row: SetLogRow): Promise<SetLogRow> {
  return localPut("set_logs", row as never) as Promise<SetLogRow>;
}

// ---------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------

export async function listBodyweight(): Promise<BodyweightLogRow[]> {
  const rows = await db().bodyweightLogs.toArray();
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export async function latestBodyweight(): Promise<BodyweightLogRow | null> {
  const rows = await listBodyweight();
  return rows.length > 0 ? rows[rows.length - 1] : null;
}

/** One row per day, so logging twice in a day corrects rather than duplicates. */
export async function recordBodyweight(userId: string, weight: number, date = toLocalDateString()) {
  const existing = await db().bodyweightLogs.where("[user_id+date]").equals([userId, date]).first();
  const row: BodyweightLogRow = {
    id: existing?.id ?? newId(),
    user_id: userId,
    date,
    weight,
    created_at: existing?.created_at ?? nowIso(),
    updated_at: nowIso(),
  };
  return localPut("bodyweight_logs", row as never) as Promise<BodyweightLogRow>;
}

export async function listProtein(): Promise<ProteinLogRow[]> {
  const rows = await db().proteinLogs.toArray();
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export async function proteinForDate(userId: string, date = toLocalDateString()) {
  return db().proteinLogs.where("[user_id+date]").equals([userId, date]).first();
}

/** Adds to the day's running total. Pass a negative number to correct down. */
export async function addProtein(userId: string, grams: number, date = toLocalDateString()) {
  const existing = await proteinForDate(userId, date);
  const total = Math.max(0, (existing?.grams ?? 0) + grams);
  const row: ProteinLogRow = {
    id: existing?.id ?? newId(),
    user_id: userId,
    date,
    grams: total,
    created_at: existing?.created_at ?? nowIso(),
    updated_at: nowIso(),
  };
  return localPut("protein_logs", row as never) as Promise<ProteinLogRow>;
}

export async function setProtein(userId: string, grams: number, date = toLocalDateString()) {
  const existing = await proteinForDate(userId, date);
  const row: ProteinLogRow = {
    id: existing?.id ?? newId(),
    user_id: userId,
    date,
    grams: Math.max(0, grams),
    created_at: existing?.created_at ?? nowIso(),
    updated_at: nowIso(),
  };
  return localPut("protein_logs", row as never) as Promise<ProteinLogRow>;
}
