import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Order } from "../models/Order.js";
import { checkoutOrder } from "../services/checkoutService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const APPOINTMENT_SUMMARY_FIELDS =
  "generation vehicleType model serviceType date timeSlot bayNumber status notes";

function formatOrder(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  let appointment = null;
  let appointmentId = plain.appointmentId ?? null;

  if (
    appointmentId &&
    typeof appointmentId === "object" &&
    appointmentId._id
  ) {
    appointment = {
      ...appointmentId,
      id: appointmentId._id.toString(),
    };
    appointmentId = appointmentId._id.toString();
  } else if (appointmentId) {
    appointmentId = appointmentId.toString();
  }

  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
    appointmentId,
    ...(appointment ? { appointment } : {}),
  };
}

export const checkout = asyncHandler(async (req, res) => {
  const result = await checkoutOrder({
    userId: req.user.id,
    items: req.body.items,
    deliveryMethod: req.body.deliveryMethod,
    shippingAddress: req.body.shippingAddress,
    appointmentId: req.body.appointmentId,
    appointment: req.body.appointment,
  });

  sendSuccess(
    res,
    {
      order: formatOrder(result.order),
      razorpay: result.razorpay,
    },
    201
  );
});

export const getMyOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({ userId: req.user.id })
    .populate("appointmentId", APPOINTMENT_SUMMARY_FIELDS)
    .sort({ createdAt: -1 })
    .lean();

  sendSuccess(res, {
    items: orders.map(formatOrder),
  });
});

export const getOrderById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid order id");
  }

  const order = await Order.findById(id)
    .populate("appointmentId", APPOINTMENT_SUMMARY_FIELDS)
    .lean();

  if (!order) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found");
  }

  if (order.userId.toString() !== req.user.id) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "You do not have permission to view this order"
    );
  }

  sendSuccess(res, {
    order: formatOrder(order),
  });
});
