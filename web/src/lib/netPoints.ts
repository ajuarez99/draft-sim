/** "+12.30 net points" / "−84.20 net points" (real minus, U+2212); zero carries no sign. Spec 080 FLEECED. */
export function signedNetPoints(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(value).toFixed(2)} net points`
}
