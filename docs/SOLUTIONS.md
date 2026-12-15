# Fix: Resolve 10 production issues

Fixes all 10 problems in [problems.md](problems.md), with one commit per problem. A separate commit fixes the Docker health check that stopped the web app from starting.

| # | Problem | Severity | Commit |
|---|---|---|---|
| 1 | Inaccurate dashboard totals | High | `dfc380f` |
| 2 | Incomplete API log pagination | Medium | `80a23b2` |
| 3 | Dashboard metrics don't refresh | High | `d7eb3c7` |
| 4 | Combined filters return wrong results | Medium | `42ae7bf` |
| 5 | Rate limit calculations are wrong | High | `f79d9d8` |
| 6 | Failed login count is too low | High | `ff36f2d` |
| 7 | API logs endpoint is slow at scale | High | `9a15f70` |
| 8 | Non-admin users can access admin endpoint | Critical | `0af5ae3` |
| 9 | Dashboard cards and charts differ | Medium | `6104322` |
| 10 | Single-day date filter returns nothing | Medium | `1f43a75` |
| – | API health check (not in the list) | – | `f48ad28` |

## Where our findings differ from the reports

- **Problem 1:** the 15–20% inflation did not reproduce. The total already matched SQL exactly.
- **Problem 5:** for 1,000 requests in 90 seconds, the code showed 1,000 RPM, not the reported 555. RPM could be too high or too low depending on the window.
- **Problem 7:** 8–15 second responses did not occur with a local database, even with 1 million logs. They did with 10 ms of simulated network delay per round trip.
- **Problem 8:** a request without a valid token gets `401`, not the `403` in the report. A signed-in non-admin gets `403`.
- **Problem 10:** the Logs page had no date filter, so one was added.

## How to run the tests

Start the stack, then run these from the repository root. There are 51 API tests and 10 web tests.

```bash
docker compose up -d --build
```

```bash
docker run --rm --network gatewayops_default -e TEST_DATABASE_URL=postgresql://gatewayops:gatewayops_secret@postgres:5432/gatewayops -v "$PWD/apps/api:/src:ro" node:20-alpine sh -c "cp -r /src /app && cd /app && npm install --silent && npm test"
```

```bash
docker run --rm -v "$PWD/apps/web:/src:ro" node:20-alpine sh -c "cp -r /src /app && cd /app && npm install --silent && npm test"
```

The network name assumes the repository folder is called `GatewayOps`. Database tests use a temporary schema, so they never touch real tables. They are skipped if `TEST_DATABASE_URL` is not set.

---

## Bug Fix 1: Inaccurate Dashboard Totals

**Root Cause:**
The reported inflation did not reproduce: SQL, the API and the repository all returned 10,000, and the query has no join that could double-count. The defect found here was the data type. Postgres returns `COUNT` as a string, and the repository passed it through although the DTO promises a number. The cards also ignored the selected date range, which may be what the reporter saw. That is fixed under Problem 9.

**Impact:**
The API broke its own contract by returning `"10000"`. Code that added these values would have joined them as text.

**The Fix:**
```diff
- const totalRequests = countResult.count;
+ const totalRequests = Number(countResult.count);
```
The failed request, auth failure and rate limit violation counts are converted in the same way.

**Verification:**
- The API total, the dashboard and `SELECT COUNT(*) FROM api_logs` all show 10,000.
- A 45-minute range shows 2,700 in both the API and SQL.
- Tests cover logs without a user, a date range and an empty range.

**Prevention:**
- Type query results instead of casting them to `any`, so the compiler catches string counts.
- Compare API totals with SQL in automated tests.

---

## Bug Fix 2: Incomplete API Log Pagination

**Root Cause:**
1. The offset was `page * limit`, but pages start at 1, so every page was shifted by one.
2. Logs were sorted only by time, so logs sharing a timestamp could repeat or go missing between pages.
3. The Logs page read `data`, but the API returns `logs`, so no rows appeared.
4. Changing a filter kept the old page number.
5. Next stayed enabled when there were no results.

**Impact:**
The newest page of logs was never shown and the last page was always empty. The Logs page showed "0 of 10000 records".

