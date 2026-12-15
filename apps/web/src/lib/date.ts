// Problem 5: the API measures the rate limit window in seconds. An empty or invalid date is left out of the request.
export function toUnixSeconds(value: string): number | undefined {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? undefined : Math.floor(ms / 1000);
}
