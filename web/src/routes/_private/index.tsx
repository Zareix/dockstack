import {
  ArrowCircleUpIcon,
  DownloadIcon,
  PauseIcon,
  PlayIcon,
  ArrowsClockwiseIcon,
  SquareIcon,
} from "@phosphor-icons/react"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"

import { StackActionDialog } from "#/components/stacks/action-dialog"
import { CreateStackButton } from "#/components/stacks/create-stack-dialog"
import { StatusBadge } from "#/components/status-badge"
import { Badge } from "#/components/ui/badge"
import { Button } from "#/components/ui/button"
import {
  DataTable,
  type DataTableFeatures,
  FilterableHeader,
  SortableHeader,
  TableSearch,
} from "#/components/ui/data-table"
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip"
import {
  getGetImagesStaleQueryKey,
  getGetStacksDriftQueryKey,
  getGetStacksQueryKey,
  getGetStacksUpdatesQueryKey,
  useGetStacks,
  useGetStacksDrift,
  useGetStacksUpdates,
  usePostStackActionDown,
  usePostStackActionPull,
  usePostStackActionRestart,
  usePostStackActionStop,
  usePostStackActionUp,
} from "#/lib/api/generated/default/default"
import type { Stack } from "#/lib/api/generated/model"
import { streamStackAction } from "#/lib/api/sse"
import { useSession } from "#/lib/app-context/session"

export const Route = createFileRoute("/_private/")({
  component: Home,
})

function StackActions({ name, updateAvailable }: { name: string; updateAvailable: boolean }) {
  const queryClient = useQueryClient()
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: getGetStacksQueryKey() })
    queryClient.invalidateQueries({ queryKey: getGetStacksUpdatesQueryKey() })
    queryClient.invalidateQueries({ queryKey: getGetStacksDriftQueryKey() })
    queryClient.invalidateQueries({ queryKey: getGetImagesStaleQueryKey() })
  }

  const upMutation = usePostStackActionUp({
    mutation: {
      onError: (e) => toast.error(e.message),
      onSuccess: () => {
        toast.success(`"${name}" started`)
        invalidate()
      },
    },
  })
  const stopMutation = usePostStackActionStop({
    mutation: {
      onError: (e) => toast.error(e.message),
      onSuccess: () => {
        toast.success(`"${name}" stopped`)
        invalidate()
      },
    },
  })
  const downMutation = usePostStackActionDown({
    mutation: {
      onError: (e) => toast.error(e.message),
      onSuccess: () => {
        toast.success(`"${name}" down`)
        invalidate()
      },
    },
  })
  const restartMutation = usePostStackActionRestart({
    mutation: {
      onError: (e) => toast.error(e.message),
      onSuccess: () => {
        toast.success(`"${name}" restarted`)
        invalidate()
      },
    },
  })
  const pullMutation = usePostStackActionPull({
    mutation: {
      onError: (e) => toast.error(e.message),
      onSuccess: () => {
        toast.success(`"${name}" pulled`)
        invalidate()
      },
    },
  })

  const anyPending =
    upMutation.isPending ||
    stopMutation.isPending ||
    downMutation.isPending ||
    restartMutation.isPending ||
    pullMutation.isPending

  const actions = [
    { label: "Pull", icon: DownloadIcon, onClick: () => pullMutation.mutate({ name }) },
    {
      label: "Restart",
      icon: ArrowsClockwiseIcon,
      onClick: () => restartMutation.mutate({ name }),
    },
    { label: "Stop", icon: PauseIcon, onClick: () => stopMutation.mutate({ name }) },
    { label: "Down", icon: SquareIcon, onClick: () => downMutation.mutate({ name }) },
    { label: "Up", icon: PlayIcon, onClick: () => upMutation.mutate({ name }) },
  ]

  return (
    <div className="flex items-center justify-end gap-1">
      {updateAvailable && (
        <StackActionDialog
          title={`Updating ${name}`}
          action={streamStackAction(name, "update")}
          onDone={invalidate}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-orange-500"
            title="Update"
            aria-label="Update"
          >
            <ArrowCircleUpIcon className="size-4" />
          </Button>
        </StackActionDialog>
      )}
      {actions.map(({ label, icon: Icon, onClick }) => (
        <Tooltip key={label}>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={onClick}
                disabled={anyPending}
                aria-label={label}
              >
                <Icon className="size-4" />
              </Button>
            }
          />
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
}

function Home() {
  const navigate = useNavigate()
  const { isAdmin } = useSession()
  const stacksQuery = useGetStacks({
    query: { refetchInterval: 5000 },
  })
  const updatesQuery = useGetStacksUpdates({
    query: { refetchInterval: 60_000, staleTime: 60_000, retry: 1 },
  })
  const driftQuery = useGetStacksDrift({
    query: { refetchInterval: 30_000, staleTime: 30_000, retry: 1 },
  })

  const columns: (ColumnDef<DataTableFeatures, Stack> | false)[] = [
    {
      accessorKey: "name",
      filterFn: "includesString",
      header: ({ column }) => <SortableHeader column={column} label="Name" />,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-mono">
          {row.getValue("name")}
          {updatesQuery.data?.[row.original.name] === "outdated" && (
            <Badge variant="warning">Update</Badge>
          )}
          {driftQuery.data?.[row.original.name] === "outdated" && (
            <Tooltip>
              <TooltipTrigger render={<Badge variant="warning">Drift</Badge>} />
              <TooltipContent>
                Compose file or .env changed since the containers were created
              </TooltipContent>
            </Tooltip>
          )}
        </span>
      ),
    },
    {
      accessorKey: "status",
      filterFn: (row, columnId, filterValue) => {
        const status: Stack["status"] = row.getValue(columnId)
        if (filterValue === "running") return status === "running" || status === "healthy"
        return status === filterValue
      },
      header: ({ column }) => (
        <FilterableHeader
          items={[
            { label: "Status", value: "all" },
            { label: "Running", value: "running" },
            { label: "Down", value: "down" },
            { label: "Stopped", value: "stopped" },
          ]}
          column={column}
          disabled={stacksQuery.isLoading}
        />
      ),
      cell: ({ row }) => <StatusBadge status={row.getValue("status")} />,
    },
    isAdmin && {
      id: "actions",
      cell: ({ row }) => (
        <div className="text-right" data-row-action>
          <StackActions
            name={row.original.name}
            updateAvailable={updatesQuery.data?.[row.original.name] === "outdated"}
          />
        </div>
      ),
    },
  ]

  return (
    <>
      <div className="mb-6 flex items-center">
        <h1 className="text-3xl font-bold">Stacks</h1>
        {isAdmin && (
          <div className="ml-auto flex items-center gap-2">
            <CreateStackButton />
          </div>
        )}
      </div>
      <DataTable
        columns={columns.filter((c): c is ColumnDef<DataTableFeatures, Stack> => Boolean(c))}
        data={stacksQuery.data ?? []}
        isLoading={stacksQuery.isLoading}
        toolbar={(table) => (
          <div className="mb-3 flex flex-row-reverse">
            <TableSearch table={table} columnId="name" placeholder="Search stacks..." />
          </div>
        )}
        onRowClick={({ name }) => navigate({ to: "/stacks/$name", params: { name } })}
        getRowAriaLabel={({ name }) => `Open stack ${name}`}
      />
    </>
  )
}
