import { createFileRoute, Outlet, useLocation, useNavigate } from "@tanstack/react-router"

import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs"
import { useSession } from "#/lib/app-context/session"

export const Route = createFileRoute("/_private/settings")({
  component: SettingsLayout,
})

function SettingsLayout() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { session } = useSession()
  const tab = pathname.replace("/settings/", "")
  const isAdmin = session?.user.role === "admin"

  return (
    <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
      <div className="flex flex-col gap-6">
        <Tabs
          value={tab}
          onValueChange={(value) => {
            if (
              value !== "account" &&
              value !== "security" &&
              value !== "users" &&
              value !== "audit"
            )
              return
            if ((value === "users" || value === "audit") && !isAdmin) return
            navigate({ to: `/settings/${value}` })
          }}
        >
          <TabsList>
            <TabsTrigger value="account">Account</TabsTrigger>
            <TabsTrigger value="security">Security</TabsTrigger>
            {isAdmin && <TabsTrigger value="users">Users</TabsTrigger>}
            {isAdmin && <TabsTrigger value="audit">Audit log</TabsTrigger>}
          </TabsList>
        </Tabs>
        <Outlet />
      </div>
    </div>
  )
}
