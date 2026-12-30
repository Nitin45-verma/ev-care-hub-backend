import mongoose from "mongoose";
import {
  deleteImageFromImageKit,
  uploadImageToImageKit,
} from "../config/imagekit.js";
import { HttpError } from "../middlewares/errorHandler.js";
import { SETTINGS_KEY } from "../models/constants.js";
import { Part } from "../models/Part.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { formatPartResponse } from "../services/pricingService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { queryParts } from "./part.controller.js";

function slugifyTitle(title) {
  return String(title)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function getGstPercent() {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("gstPercent")
    .lean();
  return Number.isInteger(settings?.gstPercent) ? settings.gstPercent : 18;
}

function handlePartWriteError(error) {
  if (error?.code === 11000) {
    throw new HttpError(
      409,
      "PART_CONFLICT",
      "A part with this SKU or slug already exists"
    );
  }
  if (error?.name === "ValidationError") {
    const message = Object.values(error.errors)
      .map((item) => item.message)
      .join("; ");
    throw new HttpError(400, "VALIDATION_ERROR", message || "Invalid part data");
  }
  throw error;
}

export const listAdminParts = asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const result = await queryParts(query, { includeInactive: true });
  sendSuccess(res, result);
});

export const getAdminPartById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid part id");
  }

  const part = await Part.findById(id).lean();
  if (!part) {
    throw new HttpError(404, "PART_NOT_FOUND", "Part not found");
  }

  const gstPercent = await getGstPercent();
  sendSuccess(res, { part: formatPartResponse(part, { gstPercent }) });
});

export const createPart = asyncHandler(async (req, res) => {
  const payload = { ...req.body };
  if (!payload.slug) {
    payload.slug = slugifyTitle(payload.title);
  }

  let part;
  try {
    part = await Part.create(payload);
  } catch (error) {
    handlePartWriteError(error);
  }

  const gstPercent = await getGstPercent();
  sendSuccess(res, { part: formatPartResponse(part, { gstPercent }) }, 201);
});

export const updatePart = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid part id");
  }

  const part = await Part.findById(id);
  if (!part) {
    throw new HttpError(404, "PART_NOT_FOUND", "Part not found");
  }

  Object.assign(part, req.body);

  try {
    await part.save();
  } catch (error) {
    handlePartWriteError(error);
  }

  const gstPercent = await getGstPercent();
  sendSuccess(res, { part: formatPartResponse(part, { gstPercent }) });
});

export const softDeletePart = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid part id");
  }

  const part = await Part.findById(id);
  if (!part) {
    throw new HttpError(404, "PART_NOT_FOUND", "Part not found");
  }

  part.isActive = false;
  await part.save();

  const gstPercent = await getGstPercent();
  sendSuccess(res, { part: formatPartResponse(part, { gstPercent }) });
});

export const uploadAdminImage = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new HttpError(400, "FILE_REQUIRED", "Image file is required");
  }

  const uploaded = await uploadImageToImageKit({
    buffer: req.file.buffer,
    fileName: req.file.originalname,
  });

  sendSuccess(res, uploaded, 201);
});

export const deleteAdminImage = asyncHandler(async (req, res) => {
  const fileId = String(req.params.fileId || "").trim();
  if (!fileId) {
    throw new HttpError(400, "INVALID_FILE_ID", "fileId is required");
  }

  await deleteImageFromImageKit(fileId);
  sendSuccess(res, { deleted: true, fileId });
});
