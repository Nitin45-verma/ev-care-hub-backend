import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Enquiry } from "../models/Enquiry.js";
import { Scooter } from "../models/Scooter.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export function formatEnquiryResponse(doc) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const populatedScooter =
    obj.scooterId && typeof obj.scooterId === "object" && obj.scooterId._id
      ? {
          id: obj.scooterId._id.toString(),
          name: obj.scooterId.name,
          slug: obj.scooterId.slug,
          brand: obj.scooterId.brand,
        }
      : null;

  return {
    id: obj._id.toString(),
    type: obj.type,
    name: obj.name,
    phone: obj.phone,
    scooterId: populatedScooter
      ? populatedScooter.id
      : obj.scooterId
        ? obj.scooterId.toString()
        : null,
    scooter: populatedScooter || (obj.scooterName ? { name: obj.scooterName } : null),
    scooterName: obj.scooterName ?? populatedScooter?.name ?? "",
    preferredDate: obj.preferredDate ?? null,
    message: obj.message ?? "",
    status: obj.status,
    adminNotes: obj.adminNotes ?? "",
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export const createEnquiry = asyncHandler(async (req, res) => {
  const { type, name, phone, scooterId, scooter, preferredDate, message } = req.body;

  let resolvedScooterId = scooterId || null;
  let resolvedScooterName = "";

  if (!resolvedScooterId && scooter && mongoose.isValidObjectId(scooter)) {
    resolvedScooterId = scooter;
  } else if (scooter) {
    resolvedScooterName = scooter;
  }

  if (resolvedScooterId) {
    const found = await Scooter.findOne({ _id: resolvedScooterId, isActive: true })
      .select("name")
      .lean();
    if (!found) {
      throw new HttpError(404, "SCOOTER_NOT_FOUND", "Scooter not found");
    }
    resolvedScooterName = found.name;
  }

  const enquiry = await Enquiry.create({
    type,
    name,
    phone,
    scooterId: resolvedScooterId,
    scooterName: resolvedScooterName,
    preferredDate: preferredDate ?? null,
    message,
    status: "NEW",
  });

  sendSuccess(res, { enquiry: formatEnquiryResponse(enquiry) }, 201);
});
