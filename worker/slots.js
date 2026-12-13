// slots.js — day-split slots (5/4/3/2) shared logic for the Worker.
// Every account has four slots, one saved plan each. Slots are seeded
// lazily from the default templates by the client; the server only stores
// what the user saves. Pure helpers here so they can be unit-tested.

export const SLOTS = ["5", "4", "3", "2"];

export const SLOT_TEMPLATE_NAMES = {
  "5": "5-Day Split",
  "4": "4-Day Split",
  "3": "3-Day Split",
  "2": "2-Day Split",
};

export function isValidSlot(slot) {
  return SLOTS.includes(slot);
}

// Which slot a legacy single plan belongs to: match by template name,
// otherwise the 5-day slot (the default home for custom plans).
export function slotForPlanName(name) {
  for (const slot of SLOTS) {
    if (SLOT_TEMPLATE_NAMES[slot] === name) return slot;
  }
  return "5";
}

// Normalize a stored active_slot value (may be null/garbage pre-migration).
export function normalizeSlot(slot, fallback = "5") {
  return isValidSlot(slot) ? slot : fallback;
}
