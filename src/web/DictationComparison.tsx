import { X } from "@phosphor-icons/react";
import type { DictationVariant } from "../shared/dictation.js";
import { Button, IconButton } from "./ui.js";
import { formatDuration } from "./format.js";

export function DictationComparison({
  variants,
  addToDraft,
  onClose,
}: {
  variants: DictationVariant[];
  addToDraft: (report: string) => void;
  onClose: () => void;
}) {
  const report = () =>
    [
      "Сравнение GigaAM на одной записи (порог паузы):",
      ...variants.map(
        ({ pauseMs, segments, elapsedMs, text }) =>
          `${pauseMs} мс · фрагментов: ${segments} · ${(elapsedMs / 1000).toFixed(2)} с\n${text || "Речь не распознана."}`,
      ),
    ].join("\n\n");
  return (
    <section
      aria-label="Dictation comparison"
      className="@container mt-2 border-t border-neutral-800 pt-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-meta text-neutral-500">
          Same recording, three pause thresholds
        </span>
        <IconButton label="Dismiss comparison" size="sm" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="grid gap-3 @md:grid-cols-3">
        {variants.map(({ pauseMs, segments, elapsedMs, text }) => (
          <div key={pauseMs} className="min-w-0">
            <div className="text-meta text-neutral-500">
              <span className="text-neutral-200">{pauseMs} ms</span>
              {" · "}
              {segments} segments{" · "}
              {formatDuration(elapsedMs)}
            </div>
            <div className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-body text-neutral-300">
              {text || "No speech recognized"}
            </div>
          </div>
        ))}
      </div>
      <Button
        variant="subtle"
        size="sm"
        className="mt-2"
        onClick={() => addToDraft(report())}
      >
        Add comparison to draft
      </Button>
    </section>
  );
}
