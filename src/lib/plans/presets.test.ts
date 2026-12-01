import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MUSCLES, EQUIPMENT } from "@/lib/muscles";
import { buildPlanImport } from "./import";
import { HYPERTROPHY_6DAY, PLAN_PRESETS, PRESET_INTERNALS, findPreset } from "./presets";
import source from "./hypertrophy-6day.json";

const LIBRARY_MIGRATION = join(process.cwd(), "supabase/migrations/0003_exercise_library.sql");

/** Every global exercise name the library migration inserts, lowercased. */
function libraryNames(): Set<string> {
  const sql = readFileSync(LIBRARY_MIGRATION, "utf8");
  const body = sql.slice(sql.indexOf("from (values"));
  const names = new Set<string>();
  // Each row starts "('Name', 'equipment', ...", so the literal straight after
  // an opening paren is the name. Quoting in SQL doubles an apostrophe, which
  // is why "Farmer''s walk" needs the second half picked up too.
  for (const [, name] of body.matchAll(/\(\s*'((?:[^']|'')+)'/g)) {
    names.add(name.replace(/''/g, "'").toLowerCase());
  }
  return names;
}

describe("plan presets", () => {
  it("carries every day and exercise from the source plan, in order", () => {
    // The preset is derived from the JSON rather than retyped, so this test is
    // really checking the adapter: nothing dropped, nothing reordered, and
    // every number carried across untouched.
    const days = [...source.days].sort((a, b) => a.day - b.day);
    expect(HYPERTROPHY_6DAY.days).toHaveLength(days.length);

    days.forEach((sourceDay, index) => {
      const day = HYPERTROPHY_6DAY.days[index];
      expect(day.name).toBe(sourceDay.name);
      expect(day.isRestDay).toBe(sourceDay.exercises.length === 0);
      expect(day.exercises).toHaveLength(sourceDay.exercises.length);

      sourceDay.exercises.forEach((sourceExercise, position) => {
        const exercise = day.exercises[position];
        expect(exercise.source).toBe(sourceExercise.exercise_name);
        expect(exercise.sets).toBe(sourceExercise.sets);
        expect(exercise.repMin).toBe(sourceExercise.min_reps);
        expect(exercise.repMax).toBe(sourceExercise.max_reps);
        expect(exercise.restSeconds).toBe(sourceExercise.rest_seconds);
        expect(exercise.notes).toBe(sourceExercise.note?.trim() || null);
      });
    });
  });

  it("names the plan and counts its training days", () => {
    expect(HYPERTROPHY_6DAY.name).toBe(source.plan_name);
    expect(HYPERTROPHY_6DAY.days.filter((d) => !d.isRestDay)).toHaveLength(6);
    expect(HYPERTROPHY_6DAY.days.filter((d) => d.isRestDay)).toHaveLength(1);
  });

  it("maps every exercise onto the library or onto a declared new one", () => {
    // The check that matters most: an exercise name that resolves to nothing
    // would import as a day with a gap in it.
    const known = libraryNames();
    for (const definition of PRESET_INTERNALS.NEW_EXERCISES) {
      known.add(definition.name.toLowerCase());
    }

    for (const preset of PLAN_PRESETS) {
      for (const day of preset.days) {
        for (const exercise of day.exercises) {
          expect(known, `${exercise.source} -> ${exercise.exercise}`).toContain(
            exercise.exercise.toLowerCase(),
          );
        }
      }
    }
  });

  it("declares a new exercise only when the library really lacks it", () => {
    // Guards the other direction: once the shared library gains one of these,
    // the preset should use it instead of creating a private duplicate.
    const known = libraryNames();
    for (const definition of PRESET_INTERNALS.NEW_EXERCISES) {
      expect(known).not.toContain(definition.name.toLowerCase());
    }
  });

  it("gives every new exercise a muscle and an equipment from the closed lists", () => {
    for (const definition of PRESET_INTERNALS.NEW_EXERCISES) {
      expect(MUSCLES).toContain(definition.primaryMuscle);
      expect(EQUIPMENT).toContain(definition.equipment);
      for (const muscle of definition.secondaryMuscles) {
        expect(MUSCLES).toContain(muscle);
        expect(muscle).not.toBe(definition.primaryMuscle);
      }
    }
  });

  it("never puts the same exercise in a day twice", () => {
    // Mapping two source names onto one library exercise is intended -- rope
    // and straight-bar pushdowns are the same stack -- but two rows for one
    // exercise inside one day would log both into the same history and read
    // as a duplicate on Today.
    for (const preset of PLAN_PRESETS) {
      for (const day of preset.days) {
        const names = day.exercises.map((e) => e.exercise);
        expect(new Set(names).size, `${preset.key} / ${day.name}`).toBe(names.length);
      }
    }
  });

  it("finds a preset by key and nothing by a wrong one", () => {
    expect(findPreset("hypertrophy-6day")).toBe(HYPERTROPHY_6DAY);
    expect(findPreset("nope")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

const USER = "7e57d004-2b97-4e70-9c0f-5a4a6b1d7c21";

/** The library as the client would have it: every name the preset maps to. */
function knownLibrary(): Map<string, string> {
  const map = new Map<string, string>();
  let n = 0;
  for (const day of HYPERTROPHY_6DAY.days) {
    for (const exercise of day.exercises) {
      const key = exercise.exercise.toLowerCase();
      const isNew = PRESET_INTERNALS.NEW_EXERCISES.some(
        (d) => d.name.toLowerCase() === key,
      );
      if (isNew || map.has(key)) continue;
      n += 1;
      map.set(key, `lib-${n}`);
    }
  }
  return map;
}

describe("buildPlanImport", () => {
  const base = {
    preset: HYPERTROPHY_6DAY,
    userId: USER,
    planOrder: 1,
    now: "2026-12-01T09:00:00.000Z",
  };

  it("builds a plan, its days and every prescription", async () => {
    const result = await buildPlanImport({ ...base, knownExercises: knownLibrary() });

    expect(result.plan.owner_id).toBe(USER);
    expect(result.plan.name).toBe(HYPERTROPHY_6DAY.name);
    expect(result.plan.plan_order).toBe(1);

    expect(result.templates).toHaveLength(7);
    expect(result.templates.map((t) => t.day_order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(result.templates.every((t) => t.plan_id === result.plan.id)).toBe(true);
    expect(result.templates.at(-1)?.is_rest_day).toBe(true);

    const expectedRows = HYPERTROPHY_6DAY.days.reduce(
      (total, day) => total + day.exercises.length,
      0,
    );
    expect(result.templateExercises).toHaveLength(expectedRows);
    expect(result.templateExercises.every((r) => r.increment === null)).toBe(true);
    expect(result.templateExercises.every((r) => r.start_weight === null)).toBe(true);
  });

  it("creates only the exercises the library is missing", async () => {
    const result = await buildPlanImport({ ...base, knownExercises: knownLibrary() });
    expect(result.exercises.map((e) => e.name).sort()).toEqual(
      PRESET_INTERNALS.NEW_EXERCISES.map((d) => d.name).sort(),
    );
    expect(result.exercises.every((e) => e.owner_id === USER)).toBe(true);
  });

  it("reuses an exercise the user already has rather than making a second one", async () => {
    // Importing the preset twice, or after adding "Cable shrug" by hand, must
    // not leave two exercises with the same name: the unique index on
    // (owner_id, lower(name)) would reject the second, wedging the outbox.
    const known = knownLibrary();
    known.set("cable shrug", "mine-1");
    const result = await buildPlanImport({ ...base, knownExercises: known });

    expect(result.exercises.map((e) => e.name)).not.toContain("Cable shrug");
    const shrugRow = result.templateExercises.find((r) => r.exercise_id === "mine-1");
    expect(shrugRow).toBeDefined();
  });

  it("is byte-for-byte repeatable, so a second import is an upsert not a duplicate", async () => {
    const first = await buildPlanImport({ ...base, knownExercises: knownLibrary() });
    const second = await buildPlanImport({ ...base, knownExercises: knownLibrary() });

    expect(second.plan.id).toBe(first.plan.id);
    expect(second.templates.map((t) => t.id)).toEqual(first.templates.map((t) => t.id));
    expect(second.templateExercises.map((r) => r.id)).toEqual(
      first.templateExercises.map((r) => r.id),
    );
    expect(second.exercises.map((e) => e.id)).toEqual(first.exercises.map((e) => e.id));
  });

  it("gives every row a distinct id", async () => {
    const result = await buildPlanImport({ ...base, knownExercises: knownLibrary() });
    const ids = [
      result.plan.id,
      ...result.exercises.map((e) => e.id),
      ...result.templates.map((t) => t.id),
      ...result.templateExercises.map((r) => r.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("takes a name the user typed over the preset's own", async () => {
    const result = await buildPlanImport({
      ...base,
      knownExercises: knownLibrary(),
      planName: "  Winter block  ",
    });
    expect(result.plan.name).toBe("Winter block");
  });

  it("refuses rather than importing a plan with holes in it", async () => {
    // The realistic cause is a device that has not pulled the exercise
    // library yet. Importing anyway would write days that render with a
    // missing exercise and no way to tell which one it was.
    await expect(
      buildPlanImport({ ...base, knownExercises: new Map() }),
    ).rejects.toThrow(/not in your library/);
  });
});
