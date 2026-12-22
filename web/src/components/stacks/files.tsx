import {
  FileIcon,
  InfoIcon,
  PlusIcon,
  SidebarSimpleIcon,
  SquareSplitVerticalIcon,
  TabsIcon,
  WarningIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react"
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/ssr/FloppyDisk"
import { useQueryClient } from "@tanstack/react-query"
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { toast } from "sonner"

import { StackFileTree } from "#/components/stacks/file-tree"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "#/components/ui/alert"
import { Button } from "#/components/ui/button"
import { Spinner } from "#/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip"
import {
  getGetStacksDriftQueryKey,
  getGetStacksNameFilesContentQueryKey,
  getGetStacksNameFilesQueryKey,
  getGetStacksNameFilesTreeQueryKey,
  getGetStacksNameQueryKey,
  useGetStacksNameFiles,
  useGetStacksNameFilesContent,
  useGetStacksNameFilesTree,
  usePostStacksNameEnv,
  usePostStacksNameValidate,
  usePutStacksNameFiles,
  usePutStacksNameFilesContent,
} from "#/lib/api/generated"
import type { ComposeDiagnostics, StackFileEntry } from "#/lib/api/generated/model"
import { useSession } from "#/lib/app-context/session"
import { cn } from "#/lib/utils"

const Editor = lazy(() => import("#/components/editor/monaco-file-editor"))

type ViewMode = "tabs" | "split"

const VIEW_MODE_KEY = "dockstack:stack-files-view"
const FILE_TREE_KEY = "dockstack:stack-files-tree"

function readViewMode(): ViewMode {
  if (typeof window === "undefined") return "tabs"
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === "split" ? "split" : "tabs"
  } catch {
    return "tabs"
  }
}

function useViewMode() {
  const [mode, setMode] = useState<ViewMode>(readViewMode)
  const update = (next: ViewMode) => {
    setMode(next)
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, next)
    } catch {
      // localStorage can be unavailable in private or restricted contexts.
    }
  }
  return [mode, update] as const
}

function readFileTreeOpen(): boolean {
  if (typeof window === "undefined") return true
  try {
    return window.localStorage.getItem(FILE_TREE_KEY) !== "hidden"
  } catch {
    return true
  }
}

