import { useQuery } from '@tanstack/react-query';
import { fetchMetricsSummary } from '../lib/api';

export function useDashboardMetrics(from?: string, to?: string) {
  return useQuery({
    // Problem 9: without the range in the key, changing dates never refetches.
    queryKey: ['metrics', 'summary', from, to],
    queryFn: () => fetchMetricsSummary(from, to),
  });
}
