export type Cfg = Record<string, unknown>;
export type Item = Record<string, unknown>;
export type Branch = "always" | "pass" | "fail";
export type StepStatus = "pending" | "running" | "success" | "failed" | "skipped" | "waiting";
export type RunStatus = "queued" | "running" | "waiting" | "paused" | "success" | "failed" | "cancelled";
export type RunMode = "live" | "test";
export type Scope = Record<string, unknown>;

export type RuntimeOptions = { retries: number; timeoutSeconds: number; onError: "fail" | "continue" };

export type FlatNode = {
  id: string;
  connectionId: string;
  connectionName: string;
  componentId: string;
  kind: string;
  name: string;
  refId: string | null;
  position: number;
  config: Cfg;
  runtime: RuntimeOptions;
};

export type FlatEdge = { id: string; from: string; to: string; branch: Branch; link: boolean };
export type FlatGraph = { deliveryPolicy?: "per_destination"; rootConnectionId: string; nodes: FlatNode[]; edges: FlatEdge[] };

export type ArticleCtx = { id: string; sourceId: string | null; sourceName: string | null };

export type NodeContext = {
  projectId: string;
  runId: string;
  mode: RunMode;
  mock: boolean;
  dryRun: boolean;
  article: ArticleCtx | null;
  node: FlatNode;
  config: Cfg;
  input: Item;
  inputs: Array<{ nodeId: string; name: string; branch: Branch; output: Item }>;
  scope: Scope;
  render: (value: string) => string;
  deadline: number;
  signal: AbortSignal;
};

export type NodeResult = { output: Item; branch?: Branch; meta?: Cfg; skip?: boolean };

export type NodeHandler = {
  kind: string;
  branching?: boolean;
  requires: string[];
  provides: string[];
  defaultTimeoutSeconds: number;
  validate?: (node: FlatNode) => string[];
  execute: (ctx: NodeContext) => Promise<NodeResult>;
};

export type Issue = { level: "error" | "warn"; code: string; nodeId?: string; message: string };

export class WorkflowError extends Error {
  status: number;
  issues?: Issue[];
  constructor(message: string, status = 400, issues?: Issue[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}
