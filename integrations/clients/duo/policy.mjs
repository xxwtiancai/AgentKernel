// Model votes are proposals. The application checks the live allocation before committing.
export function validateReview({ capacity, occupied }, policy, review) {
  if (review.maximum + occupied !== capacity ||
      (review.decision === "accept" && policy.slots !== review.maximum)) {
    throw new Error("Review conflicts with available capacity");
  }
}
