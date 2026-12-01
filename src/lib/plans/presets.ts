/**
 * Built-in plans you can start from.
 *
 * A preset is read straight out of the JSON it came from rather than
 * transcribed into TypeScript. Transcribing 29 exercises with their sets, rep
 * ranges, rest intervals and coaching notes by hand is a long list of chances
 * to drop a digit, and a dropped digit here is a rest interval that is wrong
 * every session for a month. The JSON is the source; this file maps its
 * exercise names onto the app's exercise library and nothing else.
 *
 * The mapping is the interesting part, because the two vocabularies do not
 * line up one to one, and both ways of forcing them to are wrong:
 *
 *   - Logging every plan name as its own exercise splits movements the user
 *     already has history for. "Flat Dumbbell Press" and "Dumbbell bench
 *     press" are the same lift, and keeping them apart means the progression
 *     hint and the PR detector start from nothing.
 *   - Mapping everything onto the nearest library entry merges movements that
 *     are genuinely different. A cable lateral raise and a dumbbell lateral
 *     raise do not load the same, and averaging them hides both.
 *
 * So each source name is mapped explicitly, and anything the library does not
 * have is declared below as a new exercise with a muscle from the closed
 * vocabulary. An unmapped name throws rather than guessing: a plan that
 * silently loses an exercise is worse than one that refuses to import.
 */

import { MUSCLES, type Equipment, type Muscle } from "@/lib/muscles";
import source from "./hypertrophy-6day.json";

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface PresetExercise {
  /**
   * The name the source plan used. Kept for provenance: it is what makes the
   * mapping auditable, and the fidelity test compares against it.
   */
  source: string;
  /** The exercise this logs against, by name. */
  exercise: string;
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  notes: string | null;
}

export interface PresetDay {
  name: string;
  isRestDay: boolean;
  exercises: PresetExercise[];
}

export interface NewExercise {
  name: string;
  equipment: Equipment;
  primaryMuscle: Muscle;
  secondaryMuscles: Muscle[];
}

export interface PlanPreset {
  /** Stable across releases: it is part of the derived row ids. */
  key: string;
  name: string;
  /** One line, shown where the preset is offered. */
  summary: string;
  days: PresetDay[];
  /** Exercises this preset needs that the shared library does not carry. */
  newExercises: NewExercise[];
}

// ---------------------------------------------------------------------------
// The source file's shape
// ---------------------------------------------------------------------------

interface SourceExercise {
  exercise_name: string;
  sets: number;
  rest_seconds: number;
  min_reps: number;
  max_reps: number;
  note?: string;
}

interface SourceDay {
  day: number;
  name: string;
  exercises: SourceExercise[];
}

interface SourcePlan {
  plan_name: string;
  days: SourceDay[];
}

// ---------------------------------------------------------------------------
// Name mapping
// ---------------------------------------------------------------------------

/**
 * Source name to the exercise it logs against.
 *
 * A value equal to the key (differing only in case) means the library already
 * has it. Everything else is a deliberate decision, and the ones worth
 * defending:
 *
 *   Low-Incline Dumbbell Press  -> Incline dumbbell press
 *       Low incline is a bench angle, not a different lift. The angle is in
 *       the note, where the plan already put it.
 *   Rope / Straight-Bar Triceps Pushdown -> Triceps pushdown
 *       The same stack and the same movement with a different handle. They
 *       never appear on the same day, so one history reads correctly.
 *   Neutral-Grip Lat Pulldown   -> Close-grip pulldown
 *       A neutral V-handle pulldown is the library's close-grip pulldown,
 *       which also keeps it apart from the wide pulldown on the pull day.
 *   Hanging Knee Raise          -> Hanging leg raise
 *       Knees bent is a regression of the same movement.
 *   Dumbbell Lateral Raise      -> Lateral raise
 *       The library's unqualified lateral raise is the dumbbell one.
 *
 * And the five the library genuinely lacks are declared in NEW_EXERCISES.
 */
