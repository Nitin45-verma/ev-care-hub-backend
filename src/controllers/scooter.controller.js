import { HttpError } from "../middlewares/errorHandler.js";
import { Scooter } from "../models/Scooter.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const SORT_MAP = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, _id: 1 },
  price_desc: { price: -1, _id: -1 },
  name_asc: { name: 1, _id: 1 },
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function formatScooterResponse(doc) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : doc;
  return {
    id: obj._id.toString(),
    name: obj.name,
    slug: obj.slug,
    brand: obj.brand,
    price: obj.price,
    colours: Array.isArray(obj.colours) ? obj.colours : [],
    rangeKm: obj.rangeKm,
    topSpeed: obj.topSpeed,
    chargingHours: obj.chargingHours,
    battery: obj.battery,
    description: obj.description ?? "",
    images: Array.isArray(obj.images) ? obj.images : [],
    availability: obj.availability,
    isActive: obj.isActive,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export function buildScooterFilter(query, { includeInactive = false } = {}) {
  const filter = {};

  if (!includeInactive) {
    filter.isActive = true;
  } else if (query.isActive === "true") {
    filter.isActive = true;
  } else if (query.isActive === "false") {
    filter.isActive = false;
  }

  if (query.brand) {
    filter.brand = new RegExp(`^${escapeRegex(query.brand)}$`, "i");
  }

  if (query.availability) {
    filter.availability = query.availability;
  }

  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [
      { name: regex },
      { brand: regex },
      { battery: regex },
      { description: regex },
    ];
  }

  return filter;
}

export async function queryScooters(query, { includeInactive = false } = {}) {
  const filter = buildScooterFilter(query, { includeInactive });
  const sort = SORT_MAP[query.sort] ?? SORT_MAP.newest;
  const skip = (query.page - 1) * query.limit;

  const [scooters, total] = await Promise.all([
    Scooter.find(filter).sort(sort).skip(skip).limit(query.limit).lean(),
    Scooter.countDocuments(filter),
  ]);

  const items = scooters.map(formatScooterResponse);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}

export const listPublicScooters = asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const result = await queryScooters(query, { includeInactive: false });
  sendSuccess(res, result);
});

export const getPublicScooterBySlug = asyncHandler(async (req, res) => {
  const slug = String(req.params.slug || "").toLowerCase();
  const scooter = await Scooter.findOne({ slug, isActive: true }).lean();
  if (!scooter) {
    throw new HttpError(404, "SCOOTER_NOT_FOUND", "Scooter not found");
  }

  sendSuccess(res, { scooter: formatScooterResponse(scooter) });
});
