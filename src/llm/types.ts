// Gemini-shaped conversation types. Parts are kept exactly as the model sent them, so thought
// signatures on function calls survive into the next request.

export interface FunctionCall {
  name: string;
  args?: Record<string, unknown>;
  id?: string;
}

export interface Part {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: FunctionCall;
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
}

export interface Content {
  role: 'user' | 'model';
  parts: Part[];
}

export interface Schema {
  type: 'OBJECT' | 'STRING' | 'INTEGER' | 'NUMBER' | 'BOOLEAN' | 'ARRAY';
  description?: string;
  enum?: string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
}

export interface ToolDecl {
  name: string;
  description: string;
  parameters?: Schema;
}

export interface LlmRequest {
  system: string;
  contents: Content[];
  tools: ToolDecl[];
}

export type LlmEvent =
  | { type: 'text'; text: string }
  | { type: 'call'; name: string; args: Record<string, unknown> }
  | { type: 'done'; parts: Part[] };

export interface Llm {
  readonly name: string;
  stream(req: LlmRequest, signal: AbortSignal): AsyncIterable<LlmEvent>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}
