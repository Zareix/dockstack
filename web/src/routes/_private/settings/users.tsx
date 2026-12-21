import { PlusIcon } from "@phosphor-icons/react"
import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"

import { Badge } from "#/components/ui/badge"
import { Button } from "#/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog"
import { Input } from "#/components/ui/input"
import { Label } from "#/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table"
import {
  getGetUsersQueryKey,
  useGetUsers,
  usePatchUsersId,
  usePostUsers,
} from "#/lib/api/generated"
import { useSession } from "#/lib/app-context/session"

export const Route = createFileRoute("/_private/settings/users")({
  component: UsersSettings,
})

const ROLE_ITEMS = [
  { label: "Viewer", value: "viewer" },
  { label: "Admin", value: "admin" },
]

function UsersSettings() {
  const { session } = useSession()
  if (session?.user.role !== "admin") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Users</CardTitle>
          <CardDescription>Admin access is required to manage users.</CardDescription>
        </CardHeader>
      </Card>
    )
  }
  return <UsersManager currentUserId={session.user.id} />
}

function UsersManager({ currentUserId }: { currentUserId: string }) {
  const queryClient = useQueryClient()
  const usersQuery = useGetUsers()

  const updateUser = usePatchUsersId({
    mutation: {
      onSuccess: () => {
        toast.success("User updated")
        queryClient.invalidateQueries({ queryKey: getGetUsersQueryKey() })
      },
      onError: (e) => toast.error(e.message),
    },
  })

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Users</CardTitle>
          <CardDescription>
            Admins can manage stacks and resources. Viewers have read-only access.
          </CardDescription>
        </div>
        <CreateUserDialog />
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {usersQuery.data?.map((user) => {
              const isSelf = user.id === currentUserId
              return (
                <TableRow key={user.id}>
                  <TableCell>
                    <div className="font-medium">{user.name}</div>
                    <div className="text-xs text-muted-foreground">{user.email}</div>
                    {user.username && (
                      <div className="font-mono text-xs text-muted-foreground">
                        @{user.username}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={user.role}
                      onValueChange={(role) => {
                        if (!role) return
                        updateUser.mutate({ id: user.id, data: { role } })
                      }}
                      items={ROLE_ITEMS}
                      disabled={isSelf || updateUser.isPending}
                    >
                      <SelectTrigger size="sm" aria-label={`Role for ${user.email}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLE_ITEMS.map((role) => (
                          <SelectItem key={role.value} value={role.value}>
                            {role.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.disabled ? "destructive" : "secondary"}>
                      {user.disabled ? "Disabled" : "Active"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isSelf || updateUser.isPending}
                      onClick={() =>
                        updateUser.mutate({ id: user.id, data: { disabled: !user.disabled } })
                      }
                    >
                      {user.disabled ? "Enable" : "Disable"}
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function CreateUserDialog() {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()

  const createUser = usePostUsers({
    mutation: {
      onSuccess: () => {
        toast.success("User created")
        queryClient.invalidateQueries({ queryKey: getGetUsersQueryKey() })
        setOpen(false)
        form.reset()
      },
      onError: (e) => toast.error(e.message),
    },
  })

  const form = useForm({
    defaultValues: {
      name: "",
      email: "",
      username: "",
      password: "",
      role: "viewer",
    },
    onSubmit: ({ value }) => {
      const username = value.username.trim()
      createUser.mutate({
        data: {
          name: value.name,
          email: value.email,
          password: value.password,
          role: value.role,
          ...(username ? { username } : {}),
        },
      })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) form.reset()
      }}
    >
      <DialogTrigger
        render={
          <Button size="sm">
            <PlusIcon data-icon="inline-start" weight="regular" />
            New user
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create user</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            form.handleSubmit()
          }}
          className="flex flex-col gap-4"
        >
          <form.Field name="name">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label htmlFor="user-name">Name</Label>
                <Input
                  id="user-name"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
          <form.Field name="email">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label htmlFor="user-email">Email</Label>
                <Input
                  id="user-email"
                  type="email"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                />
              </div>
            )}
          </form.Field>
          <form.Field name="username">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label htmlFor="user-username">Username (optional)</Label>
                <Input
                  id="user-username"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
          <form.Field name="password">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label htmlFor="user-password">Password</Label>
                <Input
                  id="user-password"
                  type="password"
                  autoComplete="new-password"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                />
              </div>
            )}
          </form.Field>
          <form.Field name="role">
            {(field) => (
              <div className="flex flex-col gap-2">
                <Label>Role</Label>
                <Select
                  value={field.state.value}
                  onValueChange={(value) => field.handleChange(value ?? "viewer")}
                  items={ROLE_ITEMS}
                >
                  <SelectTrigger className="w-full" aria-label="Role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_ITEMS.map((role) => (
                      <SelectItem key={role.value} value={role.value}>
                        {role.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </form.Field>
          <DialogFooter>
            <Button type="submit" disabled={createUser.isPending}>
              {createUser.isPending ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
