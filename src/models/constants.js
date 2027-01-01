export const ROLES = Object.freeze(["customer", "admin"]);

export const VEHICLE_GENERATIONS = Object.freeze(["GEN1", "GEN2", "GEN3"]);

export const VEHICLE_GENERATION_LABELS = Object.freeze({
  GEN1: "Gen 1",
  GEN2: "Gen 2",
  GEN3: "Gen 3",
});

export const VEHICLE_MODEL_LABELS = Object.freeze({
  S1: "S1",
  S1_PRO: "S1 Pro",
  S1_X: "S1 X",
  S1_X_PLUS: "S1 X+",
});

export const GENERATION_MODELS = Object.freeze({
  GEN1: Object.freeze(["S1", "S1_PRO"]),
  GEN2: Object.freeze(["S1_X", "S1_X_PLUS", "S1_PRO"]),
  GEN3: Object.freeze(["S1_X", "S1_X_PLUS", "S1_PRO"]),
});

export const UNIVERSAL_COMPATIBILITY = "UNIVERSAL";

export const APPOINTMENT_COMPATIBILITY_VALUES = Object.freeze(
  VEHICLE_GENERATIONS.flatMap((gen) =>
    GENERATION_MODELS[gen].map((model) => `${gen}_${model}`)
  )
);

export const COMPATIBILITY_VALUES = Object.freeze([
  ...APPOINTMENT_COMPATIBILITY_VALUES,
  UNIVERSAL_COMPATIBILITY,
]);

export function isValidGenerationModel(generation, model) {
  if (!generation || !model) return false;
  const models = GENERATION_MODELS[generation];
  return Array.isArray(models) && models.includes(model);
}

// Kept for Mongoose schema compatibility so legacy OLA_S1 / EV_RICKSHAW records remain readable.
export const LEGACY_VEHICLE_TYPES = Object.freeze(["OLA_S1", "EV_RICKSHAW", "UNIVERSAL"]);

export const LEGACY_APPOINTMENT_VEHICLE_TYPES = Object.freeze(["OLA_S1", "EV_RICKSHAW"]);

export const SCOOTER_AVAILABILITY = Object.freeze([
  "IN_STOCK",
  "PRE_ORDER",
  "OUT_OF_STOCK",
]);

export const ENQUIRY_TYPES = Object.freeze(["TEST_RIDE", "ENQUIRY"]);

export const ENQUIRY_STATUSES = Object.freeze([
  "NEW",
  "CONTACTED",
  "SCHEDULED",
  "CLOSED",
]);

export const PART_CATEGORIES = Object.freeze([
  "BATTERY",
  "MOTOR",
  "CONTROLLER",
  "CHARGER",
  "BRAKE",
  "TYRE",
  "SUSPENSION",
  "BODY",
  "ELECTRICAL",
  "SERVICE_KIT",
]);

export const DISCOUNT_TYPES = Object.freeze(["NONE", "PERCENT", "FLAT"]);

export const FULFILLMENT_TYPES = Object.freeze(["BUY", "REPLACE_AT_CENTER"]);

export const DELIVERY_METHODS = Object.freeze(["PICKUP", "SHIP", "CENTER"]);

export const SERVICE_TYPES = Object.freeze([
  "ROUTINE",
  "DIAGNOSTIC",
  "REPAIR",
  "INSTALLATION",
]);

export const APPOINTMENT_STATUSES = Object.freeze([
  "PENDING",
  "CONFIRMED",
  "IN_SERVICE",
  "READY",
  "COMPLETED",
  "CANCELLED",
]);

export const ORDER_STATUSES = Object.freeze([
  "PAYMENT_PENDING",
  "CONFIRMED",
  "PROCESSING",
  "READY",
  "COMPLETED",
  "CANCELLED",
  "REFUNDED",
]);

export const PAYMENT_PROVIDERS = Object.freeze(["RAZORPAY"]);

export const PAYMENT_STATUSES = Object.freeze([
  "CREATED",
  "PAID",
  "PARTIALLY_REFUNDED",
  "FAILED",
  "REFUNDED",
]);

export const TIME_SLOTS = Object.freeze([
  "09:00-10:00",
  "10:00-11:00",
  "11:00-12:00",
  "12:00-13:00",
  "14:00-15:00",
  "15:00-16:00",
  "16:00-17:00",
  "17:00-18:00",
  "18:00-19:00",
]);

export const SETTINGS_KEY = "default";
