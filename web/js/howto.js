// howto.js — built-in per-exercise How-to library (steps + avoid), carried
// over from FORGE-personal. Existing saved plans have no steps/avoid fields,
// so exercise cards fall back to this library by exercise name; steps/avoid
// stored in the plan itself always win. Pure module: unit-tested in
// tests/howto.test.mjs.

export function normalizeExerciseName(name) {
  if (typeof name !== "string") return "";
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

const HOWTO = {
  "bench press rig bar bench": {
    "steps": [
      "Lie flat, eyes under the bar, feet planted, slight arch in the lower back.",
      "Grip just wider than shoulders; unrack and hold over your chest.",
      "Lower under control to mid-chest, elbows ~45–75° from your body.",
      "Press up and slightly back toward your face — don't bounce off the chest."
    ],
    "avoid": "Flaring elbows straight out to 90° — it hammers the shoulders."
  },
  "incline db press": {
    "steps": [
      "Set the bench to about 30° (one or two notches up).",
      "Start with dumbbells at upper-chest level, elbows under wrists.",
      "Press up and slightly together until arms are nearly straight.",
      "Lower slowly until you feel a stretch across the upper chest."
    ],
    "avoid": "Setting the bench too steep (>45°) — it becomes a shoulder press."
  },
  "db shoulder press": {
    "steps": [
      "Sit tall (or stand) with dumbbells at ear height, palms forward.",
      "Brace your core and keep ribs down — don't lean back.",
      "Press straight up until arms are nearly locked.",
      "Lower under control back to ear height."
    ],
    "avoid": "Arching the lower back and turning it into an incline press."
  },
  "db lateral raise": {
    "steps": [
      "Stand with light dumbbells at your sides, tiny bend in the elbows.",
      "Raise out to the sides leading with your elbows, not your hands.",
      "Stop at shoulder height — hands and elbows roughly level.",
      "Lower slowly; resist swinging the weight up."
    ],
    "avoid": "Going too heavy and shrugging the traps."
  },
  "cable triceps pushdown": {
    "steps": [
      "Attach a rope to the high pulley; grab both ends.",
      "Pin your elbows to your sides and lean in slightly.",
      "Extend down until arms are straight, spreading the rope at the bottom.",
      "Return only until forearms are parallel — keep tension."
    ],
    "avoid": "Letting elbows drift forward so the shoulders take over."
  },
  "cable fly crossover": {
    "steps": [
      "Set both pulleys to ~shoulder height and grab a handle in each hand.",
      "Step forward into a staggered stance, chest up, slight forward lean.",
      "With a soft bend in the elbows, bring the handles together in a wide arc in front of your chest.",
      "Squeeze the pecs hard where the handles meet, then open slowly to a full stretch."
    ],
    "avoid": "Starting with straight arms or letting elbows drop below the wrists."
  },
  "plank": {
    "steps": [
      "Forearms under shoulders, legs straight behind.",
      "Straight line from heels to head — no sagging or piking.",
      "Squeeze glutes and brace abs like bracing for a punch.",
      "Breathe normally and hold for time."
    ],
    "avoid": "Hips sagging toward the floor or hiking up into a tent."
  },
  "back squat rig j hooks": {
    "steps": [
      "Set J-hooks ~chest height; bar on your upper back (not neck).",
      "Unrack, step back, feet shoulder-width, toes slightly out.",
      "Break at hips and knees together, sit down between your legs.",
      "Hit at least parallel, then drive up through mid-foot."
    ],
    "avoid": "Knees caving inward or heels lifting off the floor."
  },
  "db romanian deadlift": {
    "steps": [
      "Hold dumbbells in front of your thighs, knees slightly soft.",
      "Push your hips straight back, DBs sliding down your legs.",
      "Lower until you feel a strong hamstring stretch (~shin level).",
      "Drive hips forward to stand tall, squeezing glutes."
    ],
    "avoid": "Rounding the back or bending the knees into a squat."
  },
  "db walking lunge": {
    "steps": [
      "Hold a dumbbell in each hand at your sides.",
      "Step forward into a long stride and lower straight down.",
      "Drop the back knee toward the floor; front shin stays vertical.",
      "Push through the front heel to stand, then step through."
    ],
    "avoid": "Short steps that shove the front knee way past the toes."
  },
  "leg curl machine": {
    "steps": [
      "Set the pad just above your heels; adjust the seat.",
      "Curl your heels toward your glutes as far as comfortable.",
      "Squeeze the hamstrings for a beat at the top.",
      "Lower slowly — don't let the stack slam."
    ],
    "avoid": "Yanking the weight and dropping it fast."
  },
  "db standing calf raise": {
    "steps": [
      "Balls of the feet on a plate or step edge.",
      "Hold a dumbbell; let the heels drop for a full stretch.",
      "Rise up onto your toes as high as possible.",
      "Pause at the top, then lower slowly to the stretch."
    ],
    "avoid": "Bouncing with a tiny range of motion."
  },
  "hanging knee raise rig bar": {
    "steps": [
      "Hang from the pull-up bar, body still.",
      "Lift your knees toward your chest, curling the pelvis slightly.",
      "Pause briefly at the top.",
      "Lower slowly and don't start swinging."
    ],
    "avoid": "Using a swing/kip to fling the knees up."
  },
  "interval cardio treadmill bike stair": {
    "steps": [
      "Warm up easy for 3 minutes.",
      "Go hard 1 minute — a pace you couldn't hold a conversation at.",
      "Ease off 2 minutes at a recovery pace.",
      "Repeat 1-on/2-off ×8, then cool down."
    ],
    "avoid": "Making the 'hard' minute too easy — it should spike your breathing."
  },
  "bicycle crunch": {
    "steps": [
      "Lie on your back, hands lightly behind your head, knees up.",
      "Bring one knee in while rotating the opposite elbow toward it.",
      "Extend the other leg straight without touching the floor.",
      "Alternate slowly — quality over speed."
    ],
    "avoid": "Pulling on your neck and racing the reps."
  },
  "russian twist": {
    "steps": [
      "Sit with knees bent, lean back ~45°, feet up if you can.",
      "Hold your hands (or a plate) in front of your chest.",
      "Rotate to tap the floor on one side.",
      "Rotate all the way to the other side — one rep each."
    ],
    "avoid": "Only moving your arms while the torso stays still."
  },
  "side plank": {
    "steps": [
      "Lie on your side, forearm under your shoulder, legs stacked.",
      "Lift your hips into a straight diagonal line.",
      "Hold, keeping hips high and stacked.",
      "Finish the time, then switch sides."
    ],
    "avoid": "Letting the bottom hip drift toward the floor."
  },
  "lat pulldown or assisted pull up": {
    "steps": [
      "Grip wider than shoulders; secure thighs under the pad.",
      "Lean back slightly, chest up.",
      "Pull the bar to your upper chest, elbows down and back.",
      "Control it back up to a full overhead stretch."
    ],
    "avoid": "Leaning way back and heaving with momentum."
  },
  "cable seated row": {
    "steps": [
      "Sit tall, feet planted, slight knee bend, chest up.",
      "Pull the handle to your lower ribs/stomach.",
      "Squeeze your shoulder blades together at the end.",
      "Extend the arms back out slowly for a full stretch."
    ],
    "avoid": "Rounding forward and jerking the torso back."
  },
  "cable face pull": {
    "steps": [
      "Set a rope ~face height; grab both ends, thumbs back.",
      "Step back for tension; arms straight to start.",
      "Pull toward your face, elbows high and flaring out.",
      "Rotate so your knuckles face behind you at the end."
    ],
    "avoid": "Dropping the elbows and turning it into a low row."
  },
  "db hammer curl": {
    "steps": [
      "Dumbbells at your sides, palms facing your thighs.",
      "Keep elbows pinned to your sides.",
      "Curl up keeping palms facing inward (hammer grip).",
      "Lower slowly to a full stretch."
    ],
    "avoid": "Swinging the torso to throw the weight up."
  },
  "db bicep curl": {
    "steps": [
      "Dumbbells at your sides, palms facing forward.",
      "Curl up while keeping elbows fixed at your sides.",
      "Squeeze the biceps hard at the top.",
      "Lower slowly all the way to straight arms."
    ],
    "avoid": "Half-reps and using hip momentum."
  },
  "push up": {
    "steps": [
      "Hands slightly wider than shoulders, screw your hands into the floor.",
      "Shoulders down away from ears, brace core, straight line head to heels.",
      "Lower with elbows ~45° from your body until your chest nearly touches the floor.",
      "Press up, spreading the shoulder blades apart at the top."
    ],
    "avoid": "Flaring elbows to 90° or letting the hips sag."
  },
  "leg extension machine": {
    "steps": [
      "Set the seat so knees line up with the pivot.",
      "Set the ankle pad just above your feet.",
      "Extend fully and squeeze the quads at the top.",
      "Lower slowly — don't let the stack slam."
    ],
    "avoid": "So much weight you have to swing or slam."
  },
  "db glute bridge floor": {
    "steps": [
      "Lie on your back, knees bent, feet flat hip-width.",
      "Rest a dumbbell across your hips and hold it steady.",
      "Drive through your heels, lift hips until knees, hips and shoulders line up.",
      "Squeeze glutes for a beat, then lower under control."
    ],
    "avoid": "Overarching the lower back instead of squeezing glutes."
  },
  "db reverse lunge stationary": {
    "steps": [
      "Stand tall with a dumbbell in each hand.",
      "Step one foot straight back, lowering until both knees bend ~90°.",
      "Keep your torso upright and the front knee over the ankle.",
      "Drive through the front heel to stand; finish all reps, then switch legs."
    ],
    "avoid": "Letting the front knee cave inward or crash down."
  },
  "hanging leg raise rig bar": {
    "steps": [
      "Hang from the bar, body still, legs fairly straight.",
      "Raise your legs toward parallel using your abs.",
      "Curl the pelvis up slightly at the top.",
      "Lower slowly and controlled without swinging."
    ],
    "avoid": "Kicking/swinging to generate momentum."
  },
  "bench press": {
    "steps": [
      "Set feet, pinch shoulder blades into the bench",
      "Lower bar to lower-chest under control",
      "Drive back up, wrists over elbows",
      "Keep tension across the chest"
    ],
    "avoid": "Flaring elbows to 90° and bouncing the bar."
  },
  "lat pulldown": {
    "steps": [
      "Grip outside shoulders, thighs under pads",
      "Lean back slightly, chest up",
      "Pull to upper chest, elbows down",
      "Control back to full stretch"
    ],
    "avoid": "Body-swinging the bar down."
  },
  "back squat": {
    "steps": [
      "Bar on upper traps, brace core",
      "Break at hips and knees together",
      "Descend to at least parallel",
      "Drive through mid-foot to stand"
    ],
    "avoid": "Knees caving or heels lifting."
  },
  "hanging leg raise": {
    "steps": [
      "Hang from the bar, shoulders active",
      "Brace and tuck the pelvis",
      "Raise straight legs toward the bar",
      "Lower slowly, controlling the swing"
    ],
    "avoid": "Kipping and swinging with momentum."
  },
  "hip thrust": {
    "steps": [
      "Upper back on bench, bar/DB over hips",
      "Feet flat, chin tucked",
      "Drive hips up to a flat table-top",
      "Squeeze glutes hard, lower under control"
    ],
    "avoid": "Over-arching the low back instead of squeezing glutes."
  },
  "db bulgarian split squat": {
    "steps": [
      "Rear foot on bench, dumbbells at sides",
      "Front foot forward enough for an upright shin",
      "Lower until front thigh is near parallel",
      "Drive through the front heel to stand"
    ],
    "avoid": "Front foot too close, forcing the knee way past the toes."
  },
  "hanging knee raise": {
    "steps": [
      "Hang from the pull-up bar, shoulders active",
      "Brace and tuck the pelvis",
      "Raise knees toward chest, curling hips up",
      "Lower slowly without swinging"
    ],
    "avoid": "Using momentum and swinging back and forth."
  }
};

const ALIASES = {
  "cable fly": "cable fly crossover",
  "leg curl": "leg curl machine",
  "leg extension": "leg extension machine",
  "db glute bridge": "db glute bridge floor",
  "glute bridge": "db glute bridge floor",
  "db reverse lunge": "db reverse lunge stationary",
  "reverse lunge": "db reverse lunge stationary",
  "bulgarian split squat": "db bulgarian split squat",
  "interval cardio": "interval cardio treadmill bike stair",
  "triceps pushdown": "cable triceps pushdown",
  "triceps rope pushdown": "cable triceps pushdown",
  "seated row": "cable seated row",
  "face pull": "cable face pull",
  "lateral raise": "db lateral raise",
  "shoulder press": "db shoulder press",
  "romanian deadlift": "db romanian deadlift",
  "calf raise": "db standing calf raise",
  "standing calf raise": "db standing calf raise",
  "walking lunge": "db walking lunge",
  "hammer curl": "db hammer curl",
  "bicep curl": "db bicep curl",
  "incline smith press": "incline db press"
};

export const HOWTO_COUNT = Object.keys(HOWTO).length;

// Returns { steps, avoid } for an exercise, merging plan-provided fields
// over the library fallback, or null when neither has anything.
export function howtoFor(ex) {
  if (!ex || typeof ex !== "object") return null;
  const key = normalizeExerciseName(ex.name);
  const lib = HOWTO[key] || HOWTO[ALIASES[key]] || null;
  const steps = Array.isArray(ex.steps) && ex.steps.length ? ex.steps : lib?.steps || null;
  const avoid = typeof ex.avoid === "string" && ex.avoid ? ex.avoid : lib?.avoid || null;
  if (!steps && !avoid) return null;
  return { steps, avoid };
}

// Editor helpers: steps are edited one per line.
export function stepsToText(steps) {
  return Array.isArray(steps) ? steps.join("\n") : "";
}

export function parseStepsText(text) {
  if (typeof text !== "string") return null;
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  return lines.length ? lines : null;
}
