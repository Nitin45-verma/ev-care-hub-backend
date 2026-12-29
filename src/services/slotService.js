import { HttpError } from "../middlewares/errorHandler.js";
import { SETTINGS_KEY, TIME_SLOTS } from "../models/constants.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { SlotBooking } from "../models/SlotBooking.js";
import { minutesFromHHMM } from "../models/validators.js";

const DEFAULT_OPERATING_HOURS = {
  days: "Monday-Saturday",
  open: "09:00",
  close: "18:00",
};
const DEFAULT_SLOT_CAPACITY = 2;

const kolkataFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Returns current date (YYYY-MM-DD) and minutes since midnight in Asia/Kolkata.
 */
export function getKolkataNow(now = new Date()) {
  const parts = kolkataFormatter.formatToParts(now);
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  const date = `${map.year}-${map.month}-${map.day}`;
  const minutes = Number(map.hour) * 60 + Number(map.minute);
  return { date, minutes };
}

export function parseSlotRange(timeSlot) {
  const [start, end] = timeSlot.split("-");
  return {
    startMinutes: minutesFromHHMM(start),
    endMinutes: minutesFromHHMM(end),
  };
}

export function isSlotWithinOperatingHours(timeSlot, operatingHours) {
  const { startMinutes, endMinutes } = parseSlotRange(timeSlot);
  const openMinutes = minutesFromHHMM(operatingHours.open);
  const closeMinutes = minutesFromHHMM(operatingHours.close);
  return startMinutes >= openMinutes && endMinutes <= closeMinutes;
}

export function isSlotInPast(date, timeSlot, now = new Date()) {
  const kolkata = getKolkataNow(now);
  if (date < kolkata.date) {
    return true;
  }
  if (date > kolkata.date) {
    return false;
  }
  const { startMinutes } = parseSlotRange(timeSlot);
  return startMinutes <= kolkata.minutes;
}

export async function getSlotSettings({ session } = {}) {
  const query = SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("operatingHours slotCapacity");
  if (session) {
    query.session(session);
  }
  const settings = await query.lean();

  return {
    operatingHours: settings?.operatingHours ?? DEFAULT_OPERATING_HOURS,
    slotCapacity: Number.isInteger(settings?.slotCapacity)
      ? settings.slotCapacity
      : DEFAULT_SLOT_CAPACITY,
  };
}

/**
 * Returns remaining capacity per slot for a given YYYY-MM-DD date in Asia/Kolkata.
 */
export async function getSlotsForDate(date, { now = new Date() } = {}) {
  const [{ operatingHours, slotCapacity }, bookings] = await Promise.all([
    getSlotSettings(),
    SlotBooking.find({ date }).lean(),
  ]);

  const bookedMap = new Map(
    bookings.map((item) => [item.timeSlot, item.bookedCount])
  );

  const slots = TIME_SLOTS.filter((slot) =>
    isSlotWithinOperatingHours(slot, operatingHours)
  ).map((timeSlot) => {
    const bookedCount = bookedMap.get(timeSlot) ?? 0;
    const past = isSlotInPast(date, timeSlot, now);
    const remainingCapacity = past ? 0 : Math.max(0, slotCapacity - bookedCount);
    return {
      timeSlot,
      capacity: slotCapacity,
      bookedCount,
      remainingCapacity,
      isPast: past,
      available: !past && remainingCapacity > 0,
    };
  });

  return {
    date,
    timezone: "Asia/Kolkata",
    slotCapacity,
    operatingHours,
    slots,
  };
}

/**
 * Atomically reserves one unit of capacity for (date, timeSlot).
 * Uses a single conditional update on SlotBooking, retrying once without upsert
 * if concurrent first-time upserts hit the unique index.
 */
export async function reserveSlot(date, timeSlot, { now = new Date(), session } = {}) {
  const { operatingHours, slotCapacity } = await getSlotSettings({ session });

  if (!isSlotWithinOperatingHours(timeSlot, operatingHours)) {
    throw new HttpError(
      400,
      "SLOT_OUTSIDE_HOURS",
      "Selected time slot is outside operating hours"
    );
  }

  if (isSlotInPast(date, timeSlot, now)) {
    throw new HttpError(400, "SLOT_IN_PAST", "Cannot book a slot in the past");
  }

  const filter = { date, timeSlot, bookedCount: { $lt: slotCapacity } };
  const update = { $inc: { bookedCount: 1 } };

  // Try updating an existing slot document first so a full slot never triggers
  // an E11000 upsert error inside a MongoDB transaction.
  let booking = await SlotBooking.findOneAndUpdate(filter, update, {
    returnDocument: "after",
    ...(session ? { session } : {}),
  });

  if (!booking) {
    const existingSlot = await SlotBooking.findOne({ date, timeSlot })
      .select("_id")
      .session(session || null)
      .lean();

    if (existingSlot) {
      throw new HttpError(
        409,
        "SLOT_FULL",
        "Selected time slot has reached maximum capacity"
      );
    }

    try {
      booking = await SlotBooking.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        ...(session ? { session } : {}),
      });
    } catch (error) {
      if (error?.code === 11000 && !session) {
        booking = await SlotBooking.findOneAndUpdate(filter, update, {
          returnDocument: "after",
        });
      } else {
        throw error;
      }
    }
  }

  if (!booking) {
    throw new HttpError(
      409,
      "SLOT_FULL",
      "Selected time slot has reached maximum capacity"
    );
  }

  return booking;
}

/**
 * Atomically releases one unit of capacity for (date, timeSlot).
 */
export async function releaseSlot(date, timeSlot, { session } = {}) {
  return SlotBooking.findOneAndUpdate(
    { date, timeSlot, bookedCount: { $gt: 0 } },
    { $inc: { bookedCount: -1 } },
    { returnDocument: "after", ...(session ? { session } : {}) }
  );
}
