import redis from '../config/redis';
import { MetricsRepository } from '../repositories/metrics.repository';
import { MetricsSummary, TimeSeriesDataPoint, ServiceDistribution, DetailedMetrics } from '../dto/metrics.dto';

const metricsRepo = new MetricsRepository();

// Problem 3: logs are written outside this API, so nothing can invalidate the cache; keep it short-lived.
const SUMMARY_CACHE_TTL_SECONDS = 30;

export class MetricsService {
  async getSummary(from?: string, to?: string): Promise<MetricsSummary> {
    // Problem 9: key by range, otherwise every range gets the first cached summary.
    const cacheKey = `metrics:summary:${from ?? ''}:${to ?? ''}`;
    const cached = await redis.get(cacheKey);

    if (cached) {
      return JSON.parse(cached);
    }

    const summary = await metricsRepo.getSummary(from, to);
    await redis.setEx(cacheKey, SUMMARY_CACHE_TTL_SECONDS, JSON.stringify(summary));

    return summary;
  }

  async getRequestsOverTime(
    interval: 'hour' | 'day' = 'hour',
    from?: string,
    to?: string,
  ): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getRequestsOverTime(interval, from, to);
  }

  async getErrorTrends(from?: string, to?: string): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getErrorTrends(from, to);
  }

  async getServiceDistribution(from?: string, to?: string): Promise<ServiceDistribution[]> {
    return await metricsRepo.getServiceDistribution(from, to);
  }

  async getDetailedMetrics(): Promise<DetailedMetrics> {
    return await metricsRepo.getDetailedMetrics();
  }
}
