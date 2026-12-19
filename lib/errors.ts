/** Normalise an unknown thrown value to the message shown to callers. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
