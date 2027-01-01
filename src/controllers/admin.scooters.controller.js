import mongoose from "mongoose";
import { HttpError } from "../middlewares/errorHandler.js";
import { Scooter } from "../models/Scooter.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { formatScooterResponse, queryScooters } from "./scooter.controller.js";

function slugifyName(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function handleScooterWriteError(error) {
  if (error?.code === 11000) {
    throw new HttpError(
      409,
      "SCOOTER_CONFLICT",
      "A scooter with this slug already exists"
    );
  }
  if (error?.name === "ValidationError") {
    const message = Object.values(error.errors)
      .map((item) => item.message)
      .join("; ");
    throw new HttpError(400, "VALIDATION_ERROR", message || "Invalid scooter data");
  }
  throw error;
}

export const listAdminScooters = asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const result = await queryScooters(query, { includeInactive: true });
  sendSuccess(res, result);
});

export const getAdminScooterById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid scooter id");
  }

  const scooter = await Scooter.findById(id).lean();
  if (!scooter) {
    throw new HttpError(404, "SCOOTER_NOT_FOUND", "Scooter not found");
  }

  sendSuccess(res, { scooter: formatScooterResponse(scooter) });
});

export const createScooter = asyncHandler(async (req, res) => {
  const payload = { ...req.body };
  if (!payload.slug) {
    payload.slug = slugifyName(payload.name);
  }

  let scooter;
  try {
    scooter = await Scooter.create(payload);
  } catch (error) {
    handleScooterWriteError(error);
  }

  sendSuccess(res, { scooter: formatScooterResponse(scooter) }, 201);
});

export const updateScooter = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid scooter id");
  }

  const scooter = await Scooter.findById(id);
  if (!scooter) {
    throw new HttpError(404, "SCOOTER_NOT_FOUND", "Scooter not found");
  }

  Object.assign(scooter, req.body);

  try {
    await scooter.save();
  } catch (error) {
    handleScooterWriteError(error);
  }

  sendSuccess(res, { scooter: formatScooterResponse(scooter) });
});

export const softDeleteScooter = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "INVALID_ID", "Invalid scooter id");
  }

  const scooter = await Scooter.findById(id);
  if (!scooter) {
    throw new HttpError(404, "SCOOTER_NOT_FOUND", "Scooter not found");
  }

  scooter.isActive = false;
  await scooter.save();

  sendSuccess(res, { scooter: formatScooterResponse(scooter) });
});