**The Fix:**
```diff
- const offset = page * limit;
+ const offset = (page - 1) * limit;
  ...
  .orderBy('api_logs.created_at', 'desc')
+ .orderBy('api_logs.id')
```
```diff
- const logs = logsQuery.data?.data || [];
+ const logs = logsQuery.data?.logs || [];
```
The page also returns to page 1 when a filter changes, and Next is disabled when `page >= pages`.

**Verification:**
- Page 1 returns logs 1–10 (previously 11–20), and page 1,000 returns logs 9,991–10,000 (previously empty).
- Reading every page returns all 10,000 logs with no repeats (previously 9,000).
- Tests cover the first, last, partly filled and only page, shared timestamps, and the button states.

**Prevention:**
- Test the first and last page of every paginated endpoint.
- Share response types between the API and the web app, so a wrong field name fails to compile.

---

## Bug Fix 3: Dashboard Metrics Don't Refresh

**Root Cause:**
Each summary was cached in Redis for 3,600 seconds and nothing cleared it. The API has no code that writes logs, so it has no point at which to clear the cache.

**Impact:**
The cards could be up to an hour behind the database, and disagreed with the charts, which are not cached.

**The Fix:**
```diff
+ const SUMMARY_CACHE_TTL_SECONDS = 30;
  ...
- await redis.setEx(cacheKey, 3600, JSON.stringify(summary));
+ await redis.setEx(cacheKey, SUMMARY_CACHE_TTL_SECONDS, JSON.stringify(summary));
```

**Verification:**
- After inserting a row, the API still showed 10,000 at 1 second and showed 10,001 at 32 seconds.
- Tests cover reuse at 29 seconds, refresh at 30, reads not extending the cache, and each range expiring separately.

**Trade-off:** a repeated range can be up to 30 seconds old. Removing the cache would run five queries for every request.

**Prevention:**
- Agree how fresh each metric must be, and set cache times from that.
- Test what happens when a cache entry expires.

---

## Bug Fix 4: Combined Filters Return Wrong Results

**Root Cause:**
1. The status filter used `orWhere`. SQL evaluates `AND` before `OR`, so every log from the chosen service matched, whatever its status, date or endpoint.
2. The page sends `5` for "5xx", but the API looked for a status code of exactly 5.
3. An unknown service was ignored, so every log was returned.

**Impact:**
Payment Service with 5xx returned 2,000 logs instead of 200. The 5xx filter on its own returned nothing.

**The Fix:**
```diff
- if (serviceRecord) {
-   query = query.where('service_id', serviceRecord.id);
- }
+ query = serviceRecord ? query.where('service_id', serviceRecord.id) : query.whereRaw('false');
  ...
- query = query.orWhere('status_code', statusCode);
+ query = statusCode < 10
+   ? query.whereBetween('status_code', [statusCode * 100, statusCode * 100 + 99])
+   : query.where('status_code', statusCode);
```

**Verification:**

| Filter | Before | After | SQL |
|---|---|---|---|
| 5xx only | 0 | 1,000 | 1,000 |
| Payment + 5xx | 2,000 | 200 | 200 |
| Payment + 547 | 2,000 | 100 | 100 |
| Payment + 5xx + 30 minutes | 2,000 | 36 | 36 |
| Unknown service | 10,000 | 0 | 0 |

**Prevention:**
- Test filters in combination, not only one at a time.
- Validate query parameters with Zod, which the project already uses.

---

## Bug Fix 5: Rate Limit Calculations Are Wrong

**Root Cause:**
The calculation rounded down twice. Rounding the minutes turned 90 seconds into 1 minute, which made RPM too high, and turned windows under a minute into 0. Rounding the result dropped the decimals, which made RPM too low.

**Impact:**
RPM could be up to almost twice the real value, or 0 during a short burst. The default 30-day view showed 0 instead of 0.93.

**The Fix:**
```diff
- const totalMinutes = Math.floor(windowSeconds / 60);
- const rpm = totalMinutes > 0 ? Math.floor(totalRequests / totalMinutes) : 0;
+ const rpm = windowSeconds > 0 ? Math.round((totalRequests * 60 * 100) / windowSeconds) / 100 : 0;
```
The Rate Limits page now sends the range as Unix seconds. The API accepts Unix seconds and the documented ISO dates.

