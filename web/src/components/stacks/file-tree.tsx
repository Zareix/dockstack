import {
  CaretRightIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  PlusIcon,
} from "@phosphor-icons/react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { Button } from "#/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#/components/ui/collapsible"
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
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "#/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip"
import { usePostStacksNameFilesContent } from "#/lib/api/generated"
import type { StackFileEntry } from "#/lib/api/generated/model"
import { cn } from "#/lib/utils"

type TreeNode =
  | {
      type: "dir"
      name: string
      path: string
      children: TreeNode[]
    }
  | {
      type: "file"
      name: string
      path: string
      entry: StackFileEntry
    }

function sortNodes(nodes: TreeNode[], composeFile: string, isRoot: boolean) {
  nodes.sort((a, b) => {
    if (isRoot) {
      const rank = (node: TreeNode) => {
        if (node.type === "file" && node.path === composeFile) return 0
        if (node.type === "file" && node.path === ".env") return 1
        return 2
      }
      const diff = rank(a) - rank(b)
      if (diff !== 0) return diff
    }
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  for (const node of nodes) {
    if (node.type === "dir") {
      sortNodes(node.children, composeFile, false)
    }
  }
}

function buildTree(files: StackFileEntry[], composeFile: string): TreeNode[] {
  const root: TreeNode[] = []
  const dirs = new Map<string, Extract<TreeNode, { type: "dir" }>>()

  for (const entry of files) {
    const parts = entry.path.split("/")
    let list = root
    let current = ""

    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i]
      current = current ? `${current}/${name}` : name
      let dir = dirs.get(current)
      if (!dir) {
        dir = { type: "dir", name, path: current, children: [] }
        dirs.set(current, dir)
        list.push(dir)
      }
      list = dir.children
    }

    list.push({
      type: "file",
      name: parts[parts.length - 1],
      path: entry.path,
      entry,
    })
  }

  sortNodes(root, composeFile, true)
  return root
}

function validateRelativeFilePath(value: string, existingPaths: Set<string>): string | null {
  const trimmed = value.trim()
  if (!trimmed) return "File path is required"
  if (trimmed.includes("\\") || trimmed.includes("\0")) return "Invalid characters in path"
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) {
    return "Path must be relative and cannot start or end with /"
  }
  const parts = trimmed.split("/")
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return "Path cannot contain empty, '.', or '..' segments"
  }
  if (existingPaths.has(trimmed)) return "A file at this path already exists"
  return null
}

