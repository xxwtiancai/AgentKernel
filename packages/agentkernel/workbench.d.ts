export type DeskAction = "approve" | "reject" | "handoff" | "run" | "retry" | "cancel"

export interface DeskTask {
  readonly id: string
  readonly title: string
  readonly status: string
  readonly owner: string
  readonly after: readonly string[]
  readonly actions: readonly DeskAction[]
  readonly detail: string
  readonly diff?: string
}
export interface DeskSnapshot {
  readonly workspace: string
  readonly revision: number
  readonly tasks: readonly DeskTask[]
  readonly history: readonly { id: string; task: string; text: string }[]
}
export interface DeskCommand {
  readonly id: string
  readonly key: string
  readonly action: DeskAction
  readonly revision: number
}
export interface DeskTransport {
  readonly workspaces?: readonly string[]
  read(workspace?: string): Promise<DeskSnapshot>
  act(command: DeskCommand, workspace?: string): Promise<unknown>
}
export interface DeskView {
  refresh(): Promise<void>
  focus(task: string): void
  close(): void
}
export declare function mountWorkbench(element: HTMLElement, transport: DeskTransport): DeskView
