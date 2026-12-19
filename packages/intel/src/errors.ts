/** User-actionable intel input or cache error (CLI exit code `2`). */
export class IntelInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntelInputError";
  }
}
