import { DISCOUNT_TYPES } from "../models/constants.js";

function toNonNegativeInt(value, fallback = 0) {
  if (!Number.isInteger(value) || value < 0) {
    return fallback;
  }
  return value;
}

function clampPercent(value) {
  if (!Number.isInteger(value) || value < 0) {
    return 0;
  }
  return Math.min(100, value);
}

/**
 * Computes integer-paise pricing for a part with discount, optional labor, and GST.
 */
export function computePartPricing(
  part,
  { gstPercent = 0, includeLabor = false } = {}
) {
  const basePrice = toNonNegativeInt(part?.price, 0);
  const discountType = DISCOUNT_TYPES.includes(part?.discountType)
    ? part.discountType
    : "NONE";
  const rawDiscountValue = toNonNegativeInt(part?.discountValue, 0);

  let discountAmount = 0;
  if (discountType === "PERCENT") {
    const pct = clampPercent(rawDiscountValue);
    discountAmount = Math.round((basePrice * pct) / 100);
  } else if (discountType === "FLAT") {
    discountAmount = Math.min(basePrice, rawDiscountValue);
  }

  const finalPrice = Math.max(0, basePrice - discountAmount);
  const laborCharge = includeLabor
    ? toNonNegativeInt(part?.laborCharge, 0)
    : 0;
  const taxableAmount = finalPrice + laborCharge;
  const effectiveGstPercent = clampPercent(gstPercent);
  const gstAmount = Math.round((taxableAmount * effectiveGstPercent) / 100);
  const totalWithGst = taxableAmount + gstAmount;

  return {
    basePrice,
    discountType,
    discountValue: discountType === "NONE" ? 0 : rawDiscountValue,
    discountAmount,
    finalPrice,
    laborCharge,
    taxableAmount,
    gstPercent: effectiveGstPercent,
    gstAmount,
    totalWithGst,
  };
}

/**
 * Formats a Part document with computed pricing, available stock, and low-stock flag.
 */
export function formatPartResponse(part, { gstPercent = 18 } = {}) {
  const plain =
    typeof part?.toObject === "function" ? part.toObject() : { ...part };

  const quantity = toNonNegativeInt(plain.quantity, 0);
  const reservedQty = toNonNegativeInt(plain.reservedQty, 0);
  const lowStockThreshold = toNonNegativeInt(plain.lowStockThreshold, 5);
  const availableStock = Math.max(0, quantity - reservedQty);
  const isOutOfStock = availableStock === 0;
  const isLowStock = availableStock <= lowStockThreshold;

  const pricing = computePartPricing(plain, { gstPercent, includeLabor: false });

  const compatibility = Array.isArray(plain.compatibility)
    ? plain.compatibility
    : [];
  const needsCompatibility = compatibility.length === 0;

  return {
    ...plain,
    id: plain._id ? plain._id.toString() : plain.id,
    compatibility,
    needsCompatibility,
    finalPrice: pricing.finalPrice,
    discountAmount: pricing.discountAmount,
    gstPercent: pricing.gstPercent,
    gstAmount: pricing.gstAmount,
    availableStock,
    isLowStock,
    isOutOfStock,
  };
}
