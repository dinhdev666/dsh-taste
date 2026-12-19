/** Normalise an unknown thrown value to the message shown to callers. */
export const errorMessage = (error) => error instanceof Error ? error.message : String(error);
