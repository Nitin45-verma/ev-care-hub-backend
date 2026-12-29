export function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

export function nonNegativeIntegerValidator(message) {
  return {
    validator(value) {
      return isNonNegativeInteger(value);
    },
    message,
  };
}

export function paisePath({ required = false, defaultValue } = {}) {
  const path = {
    type: Number,
    validate: nonNegativeIntegerValidator(
      "Amount must be a non-negative integer in paise"
    ),
  };

  if (required) {
    path.required = true;
  }
  if (defaultValue !== undefined) {
    path.default = defaultValue;
  }
  return path;
}

export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isIndianMobile(value) {
  return typeof value === "string" && /^[6-9]\d{9}$/.test(value);
}

export function isIndianPostalCode(value) {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

export function isHHMM(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function minutesFromHHMM(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}
