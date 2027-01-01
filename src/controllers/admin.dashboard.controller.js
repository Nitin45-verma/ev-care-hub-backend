import { Appointment } from "../models/Appointment.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { getKolkataNow } from "../services/slotService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const getAdminDashboard = asyncHandler(async (_req, res) => {
  const todayDate = getKolkataNow().date;

  const [revenueAgg, pendingCount, pendingItems, lowStockDocs, replacementOrders] =
    await Promise.all([
      Order.aggregate([
        {
          $match: {
            "payment.status": { $in: ["PAID", "PARTIALLY_REFUNDED"] },
          },
        },
        {
          $group: {
            _id: null,
            totalPaise: {
              $sum: {
                $cond: [
                  { $eq: ["$payment.status", "PARTIALLY_REFUNDED"] },
                  {
                    $max: [
                      0,
                      {
                        $subtract: [
                          "$grandTotal",
                          { $ifNull: ["$payment.refundAmount", 0] },
                        ],
                      },
                    ],
                  },
                  "$grandTotal",
                ],
              },
            },
            orderCount: { $sum: 1 },
          },
        },
      ]),
      Appointment.countDocuments({ status: "PENDING" }),
      Appointment.find({ status: "PENDING" })
        .populate("userId", "name email phone")
        .sort({ date: 1, timeSlot: 1, createdAt: 1 })
        .limit(20)
        .lean(),
      Part.find({
        isActive: true,
        $expr: {
          $lte: [
            { $subtract: ["$quantity", "$reservedQty"] },
            "$lowStockThreshold",
          ],
        },
      })
        .select(
          "title slug sku category compatibility vehicleType quantity reservedQty lowStockThreshold price"
        )
        .sort({ quantity: 1, title: 1 })
        .lean(),
      Order.find({
        "items.fulfillmentType": "REPLACE_AT_CENTER",
        orderStatus: { $nin: ["CANCELLED", "REFUNDED"] },
        appointmentId: { $ne: null },
      })
        .populate("userId", "name email phone")
        .populate(
          "appointmentId",
          "date timeSlot status bayNumber generation vehicleType model serviceType"
        )
        .lean(),
    ]);

  const revenue = revenueAgg[0]
    ? {
        totalPaise: revenueAgg[0].totalPaise,
        orderCount: revenueAgg[0].orderCount,
      }
    : { totalPaise: 0, orderCount: 0 };

  const lowStockParts = lowStockDocs.map((part) => {
    const availableStock = Math.max(0, part.quantity - part.reservedQty);
    return {
      ...part,
      id: part._id.toString(),
      availableStock,
      isLowStock: availableStock <= part.lowStockThreshold,
      isOutOfStock: availableStock === 0,
    };
  });

  const todaysReplacementQueue = replacementOrders
    .filter(
      (order) =>
        order.appointmentId &&
        order.appointmentId.date === todayDate &&
        order.appointmentId.status !== "CANCELLED"
    )
    .sort((a, b) =>
      String(a.appointmentId.timeSlot).localeCompare(
        String(b.appointmentId.timeSlot)
      )
    )
    .map((order) => ({
      orderId: order._id.toString(),
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentStatus: order.payment?.status,
      customer: order.userId,
      appointment: {
        ...order.appointmentId,
        id: order.appointmentId._id.toString(),
      },
      replacementItems: order.items.filter(
        (item) => item.fulfillmentType === "REPLACE_AT_CENTER"
      ),
    }));

  sendSuccess(res, {
    revenue,
    pendingAppointments: {
      count: pendingCount,
      items: pendingItems.map((appt) => ({
        ...appt,
        id: appt._id.toString(),
      })),
    },
    lowStockParts: {
      count: lowStockParts.length,
      items: lowStockParts,
    },
    todaysReplacementQueue: {
      date: todayDate,
      count: todaysReplacementQueue.length,
      items: todaysReplacementQueue,
    },
  });
});
