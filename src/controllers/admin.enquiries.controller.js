import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Enquiry } from "../models/Enquiry.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { formatEnquiryResponse } from "./enquiry.controller.js";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const listAdminEnquiries = asyncHandler(async (req, res) => {
  const { type, status, search, page, limit } = req.validated.query;
  const filter = {};

  if (type) filter.type = type;
  if (status) filter.status = status;
  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { name: regex },
      { phone: regex },
      { scooterName: regex },
      { message: regex },
    ];
  }

  const skip = (page - 1) * limit;
  const [enquiries, total] = await Promise.all([
    Enquiry.find(filter)
      .populate("scooterId", "name slug brand")
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Enquiry.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  sendSuccess(res, {
    items: enquiries.map(formatEnquiryResponse),
    pagination: { page, limit, total, totalPages },
  });
});

export const updateAdminEnquiry = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid enquiry id");
  }

  const enquiry = await Enquiry.findById(id);
  if (!enquiry) {
    throw new HttpError(404, "ENQUIRY_NOT_FOUND", "Enquiry not found");
  }

  Object.assign(enquiry, req.body);
  await enquiry.save();
  await enquiry.populate("scooterId", "name slug brand");

  sendSuccess(res, { enquiry: formatEnquiryResponse(enquiry) });
});