**Verification:**

| 1,000 requests in | Before | After |
|---|---|---|
| 30 s | 0 | 2,000 |
| 90 s | 1,000 | 666.67 |
| 119 s | 1,000 | 504.20 |
| 120 s | 500 | 500 |

Tests also cover empty, zero-length and reversed windows, and both date formats.

**Prevention:**
- Round only when displaying a value, never in the middle of a calculation.
- Test calculations with uneven inputs, not only whole minutes.

---

## Bug Fix 6: Failed Login Count Is Too Low

**Root Cause:**
Failed logins are stored under two names, `login_failure` and `failed_login`, but the queries matched only the first. The dashboard's Auth Failures card had the same bug as the Auth Stats page.

**Impact:**
In a test with 30% of failures stored as `failed_login`, both pages missed all of them.

**The Fix:**
```diff
+ export const LOGIN_FAILURE_EVENTS = ['login_failure', 'failed_login'];
  ...
- .where('event_type', 'login_failure')
+ .whereIn('event_type', LOGIN_FAILURE_EVENTS)
```

**Verification:**
- The seed data in `init.sql` contains only `login_failure`, so 107 `failed_login` events were added temporarily. Both pages went from 250 to 357, matching SQL.
- Tests cover both names together, each name alone, and that successes and token events are not counted.

**Prevention:**
- Use one name per event, enforced by a database constraint or enum.
- Include every known event type in the seed data.

---

## Bug Fix 7: API Logs Endpoint Is Slow at Scale

**Root Cause:**
1. The service name was looked up with a separate query for every log returned (N+1).
2. No index covered service and status together.

**Impact:**
A request for 1,000 logs ran 1,002 queries, so response time grew with page size and network delay.

**The Fix:**
```diff
  const logs = await query
+   .leftJoin('services', 'api_logs.service_id', 'services.id')
+   .select('api_logs.*', 'services.name as service_name')
  ...
- for (const log of logs) {
-   const service = await db('services').where('id', log.service_id).first();
-   (log as any).service_name = service?.name;
- }
```
```sql
CREATE INDEX IF NOT EXISTS idx_api_logs_service_status_created
  ON api_logs(service_id, status_code, created_at);
```
The index is in `init.sql`, `01-init-schema.sql` and a new migration. `init.sql` runs only on an empty database, so existing databases need the migration.

**Verification (1 million logs):**

| Page size | Queries | Local database | With 10 ms network delay |
|---|---|---|---|
| 10 | 12 → 2 | 24 → 24 ms | 189 → 55 ms |
| 100 | 102 → 2 | 57 → 27 ms | 1.5 s → 59 ms |
| 1,000 | 1,002 → 2 | 202 → 36 ms | 14.9 s → 80 ms |

- With the index, counting one service's 5xx logs dropped from 70 ms to 13 ms.
- Very deep pages are slightly slower (page 50,000: 275 → 363 ms), still under the 500 ms target.
- Tests check that the number of queries does not grow with page size.

**Prevention:**
- Check the number of queries per request in tests.
- Load-test with production-sized data before release.

---

## Bug Fix 8: Non-Admin Users Can Access Admin Endpoint

**Root Cause:**
1. `roleGuard('admin')` was registered after the handler. The handler sent the response first, so the check never ran.
2. `authMiddleware` was not used on any route, so `req.user` was never set. Moving the guard alone would have blocked real admins too.

**Impact:**
Anyone could read the admin metrics, even without signing in.

**The Fix:**
```diff
- router.get('/admin/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next), roleGuard('admin'));
+ const adminRouter = createAdminRouter();
+ adminRouter.get('/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next));
+ router.use('/admin', adminRouter);
```
`createAdminRouter()` applies `authMiddleware` and `roleGuard('admin')` before any route added to it, so other admin routes can reuse it.

**Verification:**

| Caller | Before | After |
|---|---|---|
| No token, or an invalid one | 200 + data | 401 |
| Viewer | 200 + data | 403 |
| Admin | 200 + data | 200 + data |

Tests also cover expired and wrongly signed tokens, a token without a role, unknown admin paths, and public routes still working.

