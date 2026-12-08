import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AuditLogEntry } from "../types/admin";

interface AuditLogsViewProps {
  api: AdminApiClient;
}

export function AuditLogsView({ api }: AuditLogsViewProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadLogs = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const data = await api.listAuditLogs(targetPage, 25);
        setLogs(data.audit_logs);
        setPage(data.pagination.page);
        setTotalPages(data.pagination.total_pages);
        setTotalCount(data.pagination.total_count);
      } catch (err) {
        setErrorMessage(err instanceof AdminApiError ? err.message : "Unable to load audit logs.");
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadLogs(page);
  }, [loadLogs, page]);

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-neutral-950">Audit Logs</h2>
          <p className="mt-1 text-sm text-neutral-600">
            Immutable append-only record of staff administration and compliance actions (
            {totalCount} total).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLogs(page)}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {errorMessage}
        </div>
      )}

      <div
        className="overflow-hidden rounded-xl border"
        style={{
          backgroundColor: "var(--ambros-white)",
          borderColor: "var(--ambros-hairline)",
        }}
      >
        {loading ? (
          <div className="p-8 text-center text-sm text-neutral-600">Loading audit trail...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-neutral-600">
            No audit entries recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
              <thead className="bg-neutral-50 text-xs font-semibold uppercase tracking-wider text-neutral-600">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor Role</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 bg-white">
                {logs.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-600">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="inline-flex rounded-md bg-neutral-100 px-2 py-0.5 font-mono text-xs font-semibold text-neutral-900">
                        {entry.action}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs font-medium text-neutral-800">
                      {entry.actor_role}
                      {entry.actor_staff_user_id ? ` (#${entry.actor_staff_user_id})` : ""}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-neutral-700">
                      {entry.target_type}#{entry.target_id}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                      {Object.keys(entry.metadata_json).length > 0
                        ? JSON.stringify(entry.metadata_json)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-xs text-neutral-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              Next
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
