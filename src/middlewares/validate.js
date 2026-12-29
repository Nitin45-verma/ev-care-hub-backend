import { HttpError } from "./errorHandler.js";

/**
 * Validates `req[target]` against a Zod schema and stores parsed output.
 */
export function validate(schema, target = "body") {
  return function validateMiddleware(req, _res, next) {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      const message = result.error.issues
        .map((issue) => {
          const field = issue.path.join(".");
          return field ? `${field}: ${issue.message}` : issue.message;
        })
        .join("; ");
      next(new HttpError(400, "VALIDATION_ERROR", message || "Invalid request"));
      return;
    }

    if (target === "body") {
      req.body = result.data;
    } else {
      req.validated = { ...req.validated, [target]: result.data };
    }
    next();
  };
}