function CreateFileDialog({
  stackName,
  existingPaths,
  onCreated,
}: {
  stackName: string
  existingPaths: Set<string>
  onCreated: (path: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [filePath, setFilePath] = useState("")
  const [error, setError] = useState<string | null>(null)

  const createMutation = usePostStacksNameFilesContent({
    mutation: {
      onSuccess: (res) => {
        setOpen(false)
        setFilePath("")
        setError(null)
        onCreated(res.path)
        toast.success(`Created ${res.path}`)
      },
      onError: (err) => {
        setError(err.message)
        toast.error(err.message)
      },
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = filePath.trim()
    const validationError = validateRelativeFilePath(trimmed, existingPaths)
    if (validationError) {
      setError(validationError)
      return
    }
    setError(null)
    createMutation.mutate({
      name: stackName,
      data: { path: trimmed, content: "" },
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setFilePath("")
          setError(null)
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <DialogTrigger
              render={
                <Button variant="ghost" size="icon-xs" aria-label="New file">
                  <PlusIcon />
                </Button>
              }
            />
          }
        />
        <TooltipContent>New file</TooltipContent>
      </Tooltip>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New file</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-2">
            <Label htmlFor="stack-new-file-path">File path</Label>
            <Input
              id="stack-new-file-path"
              placeholder="compose.override.yaml or config/nginx.conf"
              className="font-mono text-xs"
              value={filePath}
              onChange={(e) => {
                setFilePath(e.target.value)
                if (error) setError(null)
              }}
              aria-invalid={!!error}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              Relative to the stack directory. Nested paths create folders automatically.
            </p>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={createMutation.isPending || !filePath.trim()}>
              {createMutation.isPending ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TreeNodeItem({
  node,
  nested,
  selectedPath,
  dirtyPaths,
  collapsed,
  onToggleDir,
  onSelect,
}: {
  node: TreeNode
  nested: boolean
  selectedPath: string
  dirtyPaths: Set<string>
  collapsed: Set<string>
  onToggleDir: (path: string) => void
  onSelect: (path: string) => void
}) {
  const Item = nested ? SidebarMenuSubItem : SidebarMenuItem

  if (node.type === "dir") {
    const isOpen = !collapsed.has(node.path)
    return (
      <Item>
        <Collapsible open={isOpen} onOpenChange={() => onToggleDir(node.path)}>
          <CollapsibleTrigger
            render={
              <SidebarMenuSubButton
                render={<button type="button" />}
                size="sm"
                className="w-full cursor-pointer text-left font-mono text-muted-foreground hover:text-sidebar-accent-foreground [&>svg]:size-3.5 [&>svg]:text-muted-foreground"
                title={node.path}
              >
                <CaretRightIcon
                  className={cn("size-3! transition-transform duration-150", isOpen && "rotate-90")}
                />
                {isOpen ? <FolderOpenIcon /> : <FolderIcon />}
                <span className="truncate">{node.name}</span>
              </SidebarMenuSubButton>
            }
          />
          <CollapsibleContent>
            <SidebarMenuSub className="mr-0 ml-2.5 gap-0.5 py-0.5 pr-0 pl-2">
              {node.children.map((child) => (
                <TreeNodeItem
                  key={child.path}
                  node={child}
                  nested
                  selectedPath={selectedPath}
                  dirtyPaths={dirtyPaths}
                  collapsed={collapsed}
                  onToggleDir={onToggleDir}
                  onSelect={onSelect}
                />
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </Collapsible>
      </Item>
    )
  }

  const active = node.path === selectedPath
  const dirty = dirtyPaths.has(node.path)

  return (
    <Item>
      <SidebarMenuSubButton
        render={<button type="button" />}
        size="sm"
        isActive={active}
        onClick={() => onSelect(node.path)}
        className={cn(
          "w-full cursor-pointer text-left font-mono data-active:font-medium [&>svg]:size-3.5",
          node.entry.binary && "text-muted-foreground [&>svg]:opacity-60",
        )}
        title={node.path}
        aria-current={active ? "page" : undefined}
      >
        {node.entry.binary ? <FileIcon /> : <FileTextIcon />}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        {node.entry.binary && (
          <span className="shrink-0 font-sans text-[10px] text-muted-foreground">bin</span>
        )}
        {dirty && (
          <span
            className="size-1.5 shrink-0 rounded-full bg-primary"
            aria-label="Unsaved changes"
          />
        )}
      </SidebarMenuSubButton>
    </Item>
  )
}

export function StackFileTree({
  stackName,
  files,
  composeFile,
  selectedPath,
  dirtyPaths,
  onSelect,
  onCreated,
  readOnly = false,
  isLoading = false,
}: {
  stackName: string
  files: StackFileEntry[]
  composeFile: string
  selectedPath: string
  dirtyPaths: Set<string>
  onSelect: (path: string) => void
  onCreated: (path: string) => void
  readOnly?: boolean
  isLoading?: boolean
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const tree = useMemo(() => buildTree(files, composeFile), [files, composeFile])
  const existingPaths = useMemo(() => new Set(files.map((f) => f.path)), [files])

  const toggleDir = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const handleCreated = (path: string) => {
    const parts = path.split("/")
    if (parts.length > 1) {
      setCollapsed((prev) => {
        const next = new Set(prev)
        let cur = ""
        for (let i = 0; i < parts.length - 1; i++) {
          cur = cur ? `${cur}/${parts[i]}` : parts[i]
          next.delete(cur)
        }
        return next
      })
    }
    onCreated(path)
  }

  return (
    <aside
      aria-label="Stack files"
      className="flex w-full shrink-0 flex-col rounded-lg border border-sidebar-border bg-sidebar text-sidebar-foreground md:w-56 lg:w-60"
    >
      <div className="flex items-center justify-between border-b border-sidebar-border px-2.5 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">Files</span>
        {!readOnly && (
          <CreateFileDialog
            stackName={stackName}
            existingPaths={existingPaths}
            onCreated={handleCreated}
          />
        )}
      </div>
      <div className="max-h-48 overflow-y-auto p-1.5 md:max-h-[70vh]">
        {isLoading ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">Loading...</p>
        ) : tree.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">No files</p>
        ) : (
          <SidebarMenu className="gap-0.5">
            {tree.map((node) => (
              <TreeNodeItem
                key={node.path}
                node={node}
                nested={false}
                selectedPath={selectedPath}
                dirtyPaths={dirtyPaths}
                collapsed={collapsed}
                onToggleDir={toggleDir}
                onSelect={onSelect}
              />
            ))}
          </SidebarMenu>
        )}
      </div>
    </aside>
  )
}
