import crypto from "node:crypto";
import { createRazorpayOrder, getRazorpayKeyId } from "../config/razorpay.js";
import { HttpError } from "../middlewares/errorHandler.js";
import { Appointment } from "../models/Appointment.js";
import { SETTINGS_KEY } from "../models/constants.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { computePartPricing } from "./pricingService.js";
import { releaseSlot, reserveSlot } from "./slotService.js";

export const HOLD_DURATION_MS = 15 * 60 * 1000;

function generateOrderNumber() {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `EV-${Date.now()}-${rand}`;
}

async function getCheckoutSettings() {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("gstPercent serviceDepositAmount")
    .lean();

  return {
    gstPercent: Number.isInteger(settings?.gstPercent)
      ? settings.gstPercent
      : 18,
    serviceDepositAmount: Number.isInteger(settings?.serviceDepositAmount)
      ? settings.serviceDepositAmount
      : 0,
  };
}

async function rollbackHolds({
  reservedParts,
  createdAppointment,
  reservedSlot,
}) {
  for (const { partId, qty } of reservedParts) {
    await Part.findOneAndUpdate(
      { _id: partId, reservedQty: { $gte: qty } },
      { $inc: { reservedQty: -qty } }
    ).catch(() => {});
  }

  if (createdAppointment) {
    await Appointment.deleteOne({ _id: createdAppointment._id }).catch(
      () => {}
    );
  }

  if (reservedSlot) {
    await releaseSlot(reservedSlot.date, reservedSlot.timeSlot).catch(() => {});
  }
}

async function resolveOrCreateAppointment({
  userId,
  appointmentId,
  appointmentInput,
}) {
  if (appointmentId) {
    const existing = await Appointment.findById(appointmentId);
    if (!existing) {
      throw new HttpError(404, "APPOINTMENT_NOT_FOUND", "Appointment not found");
    }
    if (existing.userId.toString() !== userId) {
      throw new HttpError(
        403,
        "FORBIDDEN",
        "You do not have permission to use this appointment"
      );
    }
    if (!["PENDING", "CONFIRMED"].includes(existing.status)) {
      throw new HttpError(
        409,
        "APPOINTMENT_NOT_ACTIVE",
        "Appointment is not active"
      );
    }
    return { appointment: existing, created: false, reservedSlot: null };
  }

  if (!appointmentInput) {
    return { appointment: null, created: false, reservedSlot: null };
  }

  await reserveSlot(appointmentInput.date, appointmentInput.timeSlot);
  const reservedSlot = {
    date: appointmentInput.date,
    timeSlot: appointmentInput.timeSlot,
  };

  try {
    const created = await Appointment.create({
      userId,
      vehicleType: appointmentInput.vehicleType,
      model: appointmentInput.model,
      serviceType: appointmentInput.serviceType,
      date: appointmentInput.date,
      timeSlot: appointmentInput.timeSlot,
      notes: appointmentInput.notes ?? "",
      status: "PENDING",
    });
    return { appointment: created, created: true, reservedSlot };
  } catch (error) {
    await releaseSlot(reservedSlot.date, reservedSlot.timeSlot).catch(() => {});
    throw error;
  }
}

function mergeLineItems(items) {
  const merged = new Map();
  for (const item of items) {
    const key = `${item.partId}:${item.fulfillmentType}`;
    const existing = merged.get(key);
    if (existing) {
      existing.qty += item.qty;
    } else {
      merged.set(key, { ...item });
    }
  }
  return Array.from(merged.values());
}

