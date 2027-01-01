export const ROLES = Object.freeze(["customer", "admin"]);

export const VEHICLE_TYPES = Object.freeze(["OLA_S1", "UNIVERSAL"]);

export const APPOINTMENT_VEHICLE_TYPES = Object.freeze(["OLA_S1"]);

// Kept for Mongoose schema compatibility so legacy EV_RICKSHAW records remain readable/updatable.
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
