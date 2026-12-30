import { SETTINGS_KEY } from "../models/constants.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const DEFAULT_SETTINGS = Object.freeze({
  centerName: "EV Care & Parts Hub",
  address: {
    line1: "Plot 12, EV Service Park",
    line2: "",
    city: "Bengaluru",
    state: "Karnataka",
    postalCode: "560001",
  },
  phone: "9876543210",
  operatingHours: {
    days: "Monday-Saturday",
    open: "09:00",
    close: "18:00",
  },
  slotCapacity: 2,
  banners: [],
  announcements: [],
  gstPercent: 18,
  defaultLaborCharge: 0,
  serviceDepositAmount: 0,
});

function pickPublicSettings(doc) {
  const source = doc || DEFAULT_SETTINGS;
  const activeBanners = Array.isArray(source.banners)
    ? source.banners
        .filter((banner) => banner && banner.isActive !== false)
        .map((banner) => ({
          id: banner._id ? banner._id.toString() : undefined,
          title: banner.title,
          subtitle: banner.subtitle ?? "",
          imageUrl: banner.imageUrl,
          href: banner.href ?? "",
        }))
    : [];

  const activeAnnouncements = Array.isArray(source.announcements)
    ? source.announcements
        .filter((item) => item && item.isActive !== false)
        .map((item) => ({
          id: item._id ? item._id.toString() : undefined,
          title: item.title,
          message: item.message ?? "",
          href: item.href ?? "",
        }))
    : [];

  return {
    centerName: source.centerName,
    address: source.address,
    phone: source.phone,
    operatingHours: source.operatingHours,
    slotCapacity: source.slotCapacity,
    banners: activeBanners,
    announcements: activeAnnouncements,
    gstPercent: source.gstPercent,
    defaultLaborCharge: source.defaultLaborCharge ?? 0,
    serviceDepositAmount: source.serviceDepositAmount ?? 0,
  };
}

function formatAdminSettings(doc) {
  const source = doc || DEFAULT_SETTINGS;
  return {
    centerName: source.centerName,
    address: source.address,
    phone: source.phone,
    operatingHours: source.operatingHours,
    slotCapacity: source.slotCapacity,
    banners: Array.isArray(source.banners)
      ? source.banners.map((banner) => ({
          id: banner._id ? banner._id.toString() : undefined,
          title: banner.title,
          subtitle: banner.subtitle ?? "",
          imageUrl: banner.imageUrl,
          fileId: banner.fileId,
          href: banner.href ?? "",
          isActive: banner.isActive !== false,
        }))
      : [],
    announcements: Array.isArray(source.announcements)
      ? source.announcements.map((item) => ({
          id: item._id ? item._id.toString() : undefined,
          title: item.title,
          message: item.message ?? "",
          href: item.href ?? "",
          isActive: item.isActive !== false,
        }))
      : [],
    gstPercent: source.gstPercent,
    defaultLaborCharge: source.defaultLaborCharge ?? 0,
    serviceDepositAmount: source.serviceDepositAmount ?? 0,
    updatedAt: source.updatedAt ?? null,
  };
}

export const getPublicSettings = asyncHandler(async (_req, res) => {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY }).lean();
  sendSuccess(res, { settings: pickPublicSettings(settings) });
});

export const getAdminSettings = asyncHandler(async (_req, res) => {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY }).lean();
  sendSuccess(res, { settings: formatAdminSettings(settings) });
});

export const updateAdminSettings = asyncHandler(async (req, res) => {
  const updated = await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    {
      $set: {
        key: SETTINGS_KEY,
        ...req.body,
      },
    },
    {
      upsert: true,
      returnDocument: "after",
      runValidators: true,
    }
  ).lean();

  sendSuccess(res, { settings: formatAdminSettings(updated) });
});
