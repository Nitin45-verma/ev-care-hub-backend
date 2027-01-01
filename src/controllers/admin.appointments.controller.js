import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Appointment } from "../models/Appointment.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { releaseSlot, reserveSlot } from "../services/slotService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const ALLOWED_APPOINTMENT_TRANSITIONS = Object.freeze({
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_SERVICE", "CANCELLED"],
  IN_SERVICE: ["READY", "CANCELLED"],
  READY: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
});

function formatAppointment(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
  };
}

export const listAdminAppointments = asyncHandler(async (req, res) => {
  const { status, date, generation, model, serviceType, page, limit } =
    req.validated.query;

  const filter = {};
  if (status) filter.status = status;
  if (date) filter.date = date;
  if (generation) filter.generation = generation;
  if (model) filter.model = model;
  if (serviceType) filter.serviceType = serviceType;

  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Appointment.find(filter)
      .populate("userId", "name email phone")
      .populate("linkedOrderId", "orderNumber orderStatus payment.status grandTotal")
      .sort({ date: -1, timeSlot: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Appointment.countDocuments(filter),
  ]);

  sendSuccess(res, {
    items: items.map(formatAppointment),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

export const updateAdminAppointment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid appointment id");
  }

  const { status, date, timeSlot, bayNumber, notes } = req.body;

  const session = await mongoose.startSession();
  let updatedAppointment = null;
  let cancellationWarning = null;

  try {
    await session.withTransaction(async () => {
      const existing = await Appointment.findById(id).session(session);
      if (!existing) {
        throw new HttpError(404, "APPOINTMENT_NOT_FOUND", "Appointment not found");
      }

      const targetStatus = status ?? existing.status;
      if (status !== undefined && status !== existing.status) {
        const allowed = ALLOWED_APPOINTMENT_TRANSITIONS[existing.status] ?? [];
        if (!allowed.includes(status)) {
          throw new HttpError(
            409,
            "INVALID_STATUS_TRANSITION",
            `Cannot transition appointment from ${existing.status} to ${status}`
          );
        }
      }

      const targetDate = date ?? existing.date;
      const targetTimeSlot = timeSlot ?? existing.timeSlot;
      const isRescheduling =
        targetDate !== existing.date || targetTimeSlot !== existing.timeSlot;

      if (isRescheduling) {
        if (["COMPLETED", "CANCELLED"].includes(existing.status) || targetStatus === "CANCELLED") {
          throw new HttpError(
            409,
            "INVALID_STATUS_TRANSITION",
            "Cannot reschedule a completed or cancelled appointment"
          );
        }

        await reserveSlot(targetDate, targetTimeSlot, { session });
        await releaseSlot(existing.date, existing.timeSlot, { session });
      } else if (targetStatus === "CANCELLED" && existing.status !== "CANCELLED") {
        await releaseSlot(existing.date, existing.timeSlot, { session });

        const orderQuery = existing.linkedOrderId
          ? { $or: [{ _id: existing.linkedOrderId }, { appointmentId: existing._id }] }
          : { appointmentId: existing._id };
        const linkedOrders = await Order.find(orderQuery).session(session);

        for (const ord of linkedOrders) {
          if (ord.orderStatus === "PAYMENT_PENDING") {
            ord.orderStatus = "CANCELLED";
            ord.payment.status = "FAILED";
            ord.payment.failureReason = "Linked appointment cancelled by admin";
            await ord.save({ session });

            for (const item of ord.items) {
              await Part.findOneAndUpdate(
                { _id: item.partId, reservedQty: { $gte: item.qty } },
                { $inc: { reservedQty: -item.qty } },
                { session }
              );
            }
          } else if (["PAID", "PARTIALLY_REFUNDED"].includes(ord.payment?.status)) {
            cancellationWarning =
              "Appointment cancelled. Linked paid order(s) were not automatically refunded or restocked.";
          }
        }
      }

      const nextBayNumber =
        targetStatus === "CANCELLED"
          ? null
          : bayNumber !== undefined
            ? bayNumber
            : existing.bayNumber;

      if (nextBayNumber !== null && nextBayNumber !== undefined) {
        const bayConflict = await Appointment.findOne({
          _id: { $ne: existing._id },
          date: targetDate,
          timeSlot: targetTimeSlot,
          bayNumber: nextBayNumber,
          status: { $ne: "CANCELLED" },
        })
          .select("_id")
          .session(session)
          .lean();

        if (bayConflict) {
          throw new HttpError(
            409,
            "BAY_OCCUPIED",
            `Bay ${nextBayNumber} is already assigned in ${targetDate} ${targetTimeSlot}`
          );
        }
      }

      existing.status = targetStatus;
      existing.date = targetDate;
      existing.timeSlot = targetTimeSlot;
      existing.bayNumber = nextBayNumber;
      if (notes !== undefined) {
        existing.notes = notes;
      }

      try {
        await existing.save({ session });
      } catch (err) {
        if (err?.code === 11000) {
          throw new HttpError(
            409,
            "BAY_OCCUPIED",
            `Bay ${nextBayNumber} is already assigned in ${targetDate} ${targetTimeSlot}`
          );
        }
        throw err;
      }

      updatedAppointment = existing;
    });
  } finally {
    await session.endSession();
  }

  const populated = await Appointment.findById(updatedAppointment._id)
    .populate("userId", "name email phone")
    .populate("linkedOrderId", "orderNumber orderStatus payment.status grandTotal")
    .lean();

  const responseData = { appointment: formatAppointment(populated) };
  if (cancellationWarning) {
    responseData.warning = cancellationWarning;
  }

  sendSuccess(res, responseData);
});
