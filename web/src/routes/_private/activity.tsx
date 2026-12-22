import { createFileRoute } from "@tanstack/react-router"

import { Badge } from "#/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card"
import { Spinner } from "#/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table"
import { useGetActivity } from "#/lib/api/generated"
import type { ActivityEvent } from "#/lib/api/generated/model"

export const Route = createFileRoute("/_private/activity")({
  component: ActivityPage,
})

const STATUS_META: Record<
  string,
  {
    variant: "secondary" | "destructive" | "warning" | "outline"
    className?: string
    label: string
  }
> = {
  success: {
    variant: "outline",
    className: "border-green-500 text-green-600 dark:text-green-400",
    label: "Success",
  },
  failure: { variant: "destructive", label: "Failure" },
  warning: { variant: "warning", label: "Warning" },
  info: { variant: "outline", className: "text-muted-foreground", label: "Info" },
}

function ActivityRow({ entry }: { entry: ActivityEvent }) {
  const status = STATUS_META[entry.status] ?? {
    variant: "outline" as const,
    className: "text-muted-foreground",
    label: entry.status,
  }
  const detail = [entry.container, entry.image].filter(Boolean).join(" · ")

  return (
    <TableRow>
      <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
        {new Date(entry.timestamp).toLocaleString()}
      </TableCell>
      <TableCell>
        <div className="font-mono text-sm">{entry.stack || "-"}</div>
        {entry.service && <div className="text-xs text-muted-foreground">{entry.service}</div>}
      </TableCell>
      <TableCell>
        <div className="font-mono text-xs">{entry.action}</div>
        {detail && (
          <div className="max-w-64 truncate text-xs text-muted-foreground" title={detail}>
            {detail}
          </div>
        )}
        {entry.message && (
          <div className="max-w-64 truncate text-xs text-muted-foreground" title={entry.message}>
            {entry.message}
          </div>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={status.variant} className={status.className}>
          {status.label}
        </Badge>
      </TableCell>
    </TableRow>
  )
}

function ActivityPage() {
  const activityQuery = useGetActivity({ limit: 200 }, { query: { refetchInterval: 2_000 } })

  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">Activity</h1>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          <CardDescription>
            Docker events and stack actions, kept in memory and cleared on restart.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {activityQuery.isLoading ? (
            <Spinner />
          ) : activityQuery.isError ? (
            <div>{activityQuery.error.message}</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Stack / Service</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activityQuery.data?.length ? (
                  activityQuery.data.map((entry) => <ActivityRow key={entry.id} entry={entry} />)
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted-foreground">
                      No activity yet.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
