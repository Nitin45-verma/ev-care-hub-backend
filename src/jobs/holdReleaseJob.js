import { Appointment } from "../models/Appointment.js";
import { Order } from "../models/Order.js";
import { Part } from "../models/Part.js";
import { releaseSlot } from "../services/slotService.js";

/**
 * Releases expired PAYMENT_PENDING holds atomically, at most once per order.
 */
export async function releaseExpiredHolds({ now = new Date() } = {}) {
  let releasedCount = 0;

  while (true) {
    const expiredOrder = await Order.findOneAndUpdate(
      {
        orderStatus: "PAYMENT_PENDING",
        holdExpiresAt: { $lte: now },
        "payment.status": { $ne: "PAID" },
      },
      {
        $set: {
          orderStatus: "CANCELLED",
          "payment.status": "FAILED",
          holdReleasePending: true,
        },
      },
      { returnDocument: "after" }
    );

    if (!expiredOrder) {
      break;
    }

    try {
      for (const item of expiredOrder.items) {
        await Part.findOneAndUpdate(
          { _id: item.partId, reservedQty: { $gte: item.qty } },
          { $inc: { reservedQty: -item.qty } }
        );
      }

      if (expiredOrder.appointmentId) {
        const cancelledAppt = await Appointment.findOneAndUpdate(
          {
            _id: expiredOrder.appointmentId,
            linkedOrderId: expiredOrder._id,
            status: "PENDING",
          },
          { $set: { status: "CANCELLED" } },
          { returnDocument: "after" }
        );

        if (cancelledAppt) {
          await releaseSlot(cancelledAppt.date, cancelledAppt.timeSlot);
        }
      }
    } finally {
      await Order.updateOne(
        { _id: expiredOrder._id },
        { $set: { holdReleasePending: false } }
      );
    }

    releasedCount += 1;
  }

  return { releasedCount };
}

export function startHoldReleaseJob({ intervalMs = 60_000 } = {}) {
  let running = false;

  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await releaseExpiredHolds();
    } catch (error) {
      console.error(`Hold release job error: ${error.message}`);
    } finally {
      running = false;
    }
  }, intervalMs);

  timer.unref();

  return function stopHoldReleaseJob() {
    clearInterval(timer);
  };
}
