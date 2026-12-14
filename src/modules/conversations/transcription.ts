// conversations module - the TranscriptionAdapter (E16-05). A recording becomes passages through
// this one interface: Brutus in the running app (the speech model already used for voice notes,
// E21-09), a mock everywhere else. Tests pass the mock; no test makes a live call.

import "server-only";

import type { ExtractionDeps } from "@/lib/extraction-client";
import { MAX_AUDIO_BYTES, transcribeAudio } from "@/lib/llm";

import { segmentsFromText, type Segment } from "./service";

export type Transcription = { segments: Segment[]; language: string };

export interface TranscriptionAdapter {
  /** The passages of a recording, or null when it cannot be transcribed now. Never throws. */
  transcribe(input: { bytes: Uint8Array; mime: string }): Promise<Transcription | null>;
}

/** A fixed transcript, or none: for tests and for running without a speech model. */
export class MockTranscriptionAdapter implements TranscriptionAdapter {
  readonly calls: { size: number; mime: string }[] = [];
  constructor(private readonly script: string | null) {}

  async transcribe(input: { bytes: Uint8Array; mime: string }): Promise<Transcription | null> {
    this.calls.push({ size: input.bytes.byteLength, mime: input.mime });
    if (this.script === null) return null;
    return { segments: segmentsFromText(this.script), language: "en" };
  }
}

/** Brutus's `transcribe` task. A recording over its limit is not sent: the rep pastes notes. */
export class BrutusTranscriptionAdapter implements TranscriptionAdapter {
  constructor(
    private readonly organisationId: string,
    private readonly deps: Partial<ExtractionDeps> = {},
  ) {}

  async transcribe(input: { bytes: Uint8Array; mime: string }): Promise<Transcription | null> {
    if (input.bytes.byteLength > MAX_AUDIO_BYTES) return null;
    const audio = `data:${input.mime};base64,${Buffer.from(input.bytes).toString("base64")}`;
    const text = await transcribeAudio(this.organisationId, audio, this.deps);
    if (!text) return null;
    const segments = segmentsFromText(text);
    return segments.length ? { segments, language: "en" } : null;
  }
}

export function getTranscriptionAdapter(
  organisationId: string,
  override?: TranscriptionAdapter,
): TranscriptionAdapter {
  return override ?? new BrutusTranscriptionAdapter(organisationId);
}