export async function checkoutOrder({
  userId,
  items,
  deliveryMethod,
  shippingAddress,
  appointmentId,
  appointment,
}) {
  const { gstPercent, serviceDepositAmount } = await getCheckoutSettings();
  const reservedParts = [];
  let createdAppointment = null;
  let reservedSlot = null;

  try {
    const normalizedItems = mergeLineItems(items);
    const isDepositOnly = normalizedItems.length === 0;

    if (isDepositOnly && serviceDepositAmount <= 0) {
      throw new HttpError(
        400,
        "DEPOSIT_NOT_ENABLED",
        "Service deposit is not enabled"
      );
    }

    const partMap = new Map();
    if (!isDepositOnly) {
      const qtyByPartId = new Map();
      for (const item of normalizedItems) {
        qtyByPartId.set(
          item.partId,
          (qtyByPartId.get(item.partId) ?? 0) + item.qty
        );
      }

      const uniquePartIds = Array.from(qtyByPartId.keys());
      const parts = await Part.find({ _id: { $in: uniquePartIds } }).lean();
      for (const part of parts) {
        partMap.set(part._id.toString(), part);
      }

      for (const item of normalizedItems) {
        const part = partMap.get(item.partId);
        if (!part || !part.isActive) {
          throw new HttpError(404, "PART_NOT_FOUND", "Part not found");
        }
        if (
          item.fulfillmentType === "REPLACE_AT_CENTER" &&
          !part.isReplacementAvailable
        ) {
          throw new HttpError(
            400,
            "REPLACEMENT_NOT_AVAILABLE",
            `${part.title} is not available for center replacement`
          );
        }
      }

      for (const [partId, totalQty] of qtyByPartId.entries()) {
        const updatedPart = await Part.findOneAndUpdate(
          {
            _id: partId,
            isActive: true,
            $expr: {
              $gte: [{ $subtract: ["$quantity", "$reservedQty"] }, totalQty],
            },
          },
          { $inc: { reservedQty: totalQty } },
          { returnDocument: "after" }
        );

        if (!updatedPart) {
          throw new HttpError(
            409,
            "INSUFFICIENT_STOCK",
            "Insufficient stock for one or more parts"
          );
        }

        reservedParts.push({ partId, qty: totalQty });
        partMap.set(partId, updatedPart.toObject());
      }
    }

    const needsAppointment =
      isDepositOnly ||
      normalizedItems.some((i) => i.fulfillmentType === "REPLACE_AT_CENTER") ||
      Boolean(appointmentId || appointment);

    let resolvedAppointment = null;
    if (needsAppointment) {
      const apptResult = await resolveOrCreateAppointment({
        userId,
        appointmentId,
        appointmentInput: appointment,
      });
      resolvedAppointment = apptResult.appointment;
      if (apptResult.created) {
        createdAppointment = apptResult.appointment;
        reservedSlot = apptResult.reservedSlot;
      }
    }

    let orderType = "PARTS";
    let orderItems = [];
    let subtotal = 0;
    let discountTotal = 0;
    let laborTotal = 0;
    let taxTotal = 0;
    let grandTotal = 0;
    let effectiveDeliveryMethod = deliveryMethod;

    if (isDepositOnly) {
      orderType = "SERVICE_DEPOSIT";
      effectiveDeliveryMethod = "CENTER";
      subtotal = serviceDepositAmount;
      grandTotal = serviceDepositAmount;
    } else {
      orderItems = normalizedItems.map((item) => {
        const part = partMap.get(item.partId);
        const includeLabor = item.fulfillmentType === "REPLACE_AT_CENTER";
        const pricing = computePartPricing(part, {
          gstPercent,
          includeLabor,
        });

        const lineSubtotal = pricing.basePrice * item.qty;
        const lineDiscount = pricing.discountAmount * item.qty;
        const lineLabor = pricing.laborCharge * item.qty;

        subtotal += lineSubtotal;
        discountTotal += lineDiscount;
        laborTotal += lineLabor;

        return {
          partId: part._id,
          title: part.title,
          qty: item.qty,
          unitPrice: pricing.basePrice,
          discountApplied: lineDiscount,
          laborCharge: pricing.laborCharge,
          fulfillmentType: item.fulfillmentType,
        };
      });

      const taxableTotal = subtotal - discountTotal + laborTotal;
      taxTotal = Math.round((taxableTotal * gstPercent) / 100);
      grandTotal = taxableTotal + taxTotal;
    }

    const orderNumber = generateOrderNumber();
    const holdExpiresAt = new Date(Date.now() + HOLD_DURATION_MS);

    let rzpOrder;
    try {
      rzpOrder = await createRazorpayOrder({
        amount: grandTotal,
        receipt: orderNumber,
        notes: { userId, orderNumber },
      });
    } catch (error) {
      if (error instanceof HttpError) {
        throw error;
      }
      throw new HttpError(
        502,
        "PAYMENT_GATEWAY_ERROR",
        "Failed to create payment order"
      );
    }

    const order = await Order.create({
      orderNumber,
      userId,
      orderType,
      items: orderItems,
      subtotal,
      laborTotal,
      discountTotal,
      taxTotal,
      grandTotal,
      deliveryMethod: effectiveDeliveryMethod,
      shippingAddress:
        effectiveDeliveryMethod === "SHIP" ? shippingAddress : undefined,
      appointmentId: resolvedAppointment ? resolvedAppointment._id : null,
      holdExpiresAt,
      payment: {
        provider: "RAZORPAY",
        razorpayOrderId: rzpOrder.id,
        status: "CREATED",
      },
      orderStatus: "PAYMENT_PENDING",
    });

    if (createdAppointment) {
      createdAppointment.linkedOrderId = order._id;
      await createdAppointment.save();
    }

    return {
      order,
      razorpay: {
        orderId: rzpOrder.id,
        amount: grandTotal,
        currency: rzpOrder.currency || "INR",
        keyId: getRazorpayKeyId(),
      },
    };
  } catch (error) {
    await rollbackHolds({
      reservedParts,
      createdAppointment,
      reservedSlot,
    });
    throw error;
  }
}
