import { Order } from "../models/Order.js";
import { checkoutOrder } from "../services/checkoutService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

function formatOrder(doc) {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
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
    .sort({ createdAt: -1 })
    .lean();

  sendSuccess(res, {
    items: orders.map(formatOrder),
  });
});
