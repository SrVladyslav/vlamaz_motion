import { useCallback, useEffect, useRef, useState } from "react";
import { translate } from "@/i18n";
import { ensureAudio, useAudio } from "./audio";
import { Dictation, MicDenied, insertDictated } from "./dictation";
import { useStore } from "./store";

const MAX_BARS = 160;

export interface DictateState {
  /** The engine exists on this build, so the microphone button is shown. */
  available: boolean;
  recording: boolean;
  /** Opening the microphone. */
  starting: boolean;
  /** At least one recorded batch is waiting for its text. */
  busy: boolean;
  seconds: number;
  /** Recent loudness, oldest first, 0 to 1 (drives the waveform). */
  levels: number[];
  toggle(): void;
  /** Remember where the user put the caret, so dictated text goes there. */
  rememberCaret(pos: number): void;
}

const notify = (message: string) => useStore.getState().setNotice(message);

/** Writes dictated text into a React-controlled textarea through the same `input` event the user's typing fires. */
function writeInto(ta: HTMLTextAreaElement, value: string, caret: number) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  set?.call(ta, value);
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  ta.setSelectionRange(caret, caret);
}

export function useDictate(ref: React.RefObject<HTMLTextAreaElement | null>, enabled: boolean): DictateState {
  const status = useAudio((s) => s.status);
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const session = useRef<Dictation | null>(null);
  const caret = useRef<number | null>(null);
  const level = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    if (enabled) ensureAudio();
  }, [enabled]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void session.current?.stop();
      session.current = null;
    };
  }, []);

  // clock and waveform while recording
  useEffect(() => {
    if (!recording) return;
    const t0 = Date.now();
    setSeconds(0);
    setLevels([]);
    const id = setInterval(() => {
      setSeconds(Math.floor((Date.now() - t0) / 1000));
      setLevels((prev) => [...prev.slice(-(MAX_BARS - 1)), level.current]);
      level.current *= 0.6;
    }, 60);
    return () => clearInterval(id);
  }, [recording]);

  const insert = useCallback(
    (text: string) => {
      const ta = ref.current;
      if (!ta || !alive.current) return;
      const pos = caret.current ?? ta.value.length;
      const r = insertDictated(ta.value, pos, text);
      writeInto(ta, r.value, r.caret);
      caret.current = r.caret;
    },
    [ref],
  );

  const toggle = useCallback(async () => {
    if (starting) return;
    if (session.current) {
      const s = session.current;
      session.current = null;
      setRecording(false);
      await s.stop();
      return;
    }
    if (!status || !status.engine) return;
    const anyModel = status.models.some((m) => m.downloaded);
    if (!anyModel) {
      const downloading = status.downloading[0];
      const p = downloading ? useAudio.getState().progress[downloading] : undefined;
      notify(
        downloading
          ? translate("dictate.downloading", { percent: p && p.total ? Math.floor((100 * p.done) / p.total) : 0 })
          : translate("dictate.needModel"),
      );
      return;
    }
    setStarting(true);
    try {
      const s = await Dictation.start({
        onText: insert,
        onLevel: (l) => (level.current = Math.max(level.current, l)),
        onBusy: (b) => alive.current && setBusy(b),
        onError: (e) => notify(translate("dictate.failed", { error: e })),
      });
      if (!alive.current) {
        void s.stop();
        return;
      }
      session.current = s;
      setRecording(true);
    } catch (e) {
      notify(e instanceof MicDenied ? translate("dictate.micDenied") : translate("dictate.failed", { error: String(e) }));
    } finally {
      setStarting(false);
    }
  }, [insert, starting, status]);

  return {
    available: enabled && !!status?.engine,
    recording,
    starting,
    busy,
    seconds,
    levels,
    toggle: () => void toggle(),
    rememberCaret: (pos) => {
      caret.current = pos;
    },
  };
}
