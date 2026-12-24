//! The generation pipeline for one clip: connector -> extract -> lint/repair -> sandbox
//! validation -> (retry with the error, at most MAX_RETRIES times). Pure orchestration: the
//! connector call and the sandbox are injected, so it is unit-testable.

import { extractHtml, lintClip, repairClip } from "./clip";
import { retryUserPrompt } from "./prompts";
import type { JobEnvelope } from "./types";

export const MAX_RETRIES = 2;

export type FailureKind =
  | "rate_limited"
  | "auth"
  | "invalid_request"
  | "cancelled"
  | "internal"
  | "content";

export class PipelineError extends Error {
  constructor(
    message: string,
    public kind: FailureKind,
    public retryAfterSec?: number | null,
    /** Raw material for the job log: the last reply that failed validation. */
    public detail?: string,
  ) {
    super(message);
  }
}

/**
 * The model's reply text from a job's terminal envelope (what the backend returns when the job
 * ends). Throws the matching PipelineError for an `error` event, or when there is no terminal
 * envelope at all.
 */
export function replyFromTerminal(env: JobEnvelope | null): string {
  if (env && env.kind === "event") {
    const ev = env.event;
    if (ev.type === "result") return ev.text;
    if (ev.type === "error") throw new PipelineError(ev.message, ev.kind, ev.retry_after_sec);
  }
  throw new PipelineError("The connector finished without a result.", "internal");
}

export interface ConnectorCall {
  system: string;
  prompt: string;
}

export interface ValidationOutcome {
  errors: string[];
  info?: { duration: number; props: Record<string, unknown>; camera: unknown };
}

export interface PipelineDeps {
  /** Calls the connector and resolves with the model's full reply text. Throws PipelineError. */
  call(req: ConnectorCall, attempt: number): Promise<string>;
  validate(html: string): Promise<ValidationOutcome>;
  onStatus(
    status: "running" | "validating" | "retrying",
    message: string,
    attempt: number,
  ): void;
}

export interface PipelineResult {
  html: string;
  props: Record<string, unknown>;
  duration: number;
  attempts: number;
  repairs: string[];
}

export async function runClipPipeline(
  first: ConnectorCall,
  deps: PipelineDeps,
): Promise<PipelineResult> {
  let req = first;
  let lastHtml = "";
  let lastProblems: string[] = [];
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    deps.onStatus(
      attempt === 0 ? "running" : "retrying",
      attempt === 0 ? "generating" : `retry ${attempt} of ${MAX_RETRIES}`,
      attempt,
    );
    const reply = await deps.call(req, attempt);

    const extracted = extractHtml(reply);
    let problems: string[] = [];
    let html = extracted ?? "";
    const repairs: string[] = [];
    if (!extracted) {
      problems = [
        "The reply did not contain an HTML document in a ```html code block.",
      ];
    } else {
      const r = repairClip(extracted);
      html = r.html;
      repairs.push(...r.fixed);
      problems = lintClip(html);
    }

    if (problems.length === 0) {
      deps.onStatus("validating", "checking the clip in the sandbox", attempt);
      const v = await deps.validate(html);
      if (v.errors.length === 0 && v.info) {
        return {
          html,
          props: v.info.props,
          duration: v.info.duration,
          attempts: attempt + 1,
          repairs,
        };
      }
      problems = v.errors;
    }

    lastHtml = html || reply;
    lastProblems = problems;
    if (attempt < MAX_RETRIES) {
      req = {
        system: first.system,
        prompt: retryUserPrompt(lastHtml || reply, problems),
      };
    }
  }
  throw new PipelineError(
    `Still invalid after ${MAX_RETRIES} retries: ${lastProblems.join(" ")}`,
    "content",
    null,
    lastHtml,
  );
}