const EXERCISE_NAMES: Record<string, string> = {
  "Low-Incline Dumbbell Press": "Incline dumbbell press",
  "Flat Dumbbell Press": "Dumbbell bench press",
  "Cable Fly": "Cable fly",
  "Cable Lateral Raise": "Cable lateral raise",
  "Rope Triceps Pushdown": "Triceps pushdown",
  "Kneeling Cable Crunch": "Cable crunch",
  "Lat Pulldown": "Lat pulldown",
  "Narrow-Grip Cable Row": "Seated cable row",
  "Single-Arm Cable Pulldown": "Single-arm cable pulldown",
  "Reverse Pec Deck": "Reverse pec deck",
  "Standing Dumbbell Curl": "Dumbbell curl",
  "Dumbbell Shrug": "Dumbbell shrug",
  "Seated Leg Curl": "Seated leg curl",
  "Half-Range Dumbbell Squat": "Dumbbell squat",
  "Leg Extension": "Leg extension",
  "Dumbbell Romanian Deadlift": "Dumbbell Romanian deadlift",
  "Hip Thrust Machine": "Hip thrust machine",
  "Seated Calf Raise": "Seated calf raise",
  "Cable Shrug": "Cable shrug",
  "Seated Dumbbell Shoulder Press": "Dumbbell shoulder press",
  "Dumbbell Lateral Raise": "Lateral raise",
  "Rear Delt Fly": "Reverse dumbbell fly",
  "Hammer Curl": "Hammer curl",
  "Straight-Bar Triceps Pushdown": "Triceps pushdown",
  "Single-Arm Cross-Body Cable Extension": "Cross-body cable triceps extension",
  "Hanging Knee Raise": "Hanging leg raise",
  "Neutral-Grip Lat Pulldown": "Close-grip pulldown",
  "T-Bar Row": "T-bar row",
  "Pec Deck": "Pec deck",
};

/**
 * The five movements the shared library does not have.
 *
 * Created as the user's own exercises on import, so they behave like anything
 * else they add by hand: they show in the picker, they carry volume into the
 * weekly chart, and they go out with the account if it is deleted. Muscles
 * come from the closed vocabulary in muscles.ts, because a muscle outside it
 * lands volume in a bucket no chart draws.
 */
const NEW_EXERCISES: NewExercise[] = [
  {
    name: "Single-arm cable pulldown",
    equipment: "cable",
    primaryMuscle: "lats",
    secondaryMuscles: ["biceps"],
  },
  {
    name: "Dumbbell curl",
    equipment: "dumbbell",
    primaryMuscle: "biceps",
    secondaryMuscles: ["forearms"],
  },
  {
    name: "Dumbbell squat",
    equipment: "dumbbell",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes"],
  },
  { name: "Cable shrug", equipment: "cable", primaryMuscle: "traps", secondaryMuscles: [] },
  {
    name: "Cross-body cable triceps extension",
    equipment: "cable",
    primaryMuscle: "triceps",
    secondaryMuscles: [],
  },
];

// ---------------------------------------------------------------------------
// Building the preset
// ---------------------------------------------------------------------------

function toPresetDay(day: SourceDay): PresetDay {
  return {
    name: day.name,
    // A day with nothing in it is a rest day. The source marks it only by
    // being empty, and the app needs it flagged so the rotation can step past
    // it without asking for a workout.
    isRestDay: day.exercises.length === 0,
    exercises: day.exercises.map((exercise) => {
      const mapped = EXERCISE_NAMES[exercise.exercise_name];
      if (!mapped) {
        throw new Error(
          `Plan preset: "${exercise.exercise_name}" has no exercise mapping. ` +
            "Add it to EXERCISE_NAMES, and to NEW_EXERCISES if the library lacks it.",
        );
      }
      return {
        source: exercise.exercise_name,
        exercise: mapped,
        sets: exercise.sets,
        repMin: exercise.min_reps,
        repMax: exercise.max_reps,
        restSeconds: exercise.rest_seconds,
        notes: exercise.note?.trim() || null,
      };
    }),
  };
}

function buildHypertrophyPreset(): PlanPreset {
  const plan = source as SourcePlan;
  const days = [...plan.days].sort((a, b) => a.day - b.day).map(toPresetDay);
  const trainingDays = days.filter((d) => !d.isRestDay).length;

  return {
    key: "hypertrophy-6day",
    name: plan.plan_name,
    summary: `${trainingDays} training days and a rest day. Push, pull, legs, shoulders and arms, upper, legs.`,
    days,
    newExercises: NEW_EXERCISES,
  };
}

export const HYPERTROPHY_6DAY: PlanPreset = buildHypertrophyPreset();

/** Everything offered when adding a plan, in the order it is offered. */
export const PLAN_PRESETS: PlanPreset[] = [HYPERTROPHY_6DAY];

export function findPreset(key: string): PlanPreset | undefined {
  return PLAN_PRESETS.find((preset) => preset.key === key);
}

/** Exported for the test that keeps the mapping and the library in step. */
export const PRESET_INTERNALS = { EXERCISE_NAMES, NEW_EXERCISES, MUSCLES } as const;
