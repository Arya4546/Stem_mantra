"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Search, X } from "lucide-react";
import { adminApi } from "@/lib/admin-api";
import { formatDateTime, timeAgo } from "@/components/admin/format";
import { Badge, Button, Card, DateInput, EmptyState, ErrorState, Input, LoadingBlock, PageHeader, PaginationBar, Select } from "@/components/admin/ui";
import type { Pagination } from "@/types/site";

interface AuditRow {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  ip: string | null;
  createdAt: string;
  user: { id: string; fullName: string; email: string } | null;
}

interface Facets {
  entities: string[];
  actions: string[];
  users: { id: string; fullName: string; email: string }[];
}

const EMPTY = { q: "", userId: "", entity: "", action: "", from: "", to: "" };
const pretty = (v: string) => v.replace(/_/g, " ");

function actionTone(action: string): "red" | "green" | "amber" | "blue" | "slate" | "purple" {
  if (action.includes("delete")) return "red";
  if (action === "create" || action === "invite" || action === "publish" || action === "accept_invite") return "green";
  if (action.includes("login") || action === "logout") return "blue";
  if (action.includes("password") || action.includes("reset") || action.includes("sign_out")) return "purple";
  if (action === "update" || action.startsWith("bulk")) return "amber";
  return "slate";
}

export default function AuditLogPage() {
  const [filters, setFilters] = useState(EMPTY);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => ({ ...f, q: q.trim() }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    try {
      const result = await adminApi.get<AuditRow[]>("/admin/audit", { ...filters, page, limit: 50 });
      setRows(result.data);
      setPagination(result.pagination ?? null);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [filters, page]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    adminApi
      .get<Facets>("/admin/audit/facets")
      .then(({ data }) => setFacets(data))
      .catch(() => undefined);
  }, []);

  const set = (key: keyof typeof EMPTY, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };
  const active = Object.entries(filters).some(([, v]) => v !== "") || q !== "";

  return (
    <div>
      <PageHeader title="Audit log" description="Every sign-in and every change made in the admin: who, what, when and from where. Only Super Admins can see this page." />

      <Card>
        <div className="grid grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_auto_auto_auto] gap-2 px-4 py-3 border-b border-slate-100">
          <div className="relative col-span-2 lg:col-span-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search details or IP" className="pl-9 h-10" aria-label="Search the audit log" />
          </div>
          <Select value={filters.userId} onChange={(e) => set("userId", e.target.value)} className="h-10" aria-label="User">
            <option value="">All users</option>
            {facets?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </Select>
          <Select value={filters.entity} onChange={(e) => set("entity", e.target.value)} className="h-10" aria-label="Area">
            <option value="">All areas</option>
            {facets?.entities.map((v) => (
              <option key={v} value={v}>
                {pretty(v)}
              </option>
            ))}
          </Select>
          <Select value={filters.action} onChange={(e) => set("action", e.target.value)} className="h-10" aria-label="Action">
            <option value="">All actions</option>
            {facets?.actions.map((v) => (
              <option key={v} value={v}>
                {pretty(v)}
              </option>
            ))}
          </Select>
          <DateInput value={filters.from} max={filters.to || undefined} onChange={(v) => set("from", v)} placeholder="From" className="h-10 lg:w-40" aria-label="From date" />
          <DateInput value={filters.to} min={filters.from || undefined} onChange={(v) => set("to", v)} placeholder="To" className="h-10 lg:w-40" aria-label="To date" />
          {active ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-10"
              icon={<X className="w-4 h-4" />}
              onClick={() => {
                setQ("");
                setFilters(EMPTY);
                setPage(1);
              }}
            >
              Clear
            </Button>
          ) : (
            <span className="hidden lg:block" />
          )}
        </div>

        {error && !rows ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : !rows ? (
          <LoadingBlock />
        ) : rows.length === 0 ? (
          <EmptyState icon={<History className="w-6 h-6" />} title="Nothing found" description={active ? "Try different filters." : "Activity will appear here."} />
        ) : (
          <>
            {/* Table on desktop, stacked rows on phones */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wider text-slate-500 border-b border-slate-100">
                    <th className="px-4 py-2.5 font-semibold">When</th>
                    <th className="px-4 py-2.5 font-semibold">Who</th>
                    <th className="px-4 py-2.5 font-semibold">Action</th>
                    <th className="px-4 py-2.5 font-semibold">Details</th>
                    <th className="px-4 py-2.5 font-semibold">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className="align-top hover:bg-slate-50/60">
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600" title={formatDateTime(r.createdAt)}>
                        {formatDateTime(r.createdAt)}
                        <span className="block text-xs text-slate-400">{timeAgo(r.createdAt)}</span>
                      </td>
                      <td className="px-4 py-3">
                        {r.user ? (
                          <>
                            <span className="font-semibold text-slate-800">{r.user.fullName}</span>
                            <span className="block text-xs text-slate-500">{r.user.email}</span>
                          </>
                        ) : (
                          <span className="text-slate-400">Deleted user / system</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge tone={actionTone(r.action)}>{pretty(r.action)}</Badge>
                        <span className="block text-xs text-slate-500 mt-1">{pretty(r.entity)}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 break-words max-w-md">{r.summary ?? "—"}</td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-500 whitespace-nowrap">{r.ip ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="md:hidden divide-y divide-slate-100">
              {rows.map((r) => (
                <li key={r.id} className="px-4 py-3 text-sm">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone={actionTone(r.action)}>{pretty(r.action)}</Badge>
                    <span className="text-xs text-slate-500">{pretty(r.entity)}</span>
                    <span className="ml-auto text-xs text-slate-400">{timeAgo(r.createdAt)}</span>
                  </div>
                  <p className="mt-1 font-semibold text-slate-800">{r.user?.fullName ?? "Deleted user / system"}</p>
                  {r.summary && <p className="text-slate-600 break-words">{r.summary}</p>}
                  <p className="text-xs text-slate-400 mt-0.5">
                    {formatDateTime(r.createdAt)}
                    {r.ip ? ` · ${r.ip}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
        {pagination && <PaginationBar page={pagination.page} totalPages={pagination.totalPages} total={pagination.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
