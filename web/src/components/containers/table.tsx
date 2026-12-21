import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/ssr/ArrowSquareOut"
import { Link } from "@tanstack/react-router"
import type { ColumnDef, ColumnFiltersState } from "@tanstack/react-table"

import { useGetContainersStats } from "#/lib/api/generated"
import type { ContainerInfo, ContainerStats } from "#/lib/api/generated/model"
import { useSession } from "#/lib/app-context/session"
import { formatSize } from "#/lib/utils"

import { StatusBadge } from "../status-badge"
import {
  DataTable,
  type DataTableFeatures,
  FilterableHeader,
  SortableHeader,
  TableSearch,
} from "../ui/data-table"
import { ContainerActions } from "./container-actions"

type Props = {
  showStack?: boolean
  data: ContainerInfo[]
  isLoading: boolean
  initialFilters?: ColumnFiltersState
}

export const ContainersTable = ({ data, isLoading, showStack = true, initialFilters }: Props) => {
  const { isAdmin } = useSession()
  const statsQuery = useGetContainersStats({ query: { refetchInterval: 5000 } })
  const statsMap = new Map<string, ContainerStats>(
    (statsQuery.data ?? []).map((s) => [s.containerId, s]),
  )

  const columns: (ColumnDef<DataTableFeatures, ContainerInfo> | false)[] = [
    !showStack && {
      accessorKey: "serviceName",
      header: ({ column }) => <SortableHeader column={column} label="Service" />,
      cell: ({ row }) => <span className="font-mono text-sm">{row.getValue("serviceName")}</span>,
    },
    {
      accessorKey: "name",
      filterFn: "includesString",
      header: ({ column }) => <SortableHeader column={column} label="Name" />,
      cell: ({ row }) => <span className="font-mono text-sm">{row.getValue("name")}</span>,
    },
    showStack && {
      accessorKey: "stack",
      header: ({ column }) => <SortableHeader column={column} label="Stack" />,
      cell: ({ row }) => {
        const stack: string | null = row.getValue("stack")
        return stack ? (
          <Link
            to="/stacks/$name"
            params={{ name: stack }}
            className="font-mono text-sm hover:underline"
          >
            {stack}
          </Link>
        ) : (
          <span className="font-mono text-sm text-muted-foreground">-</span>
        )
      },
      sortFn: (a, b) => a.original.stack?.localeCompare(b.original.stack ?? "") ?? 0,
    },
    {
      accessorKey: "image",
      header: ({ column }) => <SortableHeader column={column} label="Image" />,
      cell: ({ row }) => (
        <span className="font-mono text-sm text-muted-foreground">{row.getValue("image")}</span>
      ),
    },
    {
      accessorKey: "status",
      header: ({ column }) => (
        <FilterableHeader
          items={[
            { label: "Status", value: "all" },
            { label: "Healthy", value: "healthy" },
            { label: "Unhealthy", value: "unhealthy" },
            { label: "Running", value: "running" },
            { label: "Stopped", value: "stopped" },
          ]}
          column={column}
          disabled={isLoading}
        />
      ),
      cell: ({ row }) => <StatusBadge status={row.getValue("status")} />,
    },
    {
      accessorKey: "uptime",
      header: ({ column }) => <SortableHeader column={column} label="Uptime" />,
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">{row.getValue("uptime")}</span>
      ),
    },
    {
      id: "usage",
      header: "Usage",
      cell: ({ row }) => {
        const stats = statsMap.get(row.original.id)
        if (!stats) return <span className="text-sm text-muted-foreground">-</span>
        return (
          <span
            className="font-mono text-sm whitespace-nowrap"
            title={`Net Rx ${formatSize(stats.networkRx)} / Tx ${formatSize(stats.networkTx)} · Disk R ${formatSize(stats.blockRead)} / W ${formatSize(stats.blockWrite)} · ${stats.pids} PIDs`}
          >
            {stats.cpuPercent.toFixed(2)}% · {formatSize(stats.memoryUsed)}
            {stats.memoryLimit > 0 ? ` / ${formatSize(stats.memoryLimit)}` : ""}
          </span>
        )
      },
      enableSorting: false,
    },
    {
      accessorKey: "ports",
      header: "Ports",
      cell: ({ row }) => {
        const ports = row.getValue<ContainerInfo["ports"] | null>("ports") ?? []
        return ports.length ? (
          <div className="font-mono text-sm">
            {ports.map((p) => (
              <a
                key={p.hostPort}
                href={`http://${p.hostName}:${p.hostPort}`}
                target="_blank"
                rel="noopener noreferrer"
                className="block hover:underline"
              >
                {p.hostPort}:{p.containerPort}/{p.protocol}
              </a>
            ))}
          </div>
        ) : (
          "-"
        )
      },
      enableSorting: false,
    },
    {
      accessorKey: "urls",
      header: "URLs",
      cell: ({ row }) => {
        const urls = row.getValue<ContainerInfo["urls"] | null>("urls") ?? []
        return urls.length ? (
          <div className="text-sm">
            {urls.map((u) => (
              <a
                key={u}
                href={u}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 hover:underline"
              >
                {u.replace("https://", "")}
                <ArrowSquareOutIcon className="size-3" />
              </a>
            ))}
          </div>
        ) : (
          "-"
        )
      },
      enableSorting: false,
    },
    isAdmin && {
      id: "actions",
      cell: ({ row }) => (
        <div className="text-right">
          <ContainerActions container={row.original} />
        </div>
      ),
    },
  ]
  return (
    <DataTable
      columns={columns.filter((c): c is ColumnDef<DataTableFeatures, ContainerInfo> => Boolean(c))}
      data={data}
      isLoading={isLoading}
      initialFilters={initialFilters}
      toolbar={
        showStack
          ? (table) => (
              <div className="mb-3 flex flex-row-reverse">
                <TableSearch table={table} columnId="name" placeholder="Search containers..." />
              </div>
            )
          : undefined
      }
    />
  )
}
