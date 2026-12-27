export type ServiceErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RESTAURANT_NOT_FOUND"
  | "DISH_NOT_FOUND"
  | "ORDER_NOT_FOUND"
  | "CART_EMPTY"
  | "DIFFERENT_RESTAURANT"
  | "DIET_BLOCKED"
  | "ALLERGEN_BLOCKED"
  | "RESTAURANT_CLOSED"
  | "CONFIRMATION_NOT_FOUND"
  | "CONFIRMATION_FORBIDDEN"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_ALREADY_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "CANNOT_CANCEL"
  | "SELECTION_REQUIRED";

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ServiceErrorCode,
    message: string,
    status: number,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isServiceError(err: unknown): err is ServiceError {
  return err instanceof ServiceError;
}
