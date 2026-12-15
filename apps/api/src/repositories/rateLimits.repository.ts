import { db } from '../config/database';
import { RateLimitViolation } from '../types';

// Problem 5: the web app sends Unix seconds; ISO dates keep working for other API callers.
const toUnixSeconds = (value: string) =>
  /^\d+$/.test(value) ? Number(value) : new Date(value).getTime() / 1000;

export class RateLimitsRepository {
  async getSummary(from?: string, to?: string): Promise<any> {
    const start = from && to ? toUnixSeconds(from) : 0;
    const end = from && to ? toUnixSeconds(to) : 3600;
    const range: [Date, Date] = [new Date(start * 1000), new Date(end * 1000)];

    let query = db('rate_limit_violations');
    if (from && to) {
      query = query.whereBetween('created_at', range);
    }

    const totalViolations = await query.clone().count('*').first() as any;

    let requestsQuery = db('rate_limit_violations');
    if (from && to) {
      requestsQuery = requestsQuery.whereBetween('window_start', range);
    }
    const requestsResult = await requestsQuery.sum('request_count').first() as any;
    const totalRequests = requestsResult.sum || 0;

    const windowSeconds = end - start;
    // Problem 5: use exact seconds; flooring to whole minutes broke windows like 30s or 90s.
    const rpm = windowSeconds > 0 ? Math.round((totalRequests * 60 * 100) / windowSeconds) / 100 : 0;

    return {
      total_violations: totalViolations.count,
      requests_per_minute: rpm,
      peak_rpm: 0,
    };
  }

  async getViolations(from?: string, to?: string): Promise<RateLimitViolation[]> {
    let query = db('rate_limit_violations');
    if (from && to) {
      query = query.whereBetween('created_at', [from, to]);
    }
    return await query.orderBy('created_at', 'desc');
  }

  async getTopOffenders(): Promise<any[]> {
    return await db('rate_limit_violations')
      .select('user_id', 'service_id')
      .count('* as violation_count')
      .sum('request_count')
      .groupBy('user_id', 'service_id')
      .orderBy('violation_count', 'desc')
      .limit(10);
  }
}
