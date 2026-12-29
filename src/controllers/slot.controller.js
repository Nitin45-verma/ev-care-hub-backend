import { getSlotsForDate } from "../services/slotService.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const listSlots = asyncHandler(async (req, res) => {
  const { date } = req.validated.query;
  const result = await getSlotsForDate(date);
  sendSuccess(res, result);
});
