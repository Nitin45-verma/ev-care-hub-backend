import { HttpError } from "../middlewares/errorHandler.js";
import { SETTINGS_KEY } from "../models/constants.js";
import { Part } from "../models/Part.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { formatPartResponse } from "../services/pricingService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const SORT_MAP = {
  newest: { createdAt: -1, _id: -1 },
  price_asc: { price: 1, _id: 1 },
  price_desc: { price: -1, _id: -1 },
  title_asc: { title: 1, _id: 1 },
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getGstPercent() {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("gstPercent")
    .lean();
  return Number.isInteger(settings?.gstPercent) ? settings.gstPercent : 18;
}

export function buildPartFilter(query, { includeInactive = false } = {}) {
  const filter = {};

  if (!includeInactive) {
    filter.isActive = true;
  } else if (query.isActive === "true") {
    filter.isActive = true;
  } else if (query.isActive === "false") {
    filter.isActive = false;
  }

  if (query.category) {
    filter.category = query.category;
  }

  if (query.vehicleType) {
    filter.vehicleType = query.vehicleType;
  }

  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [
      { title: regex },
      { sku: regex },
      { description: regex },
      { category: regex },
    ];
  }

  return filter;
}

export async function queryParts(query, { includeInactive = false } = {}) {
  const filter = buildPartFilter(query, { includeInactive });
  const sort = SORT_MAP[query.sort] ?? SORT_MAP.newest;
  const skip = (query.page - 1) * query.limit;

  const [parts, total, gstPercent] = await Promise.all([
    Part.find(filter).sort(sort).skip(skip).limit(query.limit).lean(),
    Part.countDocuments(filter),
    getGstPercent(),
  ]);

  const items = parts.map((part) => formatPartResponse(part, { gstPercent }));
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

export const listPublicParts = asyncHandler(async (req, res) => {
  const query = req.validated.query;
  const result = await queryParts(query, { includeInactive: false });
  sendSuccess(res, result);
});

export const getPublicPartBySlug = asyncHandler(async (req, res) => {
  const slug = String(req.params.slug || "").trim().toLowerCase();
  const [part, gstPercent] = await Promise.all([
    Part.findOne({ slug, isActive: true }).lean(),
    getGstPercent(),
  ]);

  if (!part) {
    throw new HttpError(404, "PART_NOT_FOUND", "Part not found");
  }

  sendSuccess(res, { part: formatPartResponse(part, { gstPercent }) });
});
