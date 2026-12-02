import { CaretRight, TerminalWindow } from "@phosphor-icons/react";
import { LazyDetails } from "./LazyDetails.js";
import { ShellText } from "./ShellRun.js";

// Pi RPC currently presents these extension messages as undifferentiated
// "other" text. The prefix also identifies messages in existing transcripts.
const PREFIX = "Background shell completion:";

export function backgroundShellPayload(text: string): string | undefined {
  if (text.startsWith(PREFIX)) return text.slice(PREFIX.length).trim();
}

type Completion = {
  id: number;
  command: string;
  output: string;
  exit?: number;
  truncated: boolean;
};

function completions(payload: string): Completion[] {
  try {
    const data: unknown = JSON.parse(payload);
    if (!Array.isArray(data)) return [];
    return data.map((item: unknown) => {
      if (typeof item !== "object" || item === null) throw new Error();
      const { session_id, command, output, exit_code, truncated } =
        item as Record<string, unknown>;
      if (
        typeof session_id !== "number" ||
        typeof command !== "string" ||
        typeof output !== "string"
      )
        throw new Error();
      return {
        id: session_id,
        command,
        output,
        exit: typeof exit_code === "number" ? exit_code : undefined,
        truncated: truncated === true,
      };
    });
  } catch {
    return [];
  }
}

export function BackgroundShellNotice({ payload }: { payload: string }) {
  const jobs = completions(payload);
  const failed = jobs.filter(({ exit }) => exit !== undefined && exit !== 0);
  const exit = jobs.length === 1 ? jobs[0].exit : undefined;
  const status =
    exit !== undefined
      ? `Exit ${exit}`
      : failed.length
        ? `${failed.length} failed`
        : undefined;
  return (
    <LazyDetails
      className="group/background-shell text-ui"
      summary={
        <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-neutral-500 hover:text-neutral-300 [&::-webkit-details-marker]:hidden">
          <TerminalWindow size={16} aria-hidden />
          <span>
            {jobs.length > 1
              ? `${jobs.length} background commands finished`
              : "Background command finished"}
          </span>
          {status && (
            <span className={failed.length ? "text-red-400" : "text-meta"}>
              {status}
            </span>
          )}
          <CaretRight
            size={12}
            aria-hidden
            className="shrink-0 transition-transform group-open/background-shell:rotate-90"
          />
        </summary>
      }
    >
      <div className="mt-2 border-l border-neutral-800 pl-3">
        {jobs.length ? (
          jobs.map((job, i) => (
            <div
              key={i}
              className="border-b border-neutral-800 last:border-b-0"
            >
              <div className="px-2 pt-2 text-meta text-neutral-500">
                Command #{job.id}
                {job.exit !== undefined && jobs.length > 1
                  ? ` · Exit ${job.exit}`
                  : ""}
              </div>
              <ShellText text={job.command} command />
              <div className="px-2 pt-2 text-meta text-neutral-500">Output</div>
              {job.output.trim() ? (
                <ShellText text={job.output} />
              ) : (
                <div className="px-2 py-2 text-meta text-neutral-500">
                  No output
                </div>
              )}
              {job.truncated && (
                <div className="px-2 pb-2 text-meta text-neutral-500">
                  Output truncated by PCC
                </div>
              )}
            </div>
          ))
        ) : (
          <ShellText text={payload || "No details available."} />
        )}
      </div>
    </LazyDetails>
  );
}