**Prevention:**
- Protect groups of routes by default instead of one at a time.
- Test every protected route with no token, a viewer and an admin.
- Keep the JWT secret out of the repository. Anyone who can read `docker-compose.yml` can sign an admin token.

---

## Bug Fix 9: Dashboard Cards and Charts Show Different Values

**Root Cause:**
The selected range was lost in three places:
1. `page.tsx` requested the summary without `from` and `to`.
2. The React Query key did not include the range, so changing it never refetched.
3. The Redis key did not include the range, so every range got the first cached result.

**Impact:**
The cards always showed all-time numbers beside charts for the selected range.

**The Fix:**
```diff
- const summaryQuery = useQuery({ queryKey: ['metrics', 'summary'], ... });
+ const summaryQuery = useDashboardMetrics(dateRange.from, dateRange.to);
```
```diff
- queryKey: ['metrics', 'summary'],
+ queryKey: ['metrics', 'summary', from, to],
```
```diff
- const cacheKey = `metrics:summary`;
+ const cacheKey = `metrics:summary:${from ?? ''}:${to ?? ''}`;
```

**Verification:**
- For a range starting at 06:00, the cards went from 10,000 to 3,531, matching SQL and the charts.
- Tests cover changing only one end of the range, repeating a range, and sending the range to the API.

**Prevention:**
- Include every input that affects a result in its cache key.
- Use shared data hooks instead of writing queries inside pages.

---

## Bug Fix 10: Single-Day Date Filter Returns No Results

**Root Cause:**
Postgres reads a plain date as midnight, so `BETWEEN '2026-12-15' AND '2026-12-15'` covers a single instant. Longer ranges lost their last day for the same reason.

**Impact:**
Filtering by one day returned nothing, and every date range left out its last day.

**The Fix:**
```diff
- query = query.whereBetween('api_logs.created_at', [from, to]);
+ const isPlainDate = /^\d{4}-\d{2}-\d{2}$/.test(to);
+ query = query
+   .where('api_logs.created_at', '>=', from)
+   .whereRaw(isPlainDate ? 'api_logs.created_at < ?::date + 1' : 'api_logs.created_at <= ?', [to]);
```
Using "before the next day" rather than `23:59:59` also includes the last fraction of a second. The Logs page now has From and To date boxes.

**Verification:**
- The example in `problems.md` (50 logs on 1 June 2024) returns all 50 and leaves out a log just after midnight.
- Tests cover the first and last moments of a day, a leap day, a month end, ranges with times, and reversed ranges.

**Prevention:**
- Use "from the start, up to but not including the end" for all date ranges.
- Test date filters with a single day and with logs close to midnight.

---

## Extra Fix: API Health Check

**Root Cause:**
The health check ran `curl`, which is not in the `node:20-alpine` image. The API was always marked unhealthy, so `docker compose up` never started the web app.

**The Fix:**
```diff
- test: ["CMD-SHELL", "curl -s http://localhost:4000/api/v1/health | grep -q ok || exit 1"]
+ test: ["CMD-SHELL", "wget -qO- http://localhost:4000/api/v1/health | grep -q ok || exit 1"]
```

**Verification:**
The API becomes healthy within about 5 seconds and the web app starts without manual steps. The check still fails when nothing is listening.

---

## Known limitations

These were found along the way and left unchanged to keep the fixes small:

- **Time zones:** log date filters use UTC days, but the table shows local time, so a late log can appear under the next day's date. The Dashboard and Auth Stats pickers are read as UTC, and the Rate Limits picker as local time.
- **Rate limits without a date range:** RPM assumes a 60-minute window, so it is overstated. This shows if a user clears a date.
- **Peak RPM** is hardcoded to 0.
- **Text counts:** the auth stats, admin metrics, rate limit and pagination totals are still returned as strings.
- **Input checks:** negative page numbers and invalid dates return a 500, a non-numeric status code is ignored, and page size has no maximum.

## Checklist

- [x] All 10 problems investigated, with one commit each
- [x] All tests pass (51 API, 10 web)
- [x] Both production builds succeed
- [x] Each fix checked against the running app and the database
- [x] Edge cases tested
- [x] No console errors on the pages checked
