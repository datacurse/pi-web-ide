import { useState } from "react";
import { Microphone, Square } from "@phosphor-icons/react";
import { ContextMenu, IconButton, MenuItem } from "./ui.js";
import type { useDictation } from "./useDictation.js";

type Props = Pick<
  ReturnType<typeof useDictation>,
  "phase" | "unsupported" | "start" | "stop"
>;

const labels = {
  idle: "Start dictation",
  starting: "Cancel microphone startup",
  recording: "Stop recording",
  transcribing: "Transcribing locally",
};

export function DictationButton({ phase, unsupported, start, stop }: Props) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const idle = phase === "idle";
  return (
    <>
      <IconButton
        label={unsupported ?? labels[phase]}
        title={
          unsupported ??
          (idle
            ? "Start dictation · right-click for comparison"
            : labels[phase])
        }
        variant="bare"
        size="sm"
        round
        disabled={phase === "transcribing"}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(event) => {
          setMenu(undefined);
          if (idle) void start(event.shiftKey ? "compare" : "normal");
          else stop();
        }}
        onContextMenu={(event) => {
          if (!idle || unsupported) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({
            x: event.clientX || rect.left,
            y: event.clientY || rect.top,
          });
        }}
      >
        {phase === "recording" ? (
          <Square size={14} weight="fill" className="text-red-400" />
        ) : (
          <Microphone
            size={20}
            className={phase === "starting" ? "text-amber-400" : undefined}
          />
        )}
      </IconButton>
      {menu && idle && (
        <ContextMenu
          {...menu}
          label="Dictation options"
          onClose={() => setMenu(undefined)}
        >
          <MenuItem
            role="menuitem"
            onClick={() => {
              setMenu(undefined);
              void start("compare");
            }}
          >
            Compare pause thresholds
          </MenuItem>
        </ContextMenu>
      )}
    </>
  );
}
