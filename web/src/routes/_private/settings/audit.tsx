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
import { useGetAuditLog } from "#/lib/api/generated"
import { useSession } from "#/lib/app-context/session"

export const Route = createFileRoute("/_private/settings/audit")({
  component: AuditSettings,
})

function AuditSettings() {
  const { session } = useSession()
  if (session?.user.role !== "admin") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Audit log</CardTitle>
          <CardDescription>Admin access is required to view the audit log.</CardDescription>
        </CardHeader>
      </Card>
    )
  }
  return <AuditLog />
}

function AuditLog() {
  const auditQuery = useGetAuditLog({ limit: 200 }, { query: { refetchInterval: 10_000 } })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <CardDescription>Recent mutating actions and authentication events</CardDescription>
      </CardHeader>
      <CardContent>
        {auditQuery.isLoading ? (
          <Spinner />
        ) : auditQuery.isError ? (
          <div>{auditQuery.error.message}</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>User</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auditQuery.data?.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">{entry.userName || entry.userEmail || "System"}</div>
                    {entry.userName && entry.userEmail && (
                      <div className="text-xs text-muted-foreground">{entry.userEmail}</div>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{entry.action}</TableCell>
                  <TableCell className="max-w-48 truncate font-mono text-xs" title={entry.target}>
                    {entry.target || "-"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={entry.result === "success" ? "secondary" : "destructive"}>
                      {entry.result}
                    </Badge>
                    {entry.detail && (
                      <div
                        className="mt-1 max-w-48 truncate text-xs text-muted-foreground"
                        title={entry.detail}
                      >
                        {entry.detail}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