function useFileTreeOpen() {
  const [open, setOpen] = useState<boolean>(readFileTreeOpen)
  const update = (next: boolean) => {
    setOpen(next)
    try {
      window.localStorage.setItem(FILE_TREE_KEY, next ? "open" : "hidden")
    } catch {
      // localStorage can be unavailable in private or restricted contexts.
    }
  }
  return [open, update] as const
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function EditorPane({
  filename,
  value,
  onChange,
  showLabel = true,
  readOnly = false,
  className,
}: {
  filename: string
  value: string
  onChange: (value: string) => void
  showLabel?: boolean
  readOnly?: boolean
  className?: string
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      {showLabel && <p className="font-mono text-xs text-muted-foreground">{filename}</p>}
      <div className="h-[60vh] md:h-[70vh]">
        <Suspense fallback={<Spinner />}>
          <Editor value={value} filename={filename} onChange={onChange} readOnly={readOnly} />
        </Suspense>
      </div>
    </div>
  )
}

function BinaryFilePlaceholder({ entry }: { entry: StackFileEntry }) {
  return (
    <div className="flex h-[60vh] flex-col items-center justify-center gap-2 rounded-md border border-dashed text-center text-sm text-muted-foreground md:h-[70vh]">
      <FileIcon className="size-8 opacity-60" />
      <p className="font-mono text-xs text-foreground">{entry.path}</p>
      <p>Binary files cannot be edited ({formatFileSize(entry.size)}).</p>
    </div>
  )
}

function FileTreeToggle({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  const label = open ? "Hide file tree" : "Show file tree"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => onChange(!open)}
            aria-label={label}
            aria-pressed={open}
          >
            <SidebarSimpleIcon weight={open ? "fill" : "regular"} />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function ViewModeToggle({
  mode,
  onChange,
}: {
  mode: ViewMode
  onChange: (mode: ViewMode) => void
}) {
  const next: ViewMode = mode === "split" ? "tabs" : "split"
  const label = mode === "split" ? "Switch to tab view" : "Switch to split view"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => onChange(next)}
            aria-label={label}
          >
            {mode === "split" ? <TabsIcon /> : <SquareSplitVerticalIcon className="md:rotate-90" />}
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function FilesToolbar({
  leading,
  fileTreeOpen,
  onFileTreeOpenChange,
  viewMode,
  onViewModeChange,
  showCreate,
  onCreateEnv,
  createPending,
  onSave,
  savePending,
  dirty,
  readOnly = false,
}: {
  leading?: ReactNode
  fileTreeOpen: boolean
  onFileTreeOpenChange: (open: boolean) => void
  viewMode: ViewMode
  onViewModeChange: (mode: ViewMode) => void
  showCreate: boolean
  onCreateEnv: () => void
  createPending: boolean
  onSave: () => void
  savePending: boolean
  dirty: boolean
  readOnly?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {leading}
      {showCreate && !readOnly && (
        <Button variant="outline" size="sm" onClick={onCreateEnv} disabled={createPending}>
          <PlusIcon data-icon="inline-start" />
          Create .env
        </Button>
      )}
      <div className="ml-auto flex items-center gap-2">
        <FileTreeToggle open={fileTreeOpen} onChange={onFileTreeOpenChange} />
        <ViewModeToggle mode={viewMode} onChange={onViewModeChange} />
        {!readOnly && (
          <Button size="sm" onClick={onSave} disabled={savePending || !dirty}>
            {savePending ? (
              "Saving..."
            ) : (
              <>
                <FloppyDiskIcon /> Save
              </>
            )}
          </Button>
        )}
      </div>
    </div>
  )
}

function CreateEnvPlaceholder({
  onCreate,
  pending,
  readOnly = false,
}: {
  onCreate: () => void
  pending: boolean
  readOnly?: boolean
}) {
  if (readOnly) {
    return <p className="text-sm text-muted-foreground">No .env file</p>
  }
  return (
    <div className="flex items-center rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      <Button variant="ghost" onClick={onCreate} disabled={pending}>
        <PlusIcon data-icon="inline-start" />
        Create .env
      </Button>
    </div>
  )
}

function SplitEditors({
  composeFile,
  compose,
  envContent,
  onComposeChange,
  onEnvChange,
  onCreateEnv,
  createPending,
  readOnly = false,
}: {
  composeFile: string
  compose: string
  envContent: string | undefined
  onComposeChange: (value: string) => void
  onEnvChange: (value: string) => void
  onCreateEnv: () => void
  createPending: boolean
  readOnly?: boolean
}) {
  return (
    <div data-split-view className="grid gap-4 md:grid-cols-12">
      <EditorPane
        className="md:col-span-7"
        filename={composeFile}
        value={compose}
        onChange={onComposeChange}
        readOnly={readOnly}
      />
      <div className="md:col-span-5">
        {envContent !== undefined ? (
          <EditorPane
            filename=".env"
            value={envContent}
            onChange={onEnvChange}
            readOnly={readOnly}
          />
        ) : (
          <CreateEnvPlaceholder
            onCreate={onCreateEnv}
            pending={createPending}
            readOnly={readOnly}
          />
        )}
      </div>
    </div>
  )
}

function DiagnosticsPanel({
  diagnostics,
  onAddMissingEnv,
  onClearUnusedEnv,
  readOnly = false,
}: {
  diagnostics: ComposeDiagnostics | null
  onAddMissingEnv: (keys: string[]) => void
  onClearUnusedEnv: () => void
  readOnly?: boolean
}) {
  const validation = diagnostics?.validation
  const errors = validation?.errors ?? []
  const warnings = validation?.warnings ?? []
  const unused = diagnostics?.env.unused ?? []
  const missing = diagnostics?.env.missing ?? []

  return (
    <div className="space-y-2">
      {validation && !validation.composeAvailable && (
        <Alert>
          <InfoIcon />
          <AlertTitle>Validation unavailable</AlertTitle>
          <AlertDescription>
            docker compose CLI not found; the files were saved without validation.
          </AlertDescription>
        </Alert>
      )}
      {errors.length > 0 && (
        <Alert variant="destructive">
          <WarningIcon />
          <AlertTitle>Compose validation failed</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {errors.map((error, index) => (
                <li key={`${index}-${error}`}>{error}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {warnings.length > 0 && (
        <Alert>
          <WarningIcon />
          <AlertTitle>Compose warnings</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {(missing.length > 0 || unused.length > 0) && (
        <Alert variant="warning">
          <WarningOctagonIcon />
          <AlertTitle>Env variables</AlertTitle>
          <AlertDescription>
            <div className="mt-1 space-y-1 text-xs">
              {missing.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Missing:</span>
                  <span className="font-mono">{missing.join(", ")}</span>
                </div>
              )}
              {unused.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Unused:</span>
                  <span className="font-mono">{unused.join(", ")}</span>
                </div>
              )}
            </div>
          </AlertDescription>
          {!readOnly && (
            <AlertAction className="flex gap-2">
              {missing.length > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  className="border-current text-current"
                  onClick={() => onAddMissingEnv(missing)}
                >
                  Add missing to .env
                </Button>
              )}
              {unused.length > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  className="border-current text-current"
                  onClick={onClearUnusedEnv}
                >
                  Clear unused
                </Button>
              )}
            </AlertAction>
          )}
        </Alert>
      )}
    </div>
  )
}

function envKeys(content: string) {
  const keys = new Set<string>()
  for (const line of content.split("\n")) {
    const trimmed = line.trim().replace(/^export /, "")
    if (!trimmed || trimmed.startsWith("#")) continue
    const key = trimmed.split("=")[0]?.trim()
    if (key) keys.add(key)
  }
  return keys
}

export function StackFiles({ stackName }: { stackName: string }) {
  const queryClient = useQueryClient()
  const { isAdmin } = useSession()
  const readOnly = !isAdmin

  const [compose, setCompose] = useState("")
  const [envContent, setEnvContent] = useState<string | undefined>(undefined)
  const [diagnostics, setDiagnostics] = useState<ComposeDiagnostics | null>(null)
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [extraDrafts, setExtraDrafts] = useState<Record<string, string>>({})
  const [extraBase, setExtraBase] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [viewMode, setViewMode] = useViewMode()
  const [fileTreeOpen, setFileTreeOpen] = useFileTreeOpen()
  const composeDirty = useRef(false)
  const envDirty = useRef(false)
  const validationSeq = useRef(0)

  const filesQuery = useGetStacksNameFiles(stackName)
  const treeQuery = useGetStacksNameFilesTree(stackName)
  const treeFiles = treeQuery.data ?? []
  const savedCompose = filesQuery.data?.compose
  const composeFile = filesQuery.data?.composeFile

  const tab = activeTab ?? composeFile
  const isCoreFile = !!tab && (tab === composeFile || tab === ".env")
  const selectedEntry = useMemo(
    () => (tab ? treeFiles.find((f) => f.path === tab) : undefined),
    [treeFiles, tab],
  )
  const isSelectedBinary = !isCoreFile && !!selectedEntry?.binary

  const extraFileQuery = useGetStacksNameFilesContent(
    stackName,
    { path: tab ?? "" },
    {
      query: {
        enabled: !!tab && !isCoreFile && !isSelectedBinary,
        retry: false,
      },
    },
  )

  const saveMutation = usePutStacksNameFiles()
  const saveExtraMutation = usePutStacksNameFilesContent()
  const validateMutation = usePostStacksNameValidate()

  const createDotEnvMutation = usePostStacksNameEnv({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesQueryKey(stackName) })
        queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesTreeQueryKey(stackName) })
        queryClient.invalidateQueries({ queryKey: getGetStacksDriftQueryKey() })
        setActiveTab(".env")
        toast.success("Created .env")
      },
      onError: (error) => toast.error(error.message),
    },
  })

  useEffect(() => {
    validationSeq.current++
    composeDirty.current = false
    envDirty.current = false
    setActiveTab(null)
    setEnvContent(undefined)
    setDiagnostics(null)
    setExtraDrafts({})
    setExtraBase({})
  }, [stackName])

  useEffect(() => {
    if (!filesQuery.data) return
    if (!composeDirty.current) setCompose(filesQuery.data.compose)
    if (!envDirty.current) setEnvContent(filesQuery.data.env ?? undefined)
  }, [filesQuery.data])

  useEffect(() => {
    const data = extraFileQuery.data
    if (!data) return
    setExtraBase((prev) =>
      prev[data.path] === data.content ? prev : { ...prev, [data.path]: data.content },
    )
  }, [extraFileQuery.data])

  useEffect(() => {
    const seq = ++validationSeq.current
    if (savedCompose === undefined || compose.trim() === "") return
    const timer = setTimeout(() => {
      validateMutation.mutate(
        { name: stackName, data: { compose, env: envContent } },
        {
          onSuccess: (data) => {
            if (seq === validationSeq.current) setDiagnostics(data)
          },
        },
      )
    }, 800)
    return () => clearTimeout(timer)
  }, [compose, envContent, savedCompose, stackName])

  const composeIsDirty = !!filesQuery.data && compose !== filesQuery.data.compose
  const envIsDirty = !!filesQuery.data && envContent !== (filesQuery.data.env ?? undefined)
  const coreDirty = composeIsDirty || envIsDirty

  const dirtyExtraPaths = useMemo(
    () =>
      Object.entries(extraDrafts)
        .filter(([path, value]) => value !== (extraBase[path] ?? ""))
        .map(([path]) => path),
    [extraDrafts, extraBase],
  )

  const dirtyPaths = useMemo(() => {
    const set = new Set<string>(dirtyExtraPaths)
    if (composeIsDirty && composeFile) set.add(composeFile)
    if (envIsDirty) set.add(".env")
    return set
  }, [dirtyExtraPaths, composeIsDirty, composeFile, envIsDirty])

  const isDirty = coreDirty || dirtyExtraPaths.length > 0
  const showEnvTab = envContent !== undefined || activeTab === ".env"

  const changeCompose = (value: string) => {
    setCompose(value)
    composeDirty.current = true
  }

  const changeEnv = (value: string) => {
    setEnvContent(value)
    envDirty.current = true
  }

  const changeExtraFile = (path: string, value: string) => {
    setExtraDrafts((prev) => ({ ...prev, [path]: value }))
  }

  const addMissingEnvKeys = (keys: string[]) => {
    const existing = envKeys(envContent ?? "")
    const additions = keys.filter((key) => !existing.has(key))
    if (additions.length === 0) return
    const current = envContent ?? ""
    const prefix = current === "" || current.endsWith("\n") ? current : `${current}\n`
    setEnvContent(`${prefix}${additions.map((key) => `${key}=`).join("\n")}\n`)
    envDirty.current = true
    if (viewMode === "tabs") setActiveTab(".env")
  }

  const clearUnusedEnvKeys = () => {
    const unused = diagnostics?.env.unused ?? []
    if (envContent === undefined || unused.length === 0) return
    const unusedSet = new Set(unused)
    let removed = 0
    const lines = envContent.split("\n").filter((line) => {
      const trimmed = line.trim().replace(/^export /, "")
      if (!trimmed || trimmed.startsWith("#")) return true
      const key = trimmed.split("=")[0]?.trim()
      if (key && unusedSet.has(key)) {
        removed++
        return false
      }
      return true
    })
    if (removed === 0) return
    setEnvContent(lines.join("\n"))
    envDirty.current = true
  }

  const save = async () => {
    if (!filesQuery.data || saving) return
    setSaving(true)
    try {
      if (coreDirty) {
        const data = await saveMutation.mutateAsync({
          name: stackName,
          data: {
            compose,
            composeFile: filesQuery.data.composeFile,
            env: envContent,
          },
        })
        composeDirty.current = false
        envDirty.current = false
        setDiagnostics(data.diagnostics)
        queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesQueryKey(stackName) })
        queryClient.invalidateQueries({ queryKey: getGetStacksNameQueryKey(stackName) })
      }

      for (const path of dirtyExtraPaths) {
        const content = extraDrafts[path]
        await saveExtraMutation.mutateAsync({
          name: stackName,
          data: { path, content },
        })
        setExtraBase((prev) => ({ ...prev, [path]: content }))
        setExtraDrafts((prev) => {
          const next = { ...prev }
          delete next[path]
          return next
        })
        queryClient.setQueryData(getGetStacksNameFilesContentQueryKey(stackName, { path }), {
          path,
          content,
        })
      }

      queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesTreeQueryKey(stackName) })
      queryClient.invalidateQueries({ queryKey: getGetStacksDriftQueryKey() })
      toast.success("Saved")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save")
    } finally {
      setSaving(false)
    }
  }

  const createEnv = () => createDotEnvMutation.mutate({ name: stackName })

  const handleFileCreated = (path: string) => {
    queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesTreeQueryKey(stackName) })
    if (path === ".env" || path === composeFile) {
      queryClient.invalidateQueries({ queryKey: getGetStacksNameFilesQueryKey(stackName) })
    } else {
      queryClient.setQueryData(getGetStacksNameFilesContentQueryKey(stackName, { path }), {
        path,
        content: "",
      })
      setExtraBase((prev) => ({ ...prev, [path]: "" }))
    }
    setActiveTab(path)
  }

  const renderExtraEditor = (path: string, showLabel: boolean) => {
    if (selectedEntry?.binary) {
      return <BinaryFilePlaceholder entry={selectedEntry} />
    }
    if (extraFileQuery.error) {
      return (
        <Alert variant="destructive">
          <WarningIcon />
          <AlertTitle>Unable to open {path}</AlertTitle>
          <AlertDescription>{extraFileQuery.error.message}</AlertDescription>
        </Alert>
      )
    }
    if (extraFileQuery.isPending && !(path in extraDrafts)) {
      return (
        <div className="flex h-[60vh] items-center justify-center rounded-md border md:h-[70vh]">
          <Spinner />
        </div>
      )
    }
    const value = path in extraDrafts ? extraDrafts[path] : (extraFileQuery.data?.content ?? "")
    return (
      <EditorPane
        showLabel={showLabel}
        filename={path}
        value={value}
        onChange={(next) => changeExtraFile(path, next)}
        readOnly={readOnly}
      />
    )
  }

  return (
    <>
      {filesQuery.isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {filesQuery.error && <p className="text-sm text-destructive">{filesQuery.error.message}</p>}
      {filesQuery.data && tab && (
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          {fileTreeOpen && (
            <StackFileTree
              stackName={stackName}
              files={treeFiles}
              composeFile={filesQuery.data.composeFile}
              selectedPath={tab}
              dirtyPaths={dirtyPaths}
              onSelect={setActiveTab}
              onCreated={handleFileCreated}
              readOnly={readOnly}
              isLoading={treeQuery.isLoading}
            />
          )}
          <div className="min-w-0 flex-1">
            {viewMode === "tabs" ? (
              <Tabs
                value={tab}
                onValueChange={(value) => setActiveTab(String(value))}
                className="gap-0"
              >
                <FilesToolbar
                  leading={
                    <TabsList className="dark rounded-b-none bg-[#1e1e1e]">
                      <TabsTrigger
                        value={filesQuery.data.composeFile}
                        className="font-mono text-xs"
                      >
                        {filesQuery.data.composeFile}
                      </TabsTrigger>
                      {showEnvTab && (
                        <TabsTrigger value=".env" className="font-mono text-xs">
                          .env
                        </TabsTrigger>
                      )}
                      {!isCoreFile && (
                        <TabsTrigger value={tab} className="font-mono text-xs">
                          {tab}
                        </TabsTrigger>
                      )}
                    </TabsList>
                  }
                  fileTreeOpen={fileTreeOpen}
                  onFileTreeOpenChange={setFileTreeOpen}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  showCreate={envContent === undefined}
                  onCreateEnv={createEnv}
                  createPending={createDotEnvMutation.isPending}
                  onSave={save}
                  savePending={saving}
                  dirty={isDirty}
                  readOnly={readOnly}
                />
                <TabsContent value={tab}>
                  {isCoreFile ? (
                    <EditorPane
                      showLabel={false}
                      filename={tab}
                      value={tab === filesQuery.data.composeFile ? compose : (envContent ?? "")}
                      onChange={tab === filesQuery.data.composeFile ? changeCompose : changeEnv}
                      readOnly={readOnly}
                    />
                  ) : (
                    renderExtraEditor(tab, false)
                  )}
                </TabsContent>
              </Tabs>
            ) : (
              <div className="flex flex-col">
                <FilesToolbar
                  fileTreeOpen={fileTreeOpen}
                  onFileTreeOpenChange={setFileTreeOpen}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  showCreate={false}
                  onCreateEnv={createEnv}
                  createPending={createDotEnvMutation.isPending}
                  onSave={save}
                  savePending={saving}
                  dirty={isDirty}
                  readOnly={readOnly}
                />
                {isCoreFile ? (
                  <SplitEditors
                    composeFile={filesQuery.data.composeFile}
                    compose={compose}
                    envContent={envContent}
                    onComposeChange={changeCompose}
                    onEnvChange={changeEnv}
                    onCreateEnv={createEnv}
                    createPending={createDotEnvMutation.isPending}
                    readOnly={readOnly}
                  />
                ) : (
                  renderExtraEditor(tab, true)
                )}
              </div>
            )}
            {(diagnostics || validateMutation.isPending) && (
              <div className="mt-4">
                <DiagnosticsPanel
                  diagnostics={diagnostics}
                  onAddMissingEnv={addMissingEnvKeys}
                  onClearUnusedEnv={clearUnusedEnvKeys}
                  readOnly={readOnly}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
