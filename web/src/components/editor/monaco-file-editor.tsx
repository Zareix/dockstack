import { Editor, loader } from "@monaco-editor/react"
import { ClipboardTextIcon, CopyIcon } from "@phosphor-icons/react"
import * as monaco from "monaco-editor"
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker"
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker"
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker"
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker"
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker"
import { configureMonacoYaml } from "monaco-yaml"
import { useRef } from "react"
import { toast } from "sonner"

import { Button } from "#/components/ui/button"
import { Spinner } from "#/components/ui/spinner"

const COMPOSE_SCHEMA_URL =
  "https://raw.githubusercontent.com/compose-spec/compose-spec/master/schema/compose-spec.json"

declare global {
  interface Window {
    IS_MONACO_YAML_CONFIGURED?: boolean
  }
}

window.MonacoEnvironment = {
  getWorker(_, label) {
    switch (label) {
      case "yaml":
        return new Worker(new URL("./yaml.worker.js", import.meta.url), {
          type: "module",
        })
      case "json":
        return new JsonWorker()
      case "css":
      case "scss":
      case "less":
        return new CssWorker()
      case "html":
      case "handlebars":
      case "razor":
        return new HtmlWorker()
      case "typescript":
      case "javascript":
        return new TsWorker()
      default:
        return new EditorWorker()
    }
  },
}
loader.config({ monaco })

const EXTENSION_LANGUAGES: Record<string, string> = {
  yaml: "yaml",
  yml: "yaml",
  json: "json",
  jsonc: "json",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  py: "python",
  go: "go",
  rs: "rust",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  xml: "xml",
  svg: "xml",
  md: "markdown",
  markdown: "markdown",
  sql: "sql",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  toml: "ini",
  properties: "ini",
  dockerfile: "dockerfile",
}

function detectLanguage(filename: string): string {
  const base = filename.split("/").pop()?.toLowerCase() ?? ""
  if (base === ".env" || base.startsWith(".env.")) return "ini"
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile"
  const dot = base.lastIndexOf(".")
  if (dot <= 0) return "plaintext"
  return EXTENSION_LANGUAGES[base.slice(dot + 1)] ?? "plaintext"
}

type MonacoFileEditorProps = {
  value: string
  filename?: string
  onChange?: (value: string) => void
  readOnly?: boolean
}

export default function MonacoFileEditor({
  value,
  filename = "file.yaml",
  onChange,
  readOnly = false,
}: MonacoFileEditorProps) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)

  async function handleCopy() {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return
    const selection = editor.getSelection()
    const text =
      selection && !selection.isEmpty() ? model.getValueInRange(selection) : model.getValue()
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      toast.error("Failed to copy")
    }
  }

  async function handlePaste() {
    const editor = editorRef.current
    const selection = editor?.getSelection()
    if (!editor || !selection) return
    try {
      const text = await navigator.clipboard.readText()
      editor.executeEdits("paste", [{ range: selection, text, forceMoveMarkers: true }])
      editor.focus()
    } catch {
      toast.error("Failed to paste")
    }
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0">
          <Editor
            value={value}
            path={filename}
            language={detectLanguage(filename)}
            theme="vs-dark"
            loading={<Spinner />}
            onMount={(editor) => {
              editorRef.current = editor
            }}
            beforeMount={(m) => {
              if (window.IS_MONACO_YAML_CONFIGURED) return
              configureMonacoYaml(m, {
                enableSchemaRequest: true,
                hover: true,
                completion: true,
                validate: true,
                format: { enable: true },
                schemas: [
                  {
                    uri: COMPOSE_SCHEMA_URL,
                    fileMatch: [
                      "**/compose.yaml",
                      "**/compose.yml",
                      "**/compose.*.yaml",
                      "**/compose.*.yml",
                      "**/docker-compose.yml",
                      "**/docker-compose.yaml",
                      "**/docker-compose.*.yml",
                      "**/docker-compose.*.yaml",
                    ],
                  },
                ],
              })
              window.IS_MONACO_YAML_CONFIGURED = true
            }}
            options={{
              automaticLayout: true,
              readOnly,
              minimap: { enabled: false },
              fontSize: 13,
              fontFamily: "var(--font-mono)",
              scrollBeyondLastLine: false,
              wordWrap: "off",
              tabSize: 2,
            }}
            onChange={(v) => onChange?.(v ?? "")}
          />
        </div>
      </div>
      <div className="absolute top-2 right-2 flex items-center gap-2 md:hidden">
        <Button size="icon-sm" variant="outline" onClick={handleCopy}>
          <CopyIcon data-icon="inline-start" />
        </Button>
        {!readOnly && (
          <Button size="icon-sm" variant="outline" onClick={handlePaste}>
            <ClipboardTextIcon data-icon="inline-start" />
          </Button>
        )}
      </div>
    </div>
  )
}
