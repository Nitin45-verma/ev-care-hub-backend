import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Appointment } from "../models/Appointment.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { releaseSlot, reserveSlot } from "../services/slotService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const CANCELLABLE_STATUSES = ["PENDING", "CONFIRMED"];

function formatAppointment(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
  };
}

export const createAppointment = asyncHandler(async (req, res) => {
  const { vehicleType, model, serviceType, date, timeSlot, notes } = req.body;

  await reserveSlot(date, timeSlot);

  let appointment;
  try {
    appointment = await Appointment.create({
      userId: req.user.id,
      vehicleType,
      model,
      serviceType,
      date,
      timeSlot,
      notes,
      status: "PENDING",
    });
  } catch (error) {
    await releaseSlot(date, timeSlot);
    throw error;
  }

  sendSuccess(res, { appointment: formatAppointment(appointment) }, 201);
});

export const getMyAppointments = asyncHandler(async (req, res) => {
  const appointments = await Appointment.find({ userId: req.user.id })
    .sort({ date: -1, timeSlot: 1, createdAt: -1 })
    .lean();

  sendSuccess(res, {
    items: appointments.map(formatAppointment),
  });
});

export const cancelAppointment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid appointment id");
  }

  const existing = await Appointment.findById(id)
    .select("userId status linkedOrderId")
    .lean();
  if (!existing) {
    throw new HttpError(404, "APPOINTMENT_NOT_FOUND", "Appointment not found");
  }

  if (existing.userId.toString() !== req.user.id) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "You do not have permission to cancel this appointment"
    );
  }

  const orderQuery = existing.linkedOrderId
    ? { $or: [{ _id: existing.linkedOrderId }, { appointmentId: existing._id }] }
    : { appointmentId: existing._id };
  const linkedOrders = await Order.find(orderQuery)
    .select("orderStatus payment.status items")
    .lean();

  const hasPaidOrder = linkedOrders.some(
    (ord) =>
      ["PAID", "PARTIALLY_REFUNDED"].includes(ord.payment?.status) ||
      ["CONFIRMED", "PROCESSING", "READY", "COMPLETED"].includes(ord.orderStatus)
  );
  if (hasPaidOrder) {
    throw new HttpError(
      409,
      "LINKED_ORDER_PAID",
      "Cannot cancel an appointment linked to a paid order; please contact support"
    );
  }

  const updated = await Appointment.findOneAndUpdate(
    {
      _id: id,
      userId: req.user.id,
      status: { $in: CANCELLABLE_STATUSES },
    },
    { $set: { status: "CANCELLED" } },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new HttpError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Appointment cannot be cancelled in its current status"
    );
  }

  await releaseSlot(updated.date, updated.timeSlot);

  for (const ord of linkedOrders) {
    if (ord.orderStatus === "PAYMENT_PENDING") {
      const cancelledOrder = await Order.findOneAndUpdate(
        {
          _id: ord._id,
          orderStatus: "PAYMENT_PENDING",
          "payment.status": { $nin: ["PAID", "PARTIALLY_REFUNDED"] },
        },
        {
          $set: {
            orderStatus: "CANCELLED",
            "payment.status": "FAILED",
            "payment.failureReason": "Linked appointment cancelled by customer",
          },
        },
        { returnDocument: "after" }
      );
      if (cancelledOrder) {
        for (const item of cancelledOrder.items) {
          await Part.findOneAndUpdate(
            { _id: item.partId, reservedQty: { $gte: item.qty } },
            { $inc: { reservedQty: -item.qty } }
          );
        }
      }
    }
  }

  sendSuccess(res, { appointment: formatAppointment(updated) });
});
