import { Knex } from 'knex';

// Problem 7: covers log queries that filter by service and status together.
export async function up(knex: Knex) {
  return knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_api_logs_service_status_created ON api_logs (service_id, status_code, created_at)',
  );
}

export async function down(knex: Knex) {
  return knex.raw('DROP INDEX IF EXISTS idx_api_logs_service_status_created');
}
