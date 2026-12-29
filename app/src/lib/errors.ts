/** The server answered, and said no. `message` is already plain English; `code` names a refusal a screen can do something about ("not_covered"). */
export class ApiError extends Error { constructor(readonly status: number, message: string, readonly code?: string) { super(message); } }
/** No answer: no signal, too slow, or the server is down. Worth trying again. */
export class OfflineError extends Error { constructor() { super("Can't reach JK Performance. Check your signal and try again."); } }
