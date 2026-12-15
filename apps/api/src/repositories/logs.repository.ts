import { db } from '../config/database';
import { ApiLog } from '../types';
import { LogsQueryParams } from '../dto/logs.dto';
import { PaginationMeta } from '../dto/pagination.dto';

export class LogsRepository {
  async findAll(params: LogsQueryParams & { page: number; limit: number }) {
    const { page, limit, service, statusCode, from, to, search } = params;

    let query = db('api_logs');

    if (service) {
      const serviceRecord = await db('services').where('slug', service).first();
      // Problem 4: an unknown service must match no logs, not all of them.
      query = serviceRecord ? query.where('service_id', serviceRecord.id) : query.whereRaw('false');
    }

    if (statusCode) {
      // Problem 4: filters combine with AND. A single digit is a group: 5 means 500-599.
      query = statusCode < 10
        ? query.whereBetween('status_code', [statusCode * 100, statusCode * 100 + 99])
        : query.where('status_code', statusCode);
    }

    if (from && to) {
      // Problem 10: a plain end date means midnight, so include everything before the next day.
      const isPlainDate = /^\d{4}-\d{2}-\d{2}$/.test(to);
      query = query
        .where('api_logs.created_at', '>=', from)
        .whereRaw(isPlainDate ? 'api_logs.created_at < ?::date + 1' : 'api_logs.created_at <= ?', [to]);
    }

    if (search) {
      query = query.where('endpoint', 'like', `%${search}%`);
    }

    const total = await query.clone().count('* as count').first() as any;
    // Problem 2: pages start at 1, so page 1 must skip nothing.
    const offset = (page - 1) * limit;

    // Problem 7: join the service name instead of running one extra query per log.
    const logs = await query
      .leftJoin('services', 'api_logs.service_id', 'services.id')
      .select('api_logs.*', 'services.name as service_name')
      .orderBy('api_logs.created_at', 'desc')
      // Problem 2: logs sharing a timestamp need a fixed order, or pages repeat and miss rows.
      .orderBy('api_logs.id')
      .limit(limit)
      .offset(offset);

    return {
      logs: logs as ApiLog[],
      meta: {
        page,
        limit,
        total: total.count,
        pages: Math.ceil(total.count / limit),
      } as PaginationMeta,
    };
  }

  async findById(id: string): Promise<ApiLog | null> {
    return await db('api_logs').where('id', id).first();
  }
}
