/** Passes whatever a route throws to the error handler, which Express 4 does not do for async functions. */
export const asyncRoute = (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next);
  } catch (err) {
    next(err);
  }
};
