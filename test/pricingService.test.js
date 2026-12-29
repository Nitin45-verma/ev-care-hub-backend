import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computePartPricing,
  formatPartResponse,
} from "../src/services/pricingService.js";

describe("pricingService", () => {
  it("computes NONE discount with GST and optional labor in integer paise", () => {
    const result = computePartPricing(
      {
        price: 10000,
        discountType: "NONE",
        discountValue: 0,
        laborCharge: 2500,
      },
      { gstPercent: 18, includeLabor: true }
    );

    assert.equal(result.basePrice, 10000);
    assert.equal(result.discountAmount, 0);
    assert.equal(result.finalPrice, 10000);
    assert.equal(result.laborCharge, 2500);
    assert.equal(result.taxableAmount, 12500);
    assert.equal(result.gstAmount, 2250);
    assert.equal(result.totalWithGst, 14750);
  });

  it("computes PERCENT discount and clamps percent above 100 so price never goes below 0", () => {
    const tenPercent = computePartPricing(
      {
        price: 249900,
        discountType: "PERCENT",
        discountValue: 10,
        laborCharge: 20000,
      },
      { gstPercent: 18, includeLabor: false }
    );

    assert.equal(tenPercent.discountAmount, 24990);
    assert.equal(tenPercent.finalPrice, 224910);
    assert.equal(tenPercent.laborCharge, 0);
    assert.equal(tenPercent.gstAmount, 40484);

    const over100 = computePartPricing({
      price: 5000,
      discountType: "PERCENT",
      discountValue: 150,
    });
    assert.equal(over100.discountAmount, 5000);
    assert.equal(over100.finalPrice, 0);
  });

  it("computes FLAT discount and clamps so finalPrice never goes below 0", () => {
    const normal = computePartPricing({
      price: 129900,
      discountType: "FLAT",
      discountValue: 10000,
    });
    assert.equal(normal.discountAmount, 10000);
    assert.equal(normal.finalPrice, 119900);

    const excessive = computePartPricing({
      price: 5000,
      discountType: "FLAT",
      discountValue: 9000,
    });
    assert.equal(excessive.discountAmount, 5000);
    assert.equal(excessive.finalPrice, 0);
  });

  it("formats part response with finalPrice, availableStock, and low-stock flag", () => {
    const formatted = formatPartResponse(
      {
        _id: "part123",
        title: "Brake Pad",
        price: 89900,
        discountType: "NONE",
        discountValue: 0,
        quantity: 6,
        reservedQty: 2,
        lowStockThreshold: 4,
        laborCharge: 15000,
      },
      { gstPercent: 18 }
    );

    assert.equal(formatted.id, "part123");
    assert.equal(formatted.finalPrice, 89900);
    assert.equal(formatted.availableStock, 4);
    assert.equal(formatted.isLowStock, true);
    assert.equal(formatted.isOutOfStock, false);
  });
});
