import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { listAuditLogs } from '@/lib/dataService';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';

function formatTimestamp(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString();
  }
  return String(ts);
}

export function AuditPage() {
  const logsQuery = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => listAuditLogs(100),
  });

  const logs = logsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Governance & Accountability"
        title="Audit Log"
        description="Append-only record of course, taxonomy, image, question, and access mutations."
      />

      {logsQuery.isLoading ? (
        <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading audit trail…</Card>
      ) : logs.length === 0 ? (
        <EmptyState
          title="No audit events yet"
          description="Administrative actions across courses, taxonomy, images, and questions will appear here automatically."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-muted)]">
                <th className="py-3 px-4 font-semibold">Timestamp</th>
                <th className="py-3 px-4 font-semibold">Actor</th>
                <th className="py-3 px-4 font-semibold">Action</th>
                <th className="py-3 px-4 font-semibold">Target</th>
                <th className="py-3 px-4 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id} className="border-b border-[var(--border)] last:border-b-0">
                  <td className="py-2.5 px-4 text-xs font-mono-num text-[var(--ink-muted)] whitespace-nowrap">
                    {formatTimestamp(log.at)}
                  </td>
                  <td className="py-2.5 px-4 text-xs">
                    <div className="font-medium text-[var(--ink)]">{log.actorEmail ?? log.actorUid}</div>
                    <div className="text-[var(--ink-muted)] capitalize">{log.actorRole}</div>
                  </td>
                  <td className="py-2.5 px-4 font-mono-num text-xs text-[var(--ink)]">{log.action}</td>
                  <td className="py-2.5 px-4 text-xs text-[var(--ink-muted)]">
                    {log.targetType}: {log.targetId}
                  </td>
                  <td className="py-2.5 px-4 text-xs font-mono-num text-[var(--ink-muted)] max-w-xs truncate">
                    {log.after ? JSON.stringify(log.after) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
