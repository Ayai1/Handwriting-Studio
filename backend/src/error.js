export class StudioError extends Error {
  constructor(status, message) { super(message); this.status = status; }
  static invalid(message) { return new StudioError(422, message); }
  static missing(message) { return new StudioError(404, message); }
}
